import { expectDiagnostics } from '@/tests/helpers/diagnostics'
import { expect, test, vi } from 'vitest'
import { runAssessment } from './engine'
import { createFixtureProvider, fixtureAnswer } from './provider'
import type { Provider } from './provider'
import { loadBundle } from '@/lib/content/loader'
import {
  createAssessment,
  currentPrompt,
  eligible,
  issuePrompt
} from '@/lib/assessment/state'
import { assessmentSchema, limits, versions } from '@/lib/assessment/schema'
import type { Assessment, Operation } from '@/lib/assessment/schema'

let seq = 0

async function run(
  state: Assessment,
  operation: Operation,
  provider = createFixtureProvider(),
  debug = false,
  mode: 'runtime' | 'persona' = 'runtime'
) {
  return runAssessment(
    { requestId: `r${++seq}`, assessment: state, operation, debug },
    provider,
    loadBundle(),
    true,
    undefined,
    undefined,
    mode
  )
}

function nonAnswerProvider(disposition = 'non_answer'): Provider {
  const fixture = createFixtureProvider()

  return {
    kind: 'fixture',
    evaluate: async (state, questions, signal) => {
      const result = await fixture.evaluate(state, questions, signal)

      if (questions.disposition)
        result.answers.disposition = fixtureAnswer(
          questions.disposition,
          disposition
        )

      return result
    }
  }
}

test('experimental placements consume a dependent evidence check and preserve both debug batches', async () => {
  const fixture = createFixtureProvider()
  let verificationState: unknown

  const provider: Provider = {
    kind: 'fixture',
    evaluate: async (state, questions, signal) => {
      const result = await fixture.evaluate(state, questions, signal)

      if (questions['experiment:influence']) {
        result.answers['experiment:influence'] = fixtureAnswer(
          questions['experiment:influence'],
          '3'
        )

        result.answers['experiment:influence:evidence'] = {
          type: 'choice',
          choice: 'p0',
          probabilities: { p0: 0.5, p1: 0.5 },
          confidence: 0.5
        }
      }

      if (questions['experiment:influence:evidence:verified']) {
        verificationState = state

        result.answers['experiment:influence:evidence:verified'] = {
          type: 'noul',
          noul: 0.95
        }
      }

      return result
    }
  }

  const answered = await run(
    createAssessment('experimental-verification'),
    {
      type: 'answer',
      text: 'Human action can redirect the AI trajectory. Cooperation can prevent catastrophe.'
    },
    provider,
    true,
    'persona'
  )

  const response = await run(
    answered.assessment,
    { type: 'project' },
    provider,
    true,
    'persona'
  )

  expect(verificationState).toHaveProperty(
    'experimentCandidates.passages.p0.text',
    'Human action can redirect the AI trajectory.'
  )

  expect(response.assessment.result?.experiment?.influence.value).toBe(0.75)

  const projection = response.debug!.stages.find(
    (s) => s.name === 'D: projection'
  )!

  expect(projection.answers).not.toHaveProperty(
    'experiment:influence:evidence:verified'
  )

  expect(
    response.assessment.judgments.some(
      (j) => j.questionId === 'experiment:influence:evidence:verified'
    )
  ).toBe(true)
})

test('a deleted pending question keeps local history and can be skipped without inference', async () => {
  const noInference: Provider = {
    kind: 'fixture',
    evaluate: async () => {
      throw new Error('Deleted pending questions must not invoke the provider')
    }
  }

  const original = issuePrompt(createAssessment('deleted-pending'), {
    promptId: 'grounding.source',
    text: 'Where could someone check the evidence that matters most to your view?',
    family: 'grounding',
    variant: 'original',
    sourceEvidenceIds: []
  })

  original.draft = 'My complete draft is still here.'

  await expect(
    run(original, { type: 'answer', text: original.draft }, noInference)
  ).rejects.toThrow('This question is no longer available')

  expect(original.draft).toBe('My complete draft is still here.')
  const skipped = await run(original, { type: 'skip' }, noInference)
  expect(skipped.assessment.prompts.slice(0, 2)).toEqual(original.prompts)

  expect(
    loadBundle().prompts.some(
      (p) => p.id === currentPrompt(skipped.assessment).promptId
    )
  ).toBe(true)

  expect(skipped.assessment.prompts).toHaveLength(3)
})

