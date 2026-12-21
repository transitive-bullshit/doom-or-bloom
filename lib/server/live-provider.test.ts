import { expectDiagnostics } from '@/tests/helpers/diagnostics'
import { afterEach, expect, test, vi } from 'vitest'
import { createLiveProvider, validateEvaluation } from './live-provider'
import {
  EvaluationFailure,
  EvaluationRequestBudgetExhausted,
  fixtureAnswer
} from './provider'
import { isProviderOutOfCredits } from './jev-budget'
import { limits } from '@/lib/assessment/schema'
import { providerFailure } from '@/lib/journeys/failure'
import {
  budgetedJourneyProvider,
  liveJourneyBudget
} from '@/lib/journeys/live-budget'
import type { Question } from '@/lib/assessment/schema'

const question: Question = {
  type: 'choice',
  instructions: 'Classify',
  criteria: { a: null, none: null }
}

const raw = {
  model: 'jev-1.13.0',
  answers: { q: fixtureAnswer(question, 'a') },
  usage: { input_tokens: 1, output_tokens: 1 }
}

test('provider boundary validates options, primitives, distributions and missing answers', () => {
  expect(validateEvaluation(raw, { q: question }).model).toBe('jev-1.13.0')

  expect(() =>
    validateEvaluation({ ...raw, answers: {} }, { q: question })
  ).toThrow()

  expect(() =>
    validateEvaluation(
      { ...raw, answers: { q: { type: 'noul', noul: 0.5 } } },
      { q: question }
    )
  ).toThrow()

  expect(() =>
    validateEvaluation(
      {
        ...raw,
        answers: {
          q: {
            type: 'choice',
            choice: 'made-up',
            confidence: 1,
            probabilities: { a: 0, none: 1 }
          }
        }
      },
      { q: question }
    )
  ).toThrow()

  expect(() =>
    validateEvaluation(
      {
        ...raw,
        answers: {
          q: {
            type: 'choice',
            choice: 'a',
            confidence: 1,
            probabilities: { a: 0.8, none: 0.8 }
          }
        }
      },
      { q: question }
    )
  ).toThrow()
})

test('noul has no confidence field; ordered score must agree with distribution', () => {
  expect(
    validateEvaluation(
      { ...raw, answers: { q: { type: 'noul', noul: 0.4 } } },
      { q: { type: 'noul', instructions: 'Present?' } }
    ).answers.q
  ).toEqual({ type: 'noul', noul: 0.4 })

  const score: Question = {
    type: 'score',
    instructions: 'Rate',
    criteria: ['Low', 'High']
  }

  expect(() =>
    validateEvaluation(
      {
        ...raw,
        answers: { q: { ...fixtureAnswer(score, undefined, 1), score: 0 } }
      },
      { q: score }
    )
  ).toThrow()
})

