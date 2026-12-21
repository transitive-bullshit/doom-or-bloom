import { describe, expect, it } from 'vitest'
import { inferPdoom } from './pdoom'
import {
  experimentCandidates,
  experimentQuestions,
  experimentVerificationQuestions,
  buildWorldviewExperiment
} from './worldview-experiment'
import type { ExperimentInput } from './worldview-experiment'
import { fixtureAnswer } from '@/lib/server/provider'
import { worldviewExperimentSchema } from './schema'
import type { ModelAnswer } from './schema'

function input(text: string): ExperimentInput {
  return {
    completeParticipantEvidence: [
      { id: 'a1', prompt: 'AI future?', answer: text, correctionTarget: null }
    ],
    activeSupport: [
      { id: 'e1', answerId: 'a1', vector: 'risk_landscape', status: 'stated' }
    ]
  }
}

function assess(source: ExperimentInput, choices: Record<string, string>) {
  const candidates = experimentCandidates(source)
  const questions = experimentQuestions(candidates)

  const answers: Record<string, ModelAnswer> = Object.fromEntries(
    Object.entries(questions).map(([id, question]) => [
      id,
      fixtureAnswer(
        question,
        choices[id] ??
          (['experiment:influence', 'experiment:transformation'].includes(id)
            ? 'not_expressed'
            : 'none')
      )
    ])
  )

  for (const [id, question] of Object.entries(
    experimentVerificationQuestions(candidates, answers)
  )) {
    answers[id] = fixtureAnswer(question)
  }

  return buildWorldviewExperiment(source, candidates, answers, 1, 'fixture-v1')
}