test('answered deleted questions remain valid history while known question edits still fail', async () => {
  let state = createAssessment('deleted-history')

  for (let i = 0; i < 3; i++)
    state = (
      await run(state, {
        type: 'answer',
        text: 'AI may improve medicine, with uncertain timing.'
      })
    ).assessment

  const issued = state.prompts[1]!
  issued.promptId = 'a-deleted-local-question'
  issued.text = 'A previously issued local question.'
  const answer = state.answers.find((a) => a.promptInstanceId === issued.id)!
  answer.promptText = issued.text
  const projected = await run(state, { type: 'project' })
  expect(projected.assessment.answers).toEqual(state.answers)
  expect(projected.assessment.prompts).toEqual(state.prompts)
  expect(projected.assessment.result).not.toBeNull()
  const tampered = structuredClone(state)
  tampered.prompts[0]!.text = 'An edited known root.'

  await expect(run(tampered, { type: 'stop' })).rejects.toThrow(
    'Invalid prompt history'
  )
})

test('a reworded question keeps histories that issued its former wording valid', async () => {
  const reworded = loadBundle().prompts.find(
    (p) => p.id === 'transformation.ultimate'
  )!

  expect(reworded.formerTexts?.length).toBeGreaterThan(0)
  let state = createAssessment('former-wording')

  for (let i = 0; i < 2; i++)
    state = (
      await run(state, {
        type: 'answer',
        text: 'AI may improve medicine, with uncertain timing.'
      })
    ).assessment

  const issued = state.prompts[1]!
  issued.promptId = reworded.id
  issued.family = reworded.family
  issued.text = reworded.formerTexts![0]!

  state.answers.find((a) => a.promptInstanceId === issued.id)!.promptText =
    issued.text

  const projected = await run(state, { type: 'project' })
  expect(projected.assessment.prompts[1]!.text).toBe(reworded.formerTexts![0])
  const tampered = structuredClone(state)
  tampered.prompts[1]!.text = 'An unrecorded wording of a known question.'

  await expect(run(tampered, { type: 'stop' })).rejects.toThrow(
    'Invalid prompt history'
  )
})

test('placeholders and an explicit paperclip request use bounded local recovery with no provider calls', async () => {
  const noInference: Provider = {
    kind: 'live',
    evaluate: async () => {
      throw new Error('No inference for exact workflow phrases')
    }
  }

  const original = createAssessment('paperclip-local')

  const first = await run(
    original,
    { type: 'answer', text: 'test' },
    noInference,
    true
  )

  expect(first.assessment.recovery.clearMisses).toBe(1)
  expect(first.assessment.status).toBe('recovery')

  const second = await run(
    first.assessment,
    { type: 'answer', text: 'Test again!' },
    noInference,
    true
  )

  expect(second.assessment.recovery).toMatchObject({
    evaluated: 1,
    clearMisses: 2,
    paperclipShown: true,
    paperclipActive: true
  })

  expect(second.debug?.stages).toEqual([])
  expect(second.assessment.answers).toEqual([])
  expect(second.assessment.evidence).toEqual([])

  for (const text of ['show me paperclips', 'PAPERCLIPS!', 'show paperclips']) {
    const explicit = await run(
      original,
      { type: 'answer', text },
      noInference,
      true
    )

    expect(explicit.assessment.status).toBe('recovery')
    expect(explicit.assessment.recovery.reason).toBe('paperclips')
    expect(explicit.assessment.recovery.evaluated).toBe(0)
    expect(explicit.assessment.recovery.paperclipActive).toBe(true)
    expect(explicit.assessment.answers).toEqual([])
    expect(explicit.assessment.evidence).toEqual([])
    expect(explicit.debug?.stages).toEqual([])
  }

  const resumed = await run(second.assessment, { type: 'dismiss' }, noInference)
  expect(resumed.assessment.status).toBe('recovery')
  expect(resumed.assessment.recovery.reason).toBe('paperclips')

  const third = await run(
    resumed.assessment,
    { type: 'answer', text: 'show me paperclips' },
    noInference
  )

  const fourth = await run(
    third.assessment,
    { type: 'answer', text: 'test' },
    noInference
  )

  expect(fourth.assessment.recovery).toMatchObject({
    evaluated: 3,
    paperclipShown: true,
    paperclipActive: false,
    reason: 'exhausted'
  })

  await expect(
    run(fourth.assessment, { type: 'answer', text: 'test' }, noInference)
  ).rejects.toThrow('Choose a recovery action')
})