test('rounding drift between a score and its distribution uses the distribution', () => {
  const score: Question = {
    type: 'score',
    instructions: 'Rate',
    criteria: ['Low', 'Middle', 'High']
  }

  const answer = {
    type: 'score' as const,
    score: 1.2,
    confidence: 0.5,
    legend: { '0': 'Low', '1': 'Middle', '2': 'High' },
    probabilities: { '0': 0.1, '1': 0.5, '2': 0.4 }
  }

  const result = validateEvaluation(
    { ...raw, answers: { q: answer } },
    { q: score }
  )

  expect(result.answers.q).toMatchObject({ type: 'score' })

  expect(
    result.answers.q?.type === 'score' ? result.answers.q.score : null
  ).toBeCloseTo(1.3)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

function requestBody(init: RequestInit) {
  if (typeof init.body !== 'string') throw new Error('Expected a JSON request')

  return JSON.parse(init.body) as {
    model: string
    questions: Record<string, Question>
    state: unknown
  }
}

function successfulResponse(init: RequestInit) {
  const body = requestBody(init)

  return Response.json({
    model: body.model,
    answers: Object.fromEntries(
      Object.entries(body.questions).map(([id, q]) => [id, fixtureAnswer(q)])
    ),
    usage: { input_tokens: 10, output_tokens: 2 }
  })
}

function mockedProvider(
  handler: (_url: unknown, init: RequestInit) => Promise<Response>
) {
  vi.stubEnv('TYPESAFE_API_KEY', 'test-key-never-a-real-credential')
  const fetch = vi.fn<typeof handler>(handler)
  vi.stubGlobal('fetch', fetch)
  return { provider: createLiveProvider('jev-1.13.0'), fetch }
}

test('large batches retain the exact complete state and aggregate physical usage', async () => {
  const { provider, fetch } = mockedProvider(async (_url, init) =>
    successfulResponse(init)
  )

  const state = {
    exactAnswer: '漢'.repeat(40_000),
    source: 'exact canonical source facts'
  }

  const questions = Object.fromEntries(
    Array.from({ length: 9 }, (_, i) => [`q${i}`, question])
  )

  const result = await provider.evaluate(state, questions)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(result.attempts).toBe(2)
  expect(result.usage).toEqual({ input_tokens: 20, output_tokens: 4 })
  expect(Object.keys(result.answers)).toEqual(Object.keys(questions))

  for (const [, init] of fetch.mock.calls)
    expect(requestBody(init).state).toEqual(state)
})

test('offline defaults complete five multi-batch answers beyond 24 successful requests', async () => {
  const { provider, fetch } = mockedProvider(async (_url, init) =>
    successfulResponse(init)
  )

  const cost = liveJourneyBudget(2)
  const run = budgetedJourneyProvider(provider, cost)

  // Long answers split each of these stages into two physical requests.
  const questions = Object.fromEntries(
    Array.from({ length: 9 }, (_, i) => [`q${i}`, question])
  )

  for (let answer = 0; answer < 5; answer++) {
    for (let stage = 0; stage < 3; stage++) {
      const result = await run.provider.evaluate(
        { text: 'x'.repeat(90_001) },
        questions
      )

      expect(Object.keys(result.answers)).toEqual(Object.keys(questions))
    }
  }

  expect(fetch).toHaveBeenCalledTimes(30)
  expect(run.report()).toEqual({ maximum: 1536, usedOrReserved: 30 })

  expect(cost.report()).toMatchObject({
    maximumUsd: 2,
    usage: { jev: { requests: 30 } }
  })
})

test('an explicit offline request cap reports budget exhaustion, not a timeout', async () => {
  expectDiagnostics({
    event: 'jev_batch_failed',
    severity: 'error',
    error: { code: 'evaluation_request_budget_exhausted' }
  })

  const { provider, fetch } = mockedProvider(async (_url, init) =>
    successfulResponse(init)
  )

  const run = budgetedJourneyProvider(provider, liveJourneyBudget(2), 2)

  const questions = Object.fromEntries(
    Array.from({ length: 17 }, (_, i) => [`q${i}`, question])
  )

  await expect(
    run.provider.evaluate(
      { text: 'x'.repeat(90_001) },
      questions,
      undefined,
      undefined,
      true
    )
  ).rejects.toMatchObject({
    message: 'Jev: request budget.',
    evaluation: {
      attempts: 2,
      requests: [
        expect.objectContaining({ status: 200 }),
        expect.objectContaining({ status: 200 })
      ]
    }
  })

  expect(fetch).toHaveBeenCalledTimes(2)

  await expect(
    run.provider.evaluate({}, { q: question })
  ).rejects.toBeInstanceOf(EvaluationRequestBudgetExhausted)

  expect(fetch).toHaveBeenCalledTimes(2)
})

test('the offline dollar cap still blocks calls with request capacity remaining', async () => {
  const { provider, fetch } = mockedProvider(async (_url, init) =>
    successfulResponse(init)
  )

  const run = budgetedJourneyProvider(provider, liveJourneyBudget(0.001))

  await expect(
    run.provider.evaluate({ text: 'x'.repeat(90_001) }, { q: question })
  ).rejects.toThrow('Journey cost budget exhausted')

  expect(fetch).not.toHaveBeenCalled()
})

test('context overflow is permanent and never triggers recursive splitting', async () => {
  expectDiagnostics(
    {
      event: 'jev_call_failed',
      severity: 'error',
      status: 400,
      attempt: 1,
      application: { effect: 'http_response_returned_to_caller' }
    },
    {
      event: 'jev_batch_failed',
      severity: 'error',
      error: {
        type: 'TypeSafeAPIError',
        code: 'max_tokens_exceeded',
        status: 400
      }
    }
  )

  const { provider, fetch } = mockedProvider(async () =>
    Response.json({ message: 'Exceeded token limit' }, { status: 400 })
  )

  await expect(
    provider.evaluate({ original: 'unchanged' }, { a: question, b: question })
  ).rejects.toMatchObject({ status: 400 })

  expect(fetch).toHaveBeenCalledTimes(1)
})

test('transient batch retries respect the physical ceiling and remaining operation budget', async () => {
  expectDiagnostics(
    ...[...Array.from({ length: 12 }, (_, i) => 2 * i + 1), 1].map(
      (attempt) => ({
        event: 'jev_call_failed',
        severity: 'error' as const,
        status: 429,
        attempt,
        application: { effect: 'http_response_returned_to_caller' }
      })
    ),
    {
      event: 'jev_batch_failed',
      severity: 'error',
      error: {
        type: 'ApplicationError',
        code: 'evaluation_request_budget_exhausted'
      }
    }
  )

  let calls = 0

  const { provider, fetch } = mockedProvider(async (_url, init) =>
    ++calls % 2 !== 0
      ? Response.json(
          { message: 'Busy' },
          { status: 429, headers: { 'retry-after-ms': '0' } }
        )
      : successfulResponse(init)
  )

  const questions = Object.fromEntries(
    Array.from({ length: limits.questions }, (_, i) => [`q${i}`, question])
  )

  const state = { text: 'x'.repeat(100_001) }

  await expect(provider.evaluate(state, questions)).resolves.toMatchObject({
    attempts: 24
  })

  expect(fetch).toHaveBeenCalledTimes(24)
  fetch.mockClear()

  await expect(
    provider.evaluate(state, questions, undefined, 2)
  ).rejects.toThrow()

  expect(fetch).toHaveBeenCalledTimes(2)
})

test('an oversized fallback stops without searching for the provider limit', async () => {
  expectDiagnostics(
    {
      event: 'jev_call_failed',
      severity: 'error',
      status: 400,
      attempt: 1,
      application: { effect: 'http_response_returned_to_caller' }
    },
    {
      event: 'jev_batch_failed',
      severity: 'error',
      error: {
        type: 'TypeSafeAPIError',
        code: 'max_tokens_exceeded',
        status: 400
      }
    }
  )

  const { provider, fetch } = mockedProvider(async () =>
    Response.json({ message: 'Exceeded token limit' }, { status: 400 })
  )

  await expect(
    provider.evaluate(
      {},
      { a: question, b: question, c: question, d: question }
    )
  ).rejects.toMatchObject({ status: 400 })

  expect(fetch).toHaveBeenCalledTimes(1)
})

test('authentication failures are not retried, while transient retries have a physical ceiling', async () => {
  expectDiagnostics(
    {
      event: 'jev_call_failed',
      severity: 'error',
      status: 401,
      attempt: 1,
      application: { effect: 'http_response_returned_to_caller' }
    },
    {
      event: 'jev_batch_failed',
      severity: 'error',
      error: {
        type: 'TypeSafeAPIError',
        code: 'provider_http_401',
        status: 401
      }
    },
    {
      event: 'jev_call_failed',
      severity: 'error',
      status: 429,
      attempt: 1,
      application: { effect: 'http_response_returned_to_caller' }
    },
    {
      event: 'jev_call_failed',
      severity: 'error',
      status: 429,
      attempt: 2,
      application: { effect: 'http_response_returned_to_caller' }
    },
    {
      event: 'jev_batch_failed',
      severity: 'error',
      error: {
        type: 'TypeSafeAPIError',
        code: 'provider_http_429',
        status: 429
      }
    }
  )

  const { provider, fetch } = mockedProvider(async () =>
    Response.json({ message: 'Unauthorized' }, { status: 401 })
  )

  await expect(
    provider.evaluate({}, { a: question, b: question })
  ).rejects.toMatchObject({ status: 401 })

  expect(fetch).toHaveBeenCalledTimes(1)

  fetch.mockImplementation(async () =>
    Response.json(
      { message: 'Busy' },
      { status: 429, headers: { 'retry-after-ms': '0' } }
    )
  )

  await expect(provider.evaluate({}, { a: question })).rejects.toMatchObject({
    status: 429
  })

  expect(fetch).toHaveBeenCalledTimes(3)
})

test('caller cancellation stops retry backoff without another physical request', async () => {
  expectDiagnostics(
    {
      event: 'jev_call_failed',
      severity: 'error',
      status: 429,
      attempt: 1,
      application: { effect: 'http_response_returned_to_caller' }
    },
    {
      event: 'jev_batch_failed',
      severity: 'error',
      error: { type: 'ApplicationError', code: 'unexpected_error' }
    }
  )

  const controller = new AbortController()

  const { provider, fetch } = mockedProvider(async () => {
    controller.abort()
    return Response.json({ message: 'Busy' }, { status: 429 })
  })

  await expect(
    provider.evaluate({}, { a: question }, controller.signal)
  ).rejects.toThrow()

  expect(fetch).toHaveBeenCalledTimes(1)
})

test('the shared provider deadline terminates a hanging request and its retries', async () => {
  expectDiagnostics(
    { event: 'jev_call_failed', severity: 'error', status: null, count: 2 },
    {
      event: 'jev_batch_failed',
      severity: 'error',
      error: { type: 'ApplicationError', code: 'unexpected_error' }
    }
  )

  vi.useFakeTimers()

  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(), ms)
    return controller.signal
  })

  const { provider, fetch } = mockedProvider(
    async (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal!.addEventListener(
          'abort',
          () => reject(new Error('Aborted')),
          { once: true }
        )
      })
  )

  const outcome = provider
    .evaluate({}, { a: question })
    .catch((err: unknown) => err)

  await vi.advanceTimersByTimeAsync(45_001)
  expect(await outcome).toBeInstanceOf(Error)
  expect(fetch.mock.calls.length).toBeLessThanOrEqual(3)
})