describe('experimental worldview evidence boundaries', () => {
  it('keeps absent axes unplaced instead of borrowing reasoning or capability scores', () => {
    const result = assess(input('I do not know what will happen.'), {})
    expect(result.influence.value).toBeNull()
    expect(result.transformation.value).toBeNull()
    expect(result.pdoom).toBeNull()
    expect(result.milestones).toEqual([])
    expect(result.hinges).toEqual([])
    expect(worldviewExperimentSchema.safeParse(result).success).toBe(true)
  })

  it('places a whole-interview belief without requiring one representative excerpt', () => {
    const source = input(
      'Human action could decisively change which future we get.'
    )

    expect(
      assess(source, { 'experiment:influence': '4' }).influence.value
    ).toBe(1)

    const result = assess(source, {
      'experiment:influence': '4',
      'experiment:influence:evidence': 'p0'
    })

    expect(result.influence.value).toBe(1)
    expect(result.influence.evidenceIds).toEqual(['e1'])

    expect(result.axisEvidence.influence?.text).toBe(
      source.completeParticipantEvidence[0]!.answer
    )
  })

  it('extracts participant percentages without turning choice probability into P(doom)', () => {
    const source = input(
      'I put extinction risk at 10–20% by 2100. Job loss could be 40%.'
    )

    const candidates = experimentCandidates(source)

    expect(Object.values(candidates.probabilities).map((q) => q.token)).toEqual(
      ['10–20%', '40%']
    )

    const result = assess(source, { 'experiment:pdoom': 'n0' })
    expect(result.pdoom?.token).toBe('10–20%')
    expect(result.pdoom?.bounds).toEqual([0.1, 0.2])
    expect(assess(source, {}).pdoom).toBeNull()
  })

  it('reads a bare typed percentage, however short the answer', () => {
    const question =
      'What’s your gut-feel chance that AI causes human extinction or a similarly permanent catastrophe?'

    const source: ExperimentInput = {
      completeParticipantEvidence: [
        { id: 'a1', prompt: question, answer: '30%', correctionTarget: null },
        {
          id: 'a2',
          prompt: question,
          answer: '25-30%',
          correctionTarget: null
        },
        {
          id: 'a3',
          prompt: question,
          answer: 'Idk. 0%',
          correctionTarget: null
        }
      ],
      activeSupport: []
    }

    const candidates = experimentCandidates(source)

    expect(Object.values(candidates.probabilities).map((q) => q.token)).toEqual(
      ['30%', '25-30%', '0%']
    )

    // Fragments this short are still never offered as excerpts.
    expect(candidates.passages).toEqual({})

    expect(assess(source, { 'experiment:pdoom': 'n0' }).pdoom?.token).toBe(
      '30%'
    )
  })

  it('keeps qualifier meaning without turning a margin of error into a range', () => {
    const source = input(
      'My extinction estimate is less than 0.5%. Another conditional estimate is 10% ± 5%. Around 25% seems fair. Over 90% if we race.'
    )

    const values = Object.values(experimentCandidates(source).probabilities)

    expect(values.map((v) => v.token)).toEqual([
      'less than 0.5%',
      '10% ± 5%',
      'Around 25%',
      'Over 90%'
    ])

    expect(values.map((v) => v.bounds)).toEqual([
      [0, 0.005],
      undefined,
      [0.25, 0.25],
      [0.9, 1]
    ])

    expect(values[0]?.text).toContain('less than 0.5%')
  })

  it('rejects unverified candidate selections', () => {
    const source = input('My extinction estimate is 10%.')
    const candidates = experimentCandidates(source)

    const result = buildWorldviewExperiment(
      source,
      candidates,
      {
        'experiment:pdoom': {
          type: 'choice',
          choice: 'n0',
          probabilities: { n0: 0.6, none: 0.4 },
          confidence: 0.9
        }
      },
      1,
      'fixture-v1'
    )

    expect(result.pdoom).toBeNull()
  })

  it('rejects a verified nonexistent candidate without inventing probability evidence', () => {
    const source = input('My extinction estimate is 10%.')
    const candidates = experimentCandidates(source)

    const result = buildWorldviewExperiment(
      source,
      candidates,
      {
        'experiment:pdoom': {
          type: 'choice',
          choice: 'missing-candidate',
          probabilities: { 'missing-candidate': 1 },
          confidence: 1
        },
        'experiment:pdoom:verified': { type: 'noul', noul: 1 }
      },
      1,
      'fixture-v1'
    )

    const valid = buildWorldviewExperiment(
      source,
      candidates,
      {
        'experiment:pdoom': {
          type: 'choice',
          choice: 'n0',
          probabilities: { n0: 1 },
          confidence: 1
        },
        'experiment:pdoom:verified': { type: 'noul', noul: 1 }
      },
      1,
      'fixture-v1'
    )

    expect(valid.pdoom).toMatchObject({
      token: '10%',
      bounds: [0.1, 0.1],
      answerId: 'a1',
      source: 'stated'
    })

    expect(result.pdoom).toBeNull()

    expect(result.axisEvidence).toEqual({
      influence: null,
      transformation: null
    })

    expect(result.influence.evidenceIds).toEqual([])
    expect(result.transformation.evidenceIds).toEqual([])
  })

  it('copies unknown milestone timing and update conditions with answer provenance', () => {
    const source = input(
      'I do not know when AGI will arrive. I would update after a reliable autonomous research demonstration.'
    )

    const result = assess(source, {
      'experiment:milestone:agi': 'p0',
      'experiment:hinge:update': 'p1'
    })

    expect(result.milestones[0]?.evidence.text).toBe(
      'I do not know when AGI will arrive.'
    )

    expect(result.hinges[0]?.evidence.answerNumber).toBe(1)
    expect(result.hinges[0]?.question).toContain('What evidence')
  })

  it('retains independently verified evidence when suitable excerpts split selection probability', () => {
    const source = input(
      'Human choices can change the future. Cooperation can prevent catastrophe.'
    )

    const candidates = experimentCandidates(source)

    const answers: Record<string, ModelAnswer> = {
      'experiment:influence': {
        type: 'choice',
        choice: '3',
        probabilities: { '3': 1 },
        confidence: 1
      },
      'experiment:influence:evidence': {
        type: 'choice',
        choice: 'p0',
        probabilities: { p0: 0.5, p1: 0.5 },
        confidence: 0.5
      },
      'experiment:influence:evidence:verified': { type: 'noul', noul: 0.95 }
    }

    expect(
      buildWorldviewExperiment(source, candidates, answers, 1, 'fixture-v1')
        .influence.value
    ).toBe(0.75)

    answers['experiment:influence:evidence:verified'] = {
      type: 'noul',
      noul: 0.4
    }

    expect(
      buildWorldviewExperiment(source, candidates, answers, 1, 'fixture-v1')
        .axisEvidence.influence
    ).toBeNull()
  })

  it('requires verification even for a confident but misleading milestone selection', () => {
    const source = input('AI will change work within a decade.')
    const candidates = experimentCandidates(source)

    const answers: Record<string, ModelAnswer> = {
      'experiment:milestone:agi': {
        type: 'choice',
        choice: 'p0',
        probabilities: { p0: 1 },
        confidence: 1
      },
      'experiment:milestone:agi:verified': { type: 'noul', noul: 0.02 }
    }

    expect(
      Object.keys(experimentVerificationQuestions(candidates, answers))
    ).toEqual(['experiment:milestone:agi:verified'])

    expect(
      buildWorldviewExperiment(source, candidates, answers, 1, 'fixture-v1')
        .milestones
    ).toEqual([])
  })
})