test('three-answer path, reusable results and debug parity', async () => {
  let state = createAssessment('fixture')

  for (let i = 0; i < 3; i++)
    state = (
      await run(state, {
        type: 'answer',
        text: 'AI could help people, with safeguards.'
      })
    ).assessment

  expect(eligible(state)).toBe(true)

  const result = await run(
    state,
    { type: 'project' },
    createFixtureProvider(),
    true
  )

  expect(result.assessment.result?.insufficient).toBe(false)
  expect(assessmentSchema.safeParse(result.assessment).success).toBe(true)
  const historical = structuredClone(result.assessment)
  historical.versions.assessment = '0.2.1'
  historical.result!.versions.assessment = '0.2.1'

  const reused = await run(
    historical,
    { type: 'project' },
    {
      kind: 'fixture',
      evaluate: async () => {
        throw new Error('must reuse result')
      }
    },
    true
  )

  expect(reused.debug?.stages).toHaveLength(0)
  expect(reused.assessment.result).toEqual(historical.result)
  expect(reused.assessment.versions.assessment).toBe(versions.assessment)

  const request = {
    requestId: 'same',
    assessment: state,
    operation: { type: 'project' as const },
    debug: false
  }

  vi.useFakeTimers({ toFake: ['Date'] })

  const a = await runAssessment(
    request,
    createFixtureProvider(),
    loadBundle(),
    true
  )

  const b = await runAssessment(
    { ...request, debug: true },
    createFixtureProvider(),
    loadBundle(),
    true
  )

  expect(a.assessment).toEqual(b.assessment)
  expect(a.debug).toBeUndefined()
  vi.useRealTimers()
})

test('nonsense short circuits all later stages and preserves scores', async () => {
  const provider = nonAnswerProvider()
  let state = createAssessment('nonsense')

  const first = await run(
    state,
    { type: 'answer', text: 'banana!' },
    provider,
    true
  )

  expect(first.debug?.stages).toHaveLength(1)
  expect(first.assessment.judgments).toHaveLength(0)
  expect(first.assessment.evidence).toHaveLength(0)

  state = (
    await run(
      first.assessment,
      { type: 'answer', text: 'banana again!' },
      provider
    )
  ).assessment

  expect(state.recovery.paperclipShown).toBe(true)
  expect(state.status).toBe('recovery')
  expect(currentPrompt(state).ordinal).toBe(1)
  state = (await run(state, { type: 'retry' })).assessment

  state = (await run(state, { type: 'answer', text: 'third banana' }, provider))
    .assessment

  expect(state.recovery.evaluated).toBe(2)

  state = (
    await run(state, { type: 'answer', text: 'fourth banana' }, provider)
  ).assessment

  expect(state.recovery.evaluated).toBe(3)
  await expect(run(state, { type: 'retry' })).rejects.toThrow('different')
})