test('debug records each physical batch and validated response without adding calls or leaking headers', async () => {
  const { provider, fetch } = mockedProvider(async (_url, init) =>
    successfulResponse(init)
  )

  const state = { exactAnswer: '漢'.repeat(40_000) }

  const questions = Object.fromEntries(
    Array.from({ length: 9 }, (_, i) => [`q${i}`, question])
  )

  const plain = await provider.evaluate(state, questions)

  const debug = await provider.evaluate(
    state,
    questions,
    undefined,
    limits.providerAttempts,
    true
  )

  expect(fetch).toHaveBeenCalledTimes(4)
  expect(plain.requests).toBeUndefined()
  const { requests, ...evaluation } = debug
  expect(evaluation).toEqual(plain)
  expect(requests).toHaveLength(2)

  for (const [index, record] of requests!.entries()) {
    const actual = requestBody(fetch.mock.calls[index + 2]![1])

    const body = {
      state,
      model: record.model,
      questions: Object.fromEntries(
        record.questionIds.map((id) => [id, questions[id]])
      )
    }

    expect(body).toEqual(actual)
    expect(record.attempt).toBe(index + 1)
    expect(record.status).toBe(200)

    expect(record.response?.answers).toEqual(
      Object.fromEntries(
        Object.entries(actual.questions).map(([id, q]) => [
          id,
          fixtureAnswer(q)
        ])
      )
    )
  }

  expect(JSON.stringify(requests)).not.toMatch(
    /test-key|authorization|headers|exactAnswer/
  )
})