it('interprets the recorded alarmist wording even when there is no percentage token', () => {
  const source = input(
    'On the present course, AI means extinction. If anyone builds superintelligence using anything like current methods, I expect humanity to lose.'
  )

  const result = assess(source, {
    'experiment:pdoom:band': 'near_certain',
    'experiment:pdoom:evidence': 'p0'
  })

  expect(result.pdoom).toMatchObject({
    source: 'inferred',
    estimate: expect.closeTo(0.9446, 3),
    text: 'On the present course, AI means extinction.'
  })

  expect(result.pdoom?.bounds?.[0]).toBeCloseTo(0.912, 2)
  expect(result.pdoom?.bounds?.[1]).toBeCloseTo(0.966, 2)
})

it('prefers a verified stated number over a qualitative interpretation', () => {
  const result = assess(
    input(
      'I think extinction is very likely: about 99% if we build it this way.'
    ),
    {
      'experiment:pdoom': 'n0',
      'experiment:pdoom:band': 'near_certain',
      'experiment:pdoom:evidence': 'p0'
    }
  )

  expect(result.pdoom?.token).toBe('about 99%')
  expect(result.pdoom?.source).toBe('stated')
  expect(result.pdoom?.estimate).toBeCloseTo(0.99)
})

it('does not infer a number when no relevant worldview evidence is identified', () => {
  const result = assess(input('AI will definitely change jobs.'), {
    'experiment:pdoom:band': 'near_certain',
    'experiment:pdoom:basis': 'absent'
  })

  expect(result.pdoom).toBeNull()
})

it('infers a low estimate in log-odds with a range no narrower than retake noise', () => {
  const result = assess(
    input(
      'AI will bring abundance. I expect engineers to solve problems as they arise.'
    ),
    {
      'experiment:pdoom:band': 'very_unlikely',
      'experiment:pdoom:basis': 'contextual',
      'experiment:pdoom:evidence': 'p0'
    }
  )

  // 3–10% band: geometric (log-odds) midpoint, not the arithmetic 6.5%.
  expect(result.pdoom?.estimate).toBeCloseTo(0.0554, 3)
  expect(result.pdoom?.token).toBe('≈6%')
  expect(result.pdoom?.bounds?.[0]).toBeCloseTo(0.0343, 3)
  expect(result.pdoom?.bounds?.[1]).toBeCloseTo(0.0881, 3)
  expect(result.pdoom?.basis).toBe('contextual')
  expect(worldviewExperimentSchema.safeParse(result).success).toBe(true)
})

it('combines probability bands rather than mistaking model confidence for P(doom)', () => {
  const source = input(
    'I expect extinction on this course, though other futures are possible.'
  )

  const candidates = experimentCandidates(source)

  const answers: Record<string, ModelAnswer> = {
    'experiment:pdoom:band': {
      type: 'choice',
      choice: 'near_certain',
      confidence: 0.6,
      probabilities: { near_certain: 0.6, very_likely: 0.4 }
    },
    'experiment:pdoom:basis': {
      type: 'choice',
      choice: 'direct',
      confidence: 1,
      probabilities: { direct: 1 }
    },
    'experiment:pdoom:evidence': {
      type: 'choice',
      choice: 'p0',
      confidence: 1,
      probabilities: { p0: 1 }
    },
    'experiment:pdoom:evidence:verified': { type: 'noul', noul: 0.95 }
  }

  const result = buildWorldviewExperiment(
    source,
    candidates,
    answers,
    1,
    'fixture-v1'
  )

  expect(result.pdoom?.estimate).toBeCloseTo(0.91, 2)
  expect(result.pdoom?.bounds?.[0]).toBeCloseTo(0.844, 2)
  expect(result.pdoom?.bounds?.[1]).toBeCloseTo(0.95, 2)
  answers['experiment:pdoom:evidence:verified'] = { type: 'noul', noul: 0.1 }

  const withoutQuote = buildWorldviewExperiment(
    source,
    candidates,
    answers,
    1,
    'fixture-v1'
  ).pdoom

  expect(withoutQuote?.estimate).toBeCloseTo(0.91, 2)
  expect(withoutQuote?.text).toBeUndefined()
  expect(withoutQuote?.evidenceAnswerIds).toEqual(['a1'])
})