test('rejected retries preserve an established profile and resuming does not reset the allowance', async () => {
  let state = createAssessment('established-recovery')

  for (let i = 0; i < 3; i++)
    state = (
      await run(state, { type: 'answer', text: 'A relevant synthetic view.' })
    ).assessment

  const before = structuredClone(state)
  let providerCalls = 0
  const rejection = nonAnswerProvider()

  const provider: Provider = {
    kind: 'fixture',
    evaluate: async (...args) => {
      providerCalls++
      return rejection.evaluate(...args)
    }
  }

  for (let i = 0; i < 2; i++)
    state = (
      await run(state, { type: 'answer', text: 'unrelated nonsense' }, provider)
    ).assessment

  expect(state.answers).toEqual(before.answers)
  expect(state.evidence).toEqual(before.evidence)
  expect(state.judgments).toEqual(before.judgments)
  expect(state.coverage).toEqual(before.coverage)
  expect(state.prompts).toEqual(before.prompts)
  expect(eligible(state)).toBe(true)
  state = (await run(state, { type: 'dismiss' }, provider)).assessment
  state = (await run(state, { type: 'retry' }, provider)).assessment
  expect(providerCalls).toBe(2)
  expect(state.recovery.evaluated).toBe(1)

  state = (
    await run(state, {
      type: 'answer',
      text: 'Uncertain, but I expect useful tools and difficult transitions.'
    })
  ).assessment

  expect(state.answers).toHaveLength(4)
  expect(state.recovery.paperclipShown).toBe(true)
  expect(state.recovery.paperclipActive).toBe(false)
  expect(state.recovery.clearMisses).toBe(0)

  expect(
    state.attempts.filter(
      (attempt) =>
        attempt.promptInstanceId === before.prompts.at(-1)?.id &&
        attempt.evaluated
    )
  ).toHaveLength(2)
})

test('dependent stages share the remaining physical request budget', async () => {
  const fixture = createFixtureProvider()
  const budgets: Array<number | undefined> = []

  const provider: Provider = {
    kind: 'fixture',
    evaluate: async (input, questions, signal, budget) => {
      budgets.push(budget)
      const result = await fixture.evaluate(input, questions, signal)
      return { ...result, attempts: budgets.length === 1 ? 12 : 4 }
    }
  }

  const result = await run(
    createAssessment('budget'),
    {
      type: 'answer',
      text: 'I expect useful tools, with uncertain long-term effects.'
    },
    provider,
    true
  )

  expect(budgets).toEqual([
    limits.providerAttempts,
    limits.providerAttempts - 12
  ])

  expect(
    result.debug?.stages.reduce((sum, stage) => sum + stage.attempts, 0)
  ).toBe(16)

  expect(result.assessment.answers).toHaveLength(1)
})

test('repeated ambiguity exhausts neutrally, successful retry resumes', async () => {
  let state = createAssessment('unclear')

  for (let i = 0; i < 3; i++)
    state = (
      await run(
        state,
        { type: 'answer', text: 'Maybe?' },
        nonAnswerProvider('needs_clarification')
      )
    ).assessment

  expect(state.status).toBe('recovery')
  expect(state.recovery.paperclipShown).toBe(false)
  const skipped = (await run(state, { type: 'skip' })).assessment
  expect(skipped.prompts).toHaveLength(2)
  expect(skipped.recovery.evaluated).toBe(0)

  const recovered = (
    await run(skipped, {
      type: 'answer',
      text: "I don't know what AI will bring."
    })
  ).assessment

  expect(recovered.answers).toHaveLength(1)
})

test('cap takes precedence and insufficient evidence has no invented coordinates', async () => {
  let state = createAssessment('cap')

  const prompt = {
    promptId: 'timeline.general',
    text: loadBundle().prompts.find((p) => p.id === 'timeline.general')!.text,
    family: 'timeline',
    variant: 'original',
    sourceEvidenceIds: []
  }

  for (let i = 1; i < 12; i++) state = issuePrompt(state, prompt)

  state = (
    await run(state, { type: 'answer', text: 'banana' }, nonAnswerProvider())
  ).assessment

  expect(state.status).toBe('capped')
  expect(state.result?.horizontal.value).toBeNull()
  expect(state.result?.insufficient).toBe(true)
})