test('overflow diagnostics retain status without raw provider errors', async () => {
  expectDiagnostics(
    {
      event: 'jev_call_failed',
      severity: 'error',
      status: 400,
      attempt: 1,
      application: { effect: 'http_response_returned_to_caller' }
    },
    {
      event: 'jev_batch_failed',
      severity: 'error',
      error: {
        type: 'TypeSafeAPIError',
        code: 'max_tokens_exceeded',
        status: 400
      }
    }
  )

  const { provider, fetch } = mockedProvider(async () =>
    Response.json(
      { message: 'Exceeded token limit PRIVATE_ERROR_CANARY' },
      { status: 400 }
    )
  )

  const failure = await provider
    .evaluate(
      {},
      { a: question, b: question },
      undefined,
      limits.providerAttempts,
      true
    )
    .catch((err: unknown) => providerFailure('Jev', err))

  expect(fetch).toHaveBeenCalledTimes(1)
  expect(JSON.stringify(failure)).not.toContain('PRIVATE_ERROR_CANARY')
})

test('a rounded live score is accepted and replaced by its distribution expectation', async () => {
  const scoreQuestion: Question = {
    type: 'score',
    instructions: 'Rate gain',
    criteria: ['None', 'Small', 'Useful', 'High']
  }

  const { provider } = mockedProvider(async () =>
    Response.json({
      model: 'jev-1.13.0',
      answers: {
        q: {
          type: 'score',
          score: 0.49,
          confidence: 0.53,
          probabilities: { 0: 0.59, 1: 0.36, 2: 0.05, 3: 0 },
          legend: { 0: 'None', 1: 'Small', 2: 'Useful', 3: 'High' }
        }
      },
      usage: { input_tokens: 10, output_tokens: 2 }
    })
  )

  const result = await provider.evaluate({}, { q: scoreQuestion })
  const answer = result.answers.q
  expect(answer?.type === 'score' ? answer.score : null).toBeCloseTo(0.46)
})