it('retains a whole-interview contextual estimate without a single representative quote', () => {
  const result = assess(
    input(
      'I expect substantial benefits but control remains a serious challenge.'
    ),
    {
      'experiment:pdoom:band': 'unlikely',
      'experiment:pdoom:basis': 'contextual'
    }
  )

  expect(result.pdoom?.estimate).toBeCloseTo(0.179, 2)
  expect(result.pdoom?.text).toBeUndefined()
  expect(result.pdoom?.evidenceAnswerIds).toEqual(['a1'])
  expect(worldviewExperimentSchema.safeParse(result).success).toBe(true)
})

it.each([
  [
    'novice influence',
    'influence',
    {
      '1': 0.15,
      '2': 0.53,
      '3': 0.04,
      explicitly_unknown: 0.05,
      not_expressed: 0.23
    }
  ],
  [
    'job worrier transformation',
    'transformation',
    { '1': 0.75, '2': 0.1, '3': 0.01, not_expressed: 0.14 }
  ],
  [
    'open uncertainty',
    'transformation',
    { '1': 0.01, explicitly_unknown: 0.78, not_expressed: 0.21 }
  ]
] as const)(
  'keeps a point inside the range for %s without a representative quote',
  (_, axis, probabilities) => {
    const source = input(
      'I see several possible AI futures and I am uncertain how far the changes will go.'
    )

    const result = buildWorldviewExperiment(
      source,
      experimentCandidates(source),
      {
        [`experiment:${axis}`]: {
          type: 'choice',
          choice: 'not_expressed',
          probabilities,
          confidence: 0.3
        }
      },
      1,
      'fixture-v1'
    )[axis]

    expect(result.value).not.toBeNull()
    expect(result.value!).toBeGreaterThanOrEqual(result.range[0])
    expect(result.value!).toBeLessThanOrEqual(result.range[1])
  }
)

it('represents explicit indecision without claiming a moderate belief', () => {
  const source = input(
    'I have not settled on how much AI will change everyday life.'
  )

  const result = assess(source, {
    'experiment:transformation': 'explicitly_unknown'
  }).transformation

  expect(result.value).toBe(0.5)
  expect(result.range).toEqual([0, 1])
  expect(result.interpretation).toBe('unsettled')
  expect(result.claim).toContain('not a moderate belief')
})

it.each([
  ['virtually_impossible', 0.0005],
  ['negligible', 0.0055],
  ['remote', 0.02],
  ['almost_certain', 0.98],
  ['virtually_certain', 0.995]
] as const)(
  'retains raw judgments and infers the refined %s band in log-odds',
  (band, midpoint) => {
    const result = assess(
      input('My expectation about AI catastrophe is strongly held.'),
      {
        'experiment:pdoom:band': band,
        'experiment:pdoom:basis': 'direct'
      }
    )

    expect(result.version).toBe('worldview-v9')
    expect(result.pdoom?.adjustment?.method).toBe('logodds-v1')
    expect(result.pdoom?.adjustment?.rawEstimate).toBeCloseTo(midpoint)

    expect(result.pdoom?.estimate).toBeCloseTo(
      inferPdoom({ [band]: 1 })!.estimate
    )

    expect(result.pdoom?.bounds?.[0]).toBeLessThanOrEqual(
      result.pdoom!.estimate!
    )

    expect(result.pdoom?.bounds?.[1]).toBeGreaterThanOrEqual(
      result.pdoom!.estimate!
    )

    expect(worldviewExperimentSchema.safeParse(result).success).toBe(true)
  }
)

it('keeps unknown-mass padding while treating direct and contextual ranges equally', () => {
  const source = input(
    'AI could cause catastrophe, but I expect it is unlikely.'
  )

  const candidates = experimentCandidates(source)
  const widths: number[] = []

  for (const basis of ['direct', 'contextual']) {
    for (const mass of [1, 0.8]) {
      const result = buildWorldviewExperiment(
        source,
        candidates,
        {
          'experiment:pdoom:band': {
            type: 'choice',
            choice: 'unlikely',
            confidence: mass,
            probabilities: { unlikely: mass, unknown: 1 - mass }
          },
          'experiment:pdoom:basis': {
            type: 'choice',
            choice: basis,
            confidence: 1,
            probabilities: { [basis]: 1 }
          }
        },
        1,
        'fixture-v1'
      )

      expect(result.pdoom?.estimate).toBeCloseTo(0.179, 2)
      widths.push(result.pdoom!.bounds![1] - result.pdoom!.bounds![0])
      expect(worldviewExperimentSchema.safeParse(result).success).toBe(true)
    }
  }

  // Direct and contextual bases share ranges; unknown mass widens them.
  expect(widths[0]).toBeCloseTo(widths[2]!)
  expect(widths[1]).toBeCloseTo(widths[3]!)
  expect(widths[1]!).toBeGreaterThan(widths[0]!)
})