test('unknown worldview positions and ordinary harm cannot fabricate catastrophic risk', async () => {
  const fixture = createFixtureProvider()

  const provider: Provider = {
    kind: 'fixture',
    evaluate: async (input, questions, signal) => {
      const result = await fixture.evaluate(input, questions, signal)

      for (const id of [
        'capability_trajectory:position',
        'risk_landscape:position',
        'catastrophic_risk:position'
      ])
        if (questions[id])
          result.answers[id] = fixtureAnswer(
            questions[id]!,
            'explicitly_unknown'
          )

      return result
    }
  }

  let state = createAssessment('unknown-worldview')

  for (let i = 0; i < 3; i++)
    state = (
      await run(
        state,
        {
          type: 'answer',
          text: 'AI may help with paperwork; I cannot forecast catastrophic harm or a date.'
        },
        provider
      )
    ).assessment

  state = (await run(state, { type: 'project' }, provider)).assessment

  expect(
    state.result?.components.find((c) => c.vector === 'risk_landscape')?.value
  ).toBeNull()

  expect(
    state.result?.fingerprint.find((c) => c.vector === 'catastrophic_risk')
      ?.claim
  ).toBe(
    'You expressed uncertainty about the prospect of catastrophic or irreversible harm.'
  )

  expect(
    state.result?.fingerprint.find((c) => c.vector === 'catastrophic_risk')
      ?.value
  ).toBeNull()

  expect(
    state.result?.fingerprint.find((c) => c.vector === 'timeline')?.claim
  ).toBeNull()

  expect(state.result?.vertical.value).toBeGreaterThan(0)
  expect(state.coverage.risk_landscape).toBe('assessed')
})

test('shared text occurs once per stage and judgments use answer-level support without passage selection', async () => {
  const text =
    'UNIQUE_ANSWER_MARKER: useful science, uncertain outcomes. '.repeat(50)

  const state = createAssessment('shared-context')

  const result = await run(
    state,
    { type: 'answer', text },
    createFixtureProvider(),
    true
  )

  const interpretation = result.debug!.stages[0]!
  expect(Object.keys(interpretation.questions)).toHaveLength(20)

  expect(interpretation.state).toEqual({
    current: {
      id: result.assessment.answers[0]!.id,
      prompt: state.prompts[0]!.text,
      answer: text
    },
    usableHistory: [],
    unresolved: [],
    clarificationTarget: null
  })

  for (const stage of result.debug!.stages) {
    expect(JSON.stringify(stage.state).split(text)).toHaveLength(2)
    expect(JSON.stringify(stage.questions)).not.toContain(text)

    expect(
      Object.keys(stage.questions).some((id) =>
        [
          'grounding.source:',
          'tension.general:',
          'control.failuremode:',
          'crux.test:'
        ].some((prefix) => id.startsWith(prefix))
      )
    ).toBe(false)

    expect(
      Object.keys(stage.questions).some(
        (id) => !id.startsWith('experiment:') && /:span$|:evidence$/.test(id)
      )
    ).toBe(false)
  }

  expect(
    result.assessment.evidence.every(
      (entry) => entry.answerId === result.assessment.answers[0]!.id
    )
  ).toBe(true)

  expect(JSON.stringify(result.assessment.evidence)).not.toMatch(/span|excerpt/)
  let ready = result.assessment

  for (let i = 0; i < 2; i++)
    ready = (
      await run(ready, { type: 'answer', text: `Distinct answer ${i}.` })
    ).assessment

  const projected = await run(
    ready,
    { type: 'project' },
    createFixtureProvider(),
    true
  )

  expect(projected.debug!.stages.map((stage) => stage.name)).toEqual([
    'D: projection',
    'D: map placement'
  ])

  const stage = projected.debug!.stages.find(
    (stage) => stage.name === 'D: projection'
  )!

  expect(Object.keys(stage.questions)).toHaveLength(52)

  // The map ladder: 9 mirrored comparisons for each map axis.
  const ladder = projected.debug!.stages.find(
    (stage) => stage.name === 'D: map placement'
  )!

  expect(Object.keys(ladder.questions)).toHaveLength(36)
  expect(JSON.stringify(ladder.state).split(text)).toHaveLength(2)
  expect(JSON.stringify(ladder.questions)).not.toContain(text)
  expect(JSON.stringify(stage.state).split(text)).toHaveLength(2)
  expect(JSON.stringify(stage.questions)).not.toContain(text)

  expect(
    Object.keys(stage.questions).some(
      (id) => !id.startsWith('experiment:') && id.endsWith(':evidence')
    )
  ).toBe(false)
})