test('failed later batch retains validated responses and physical diagnostics without transport secrets', async () => {
  expectDiagnostics(
    {
      event: 'jev_call_failed',
      severity: 'error',
      status: 401,
      attempt: 2,
      application: { effect: 'http_response_returned_to_caller' }
    },
    {
      event: 'jev_batch_failed',
      severity: 'error',
      error: {
        type: 'TypeSafeAPIError',
        code: 'provider_http_401',
        status: 401
      }
    }
  )

  let calls = 0

  const { provider } = mockedProvider(async (_url, init) =>
    ++calls === 1
      ? successfulResponse(init)
      : Response.json(
          { message: 'private response body' },
          {
            status: 401,
            headers: { 'x-private': 'private header' }
          }
        )
  )

  const questions = Object.fromEntries(
    Array.from({ length: 9 }, (_, i) => [`q${i}`, question])
  )

  const failure = await provider
    .evaluate({ text: '漢'.repeat(40_000) }, questions, undefined, 24, true)
    .then(
      () => {
        throw new Error('Expected failure')
      },
      (err: unknown) => providerFailure('Jev', err)
    )

  expect(failure.message).toContain('HTTP 401')
  expect(failure.evaluation?.attempts).toBe(2)
  expect(failure.evaluation?.requests?.map((r) => r.status)).toEqual([200, 401])

  expect(
    Object.keys(failure.evaluation!.requests![0]!.response!.answers)
  ).toHaveLength(8)

  expect(failure.evaluation!.requests![1]!.response).toBeUndefined()

  for (const secret of [
    'private response body',
    'private header',
    'test-key-never-a-real-credential'
  ])
    expect(JSON.stringify(failure)).not.toContain(secret)
})