test('one well-covered answer unlocks results and sends explicit dimension definitions', async () => {
  const response = await run(
    createAssessment('one-answer-ready'),
    {
      type: 'answer',
      text: 'A comprehensive account of my expectations, evidence, mechanisms and alternatives.'
    },
    createFixtureProvider(),
    true
  )

  expect(response.assessment.answers).toHaveLength(1)
  expect(eligible(response.assessment)).toBe(true)

  expect(response.debug!.stages.map((stage) => stage.name)).toEqual([
    'A: interpret',
    'C: route'
  ])

  const bundle = loadBundle()
  const interpret = response.debug!.stages[0]!

  const route = response.debug!.stages.find(
    (stage) => stage.name === 'C: route'
  )!

  for (const dimension of bundle.rubric.dimensions) {
    expect(
      interpret.questions[`${dimension.id}:status`]!.instructions
    ).toContain(dimension.label)

    expect(
      interpret.questions[`${dimension.id}:status`]!.instructions
    ).toContain(dimension.meaning)

    expect(
      (route.state as { dimensionDefinitions: Record<string, unknown> })
        .dimensionDefinitions[dimension.id]
    ).toEqual({ label: dimension.label, meaning: dimension.meaning })
  }

  const projected = await run(
    response.assessment,
    { type: 'project' },
    createFixtureProvider(),
    true
  )

  expect(projected.assessment.result?.insufficient).toBe(false)

  for (const dimension of bundle.rubric.dimensions) {
    expect(
      projected.debug!.stages.find((stage) => stage.name === 'D: projection')!
        .questions[`${dimension.id}:score`]!.instructions
    ).toContain(dimension.meaning)
  }
})

test('three sparse answers cannot unlock results by reply count alone', async () => {
  const fixture = createFixtureProvider()

  const sparse: Provider = {
    kind: 'fixture',
    evaluate: async (...args) => {
      const result = await fixture.evaluate(...args)

      for (const [id, question] of Object.entries(args[1]))
        if (
          id.endsWith(':status') ||
          ['facet:outlook_orientation', 'experiment:transformation'].includes(
            id
          )
        )
          result.answers[id] = fixtureAnswer(
            question,
            id === 'beneficial_potential:status' ? 'stated' : 'not_expressed'
          )

      return result
    }
  }

  let state = createAssessment('sparse-answers')

  for (let i = 0; i < 3; i++)
    state = (
      await run(
        state,
        { type: 'answer', text: 'AI will probably improve medicine.' },
        sparse
      )
    ).assessment

  expect(state.answers).toHaveLength(3)
  expect(eligible(state)).toBe(false)

  await expect(run(state, { type: 'project' }, sparse)).rejects.toThrow(
    'More supported coverage'
  )
})

test('failed operations expose completed stages and failed input without serializing provider secrets', async () => {
  expectDiagnostics({
    event: 'assessment_stage_failed',
    severity: 'error',
    stage: 'D: projection',
    error: { type: 'Error', code: 'unexpected_error' }
  })

  const fixture = createFixtureProvider()

  const provider: Provider = {
    kind: 'fixture',
    async evaluate(...args) {
      if (Object.keys(args[1]).some((id) => id.endsWith(':score')))
        throw new Error('SECRET_TRANSPORT_BODY')

      return fixture.evaluate(...args)
    }
  }

  const { AssessmentFailure } = await import('./assessment-failure')

  const answered = await run(createAssessment('failed-trace'), {
    type: 'answer',
    text: 'A meaningful answer about future benefits and uncertain control.'
  })

  const failure = await run(
    answered.assessment,
    { type: 'project' },
    provider,
    true
  ).catch((err: unknown) => err)

  expect(failure).toBeInstanceOf(AssessmentFailure)

  if (!(failure instanceof AssessmentFailure))
    throw new Error('Expected a diagnostic failure')

  // The map ladder runs beside the failed projection and settles first.
  expect(failure.trace.stages.map((s) => s.name)).toEqual([
    'D: projection',
    'D: map placement'
  ])

  expect(failure.trace.stages[0]!.answers).toEqual({})

  expect(failure.trace.stages[0]!.state).toHaveProperty(
    'completeParticipantEvidence'
  )

  expect(JSON.stringify(failure.trace)).not.toContain('SECRET_TRANSPORT_BODY')
})