test('a second transient failure ends the whole operation after exactly two calls', async () => {
  expectDiagnostics(
    {
      event: 'jev_call_failed',
      severity: 'error',
      status: 503,
      attempt: 1,
      application: { effect: 'http_response_returned_to_caller' }
    },
    {
      event: 'jev_call_failed',
      severity: 'error',
      status: 503,
      attempt: 2,
      application: { effect: 'http_response_returned_to_caller' }
    },
    {
      event: 'jev_batch_failed',
      severity: 'error',
      error: {
        type: 'TypeSafeAPIError',
        code: 'provider_http_503',
        status: 503
      }
    }
  )

  const { provider, fetch } = mockedProvider(async () =>
    Response.json(
      { message: 'Busy' },
      { status: 503, headers: { 'retry-after-ms': '0' } }
    )
  )

  await expect(provider.evaluate({}, { a: question })).rejects.toMatchObject({
    status: 503,
    attempts: 2
  })

  expect(fetch).toHaveBeenCalledTimes(2)
})

test('maximum fork history preserves all thirty multibyte answers across planned batches', async () => {
  const state = {
    answers: Array.from({ length: limits.maxPrompts }, (_, i) => ({
      id: `answer-${i}`,
      text: '漢'.repeat(limits.answerChars)
    }))
  }

  const { provider, fetch } = mockedProvider(async (_url, init) => {
    expect(requestBody(init).state).toEqual(state)
    return successfulResponse(init)
  })

  const questions = Object.fromEntries(
    Array.from({ length: limits.questions }, (_, i) => [`q${i}`, question])
  )

  const result = await provider.evaluate(state, questions)
  expect(fetch).toHaveBeenCalledTimes(12)
  expect(result.attempts).toBeLessThanOrEqual(limits.providerAttempts)
  expect(Object.keys(result.answers)).toHaveLength(limits.questions)
})

test('a TypeSafe 402 is permanent, reads as out of credits and keeps earlier usage', async () => {
  expectDiagnostics(
    {
      event: 'jev_call_failed',
      severity: 'error',
      status: 402,
      attempt: 2,
      application: { effect: 'http_response_returned_to_caller' }
    },
    {
      event: 'jev_batch_failed',
      severity: 'error',
      error: {
        type: 'TypeSafeAPIError',
        code: 'provider_http_402',
        status: 402,
        providerErrorType: 'billing_error'
      }
    }
  )

  vi.stubEnv('TYPESAFE_API_KEY', 'test-key-never-a-real-credential')
  let calls = 0

  const fetch = vi.fn<(url: unknown, init: RequestInit) => Promise<Response>>(
    async (_url, init) =>
      ++calls === 1
        ? successfulResponse(init)
        : Response.json(
            {
              detail: {
                error_type: 'billing_error',
                message:
                  'Your organization has no available TypeSafe API credits.'
              }
            },
            { status: 402 }
          )
  )

  vi.stubGlobal('fetch', fetch)
  const usage: Array<{ input_tokens: number; output_tokens: number }> = []

  const provider = createLiveProvider('jev-1.13.0', {
    onUsage: (call) => usage.push(call)
  })

  const questions = Object.fromEntries(
    Array.from({ length: 9 }, (_, i) => [`q${i}`, question])
  )

  const error = await provider
    .evaluate({ text: '漢'.repeat(40_000) }, questions)
    .catch((err: unknown) => err)

  expect(error).toBeInstanceOf(EvaluationFailure)
  expect(error).toMatchObject({ status: 402, attempts: 2 })
  expect(isProviderOutOfCredits(error)).toBe(true)
  // Never retried: a refill is not seconds away.
  expect(fetch).toHaveBeenCalledTimes(2)
  // The first batch was billed and is counted even though the operation failed.
  expect(usage).toEqual([{ input_tokens: 10, output_tokens: 2 }])
})