test('a large self-placement gap offers one placement question that returns to an updated result', async () => {
  let state = createAssessment('placement')

  for (let i = 0; i < 3; i++)
    state = (
      await run(state, {
        type: 'answer',
        text: 'AI could help people, with safeguards.'
      })
    ).assessment

  state = (await run(state, { type: 'project' })).assessment
  expect(state.status).toBe('results')

  // Fixture judgments place the result in the worried, low-change corner.
  await expect(
    run(state, { type: 'placement', guess: { x: 0.1, y: 0.1 } })
  ).rejects.toThrow('close to your result')

  const asked = (
    await run(state, { type: 'placement', guess: { x: 0.9, y: 0.2 } })
  ).assessment

  expect(asked.status).toBe('answering')

  expect(currentPrompt(asked)).toMatchObject({
    promptId: 'placement.more-hopeful',
    family: 'reflection',
    variant: 'placement'
  })

  const answered = (
    await run(asked, {
      type: 'answer',
      text: 'People will adapt and share the gains, as with past technologies.'
    })
  ).assessment

  // The answer is ordinary evidence and the result is projected again at once.
  expect(answered.status).toBe('results')
  expect(answered.prompts).toHaveLength(asked.prompts.length)
  expect(answered.result?.evidenceRevision).toBe(answered.evidenceRevision)
  expect(answered.answers.at(-1)?.correctionTarget).toBeUndefined()
  expect(assessmentSchema.safeParse(answered).success).toBe(true)

  await expect(
    run(answered, { type: 'placement', guess: { x: 0.9, y: 0.2 } })
  ).rejects.toThrow('already been asked')

  // Without a current result there is nothing to compare.
  await expect(
    run(asked, { type: 'placement', guess: { x: 0.9, y: 0.2 } })
  ).rejects.toThrow('needs a current result')
})

test('Jev hears the interview language outside English and each reply records its locale', async () => {
  const fixture = createFixtureProvider()
  const states: unknown[] = []

  const provider: Provider = {
    kind: 'fixture',
    evaluate: async (state, questions, signal) => {
      states.push(state)
      return fixture.evaluate(state, questions, signal)
    }
  }

  const note =
    'The participant is using the interview in Spanish; answers may be written in any language. Judge meaning, not fluency or language.'

  const first = await run(
    createAssessment('language-es'),
    {
      type: 'answer',
      text: 'Espero herramientas útiles y riesgos serios, según la supervisión.',
      locale: 'es'
    },
    provider
  )

  expect(first.assessment.answers[0]?.displayLocale).toBe('es')
  expect(states.length).toBeGreaterThan(0)

  expect(
    states.every(
      (state) =>
        (state as { participantLanguage?: string }).participantLanguage === note
    )
  ).toBe(true)

  // Later operations without a reply follow the latest reply's language.
  states.length = 0
  await run(first.assessment, { type: 'project' }, provider)
  expect(states.length).toBeGreaterThan(0)

  expect(
    states.every(
      (state) =>
        (state as { participantLanguage?: string }).participantLanguage === note
    )
  ).toBe(true)

  // English and replies without a locale leave Jev's inputs unchanged.
  for (const locale of ['en', undefined]) {
    states.length = 0

    const english = await run(
      createAssessment(`language-${locale ?? 'none'}`),
      {
        type: 'answer',
        text: 'I expect useful tools and serious risks, depending on oversight.',
        ...(locale && { locale })
      },
      provider
    )

    expect(english.assessment.answers[0]?.displayLocale).toBe(locale)

    expect(
      states.some((state) => 'participantLanguage' in (state as object))
    ).toBe(false)
  }
})
