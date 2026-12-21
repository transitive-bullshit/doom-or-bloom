import { test as base, expect, type Page } from '@playwright/test'
import { z } from 'zod'
import {
  assessmentSchema,
  type Assessment,
  type AssessmentRequest,
  type AssessmentResponse
} from '../../lib/assessment/schema'
import { submitSchema } from '../../lib/assessments/contracts'

const idSchema = z.object({ id: z.string() })
const sessionSchema = z.object({ user: idSchema }).nullish()

const savedSchema = z.object({
  assessment: assessmentSchema,
  unsaved: z.boolean().optional()
})

function ownerId(session: unknown) {
  return z.object({ user: idSchema }).parse(session).user.id
}

export { expect }
export const test = base.extend({
  page: async ({ page, baseURL }, providePage) => {
    await providePage(page)
    // Remove only records owned by this test's browser session.
    const response = await page.request.get(`${baseURL}/api/assessments`)
    if (!response.ok()) return
    const items = z.array(idSchema).parse(await response.json())

    for (const item of items)
      await page.request.delete(`${baseURL}/api/assessments/${item.id}`, {
        headers: { origin: baseURL! }
      })
  }
})

/** Skips the self-placement step that precedes a first result. */
export async function skipSelfPlacement(page: Page) {
  await expect(
    page.getByRole('heading', { name: 'Your results are ready', exact: true })
  ).toBeVisible()

  await page.getByRole('button', { name: 'Skip', exact: true }).click()

  await expect(
    page.getByRole('heading', { name: 'Results', exact: true })
  ).toBeVisible()
}

export async function startAssessment(page: Page) {
  await page.goto('/assessment')

  await page
    .getByRole('link', { name: 'Map your own worldview', exact: true })
    .last()
    .click()

  await expect(page).toHaveURL(/\/assessments\/[a-f0-9-]+$/)
}

/** UI fixture seam: authorization reads and writes still use saved DB state. */
export async function mockEvaluation(
  page: Page,
  evaluate: (input: AssessmentRequest) => Promise<AssessmentResponse>
) {
  await page.route(/\/api\/assessments\/[a-f0-9-]+$/, async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    const submission = submitSchema.parse(route.request().postDataJSON())
    const read = await page.request.get(route.request().url())
    expect(read.ok()).toBe(true)
    const saved = savedSchema.parse(await read.json())

    const response = await evaluate({
      assessment: saved.assessment,
      requestId: submission.requestKey,
      operation: submission.operation,
      debug: submission.debug
    })

    const userId = ownerId(
      await (await page.request.get('/api/auth/get-session')).json()
    )

    const { execFileSync } = await import('node:child_process')

    const json: unknown = JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--conditions=react-server',
          '--import',
          'tsx',
          'tests/browser/persist-engine-response.ts'
        ],
        {
          input: JSON.stringify({
            submission,
            response,
            ownerId: userId,
            draft: saved.unsaved ? saved.assessment : undefined
          }),
          encoding: 'utf8'
        }
      )
    )

    await route.fulfill({ json })
  })
}

export async function seedAssessment(page: Page, assessment: Assessment) {
  await page.goto('/assessment')
  const origin = new URL(page.url()).origin

  let session = sessionSchema.parse(
    await (await page.request.get('/api/auth/get-session')).json()
  )

  if (!session?.user) {
    const response = await page.request.post('/api/auth/sign-in/anonymous', {
      headers: { origin },
      data: {}
    })

    expect(response.ok()).toBe(true)
    session = sessionSchema.parse(await response.json())
  }

  const { execFileSync } = await import('node:child_process')

  const userId = ownerId(session)

  const { id } = idSchema.parse(
    JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--conditions=react-server',
          '--import',
          'tsx',
          'tests/browser/seed-assessment.ts'
        ],
        {
          input: JSON.stringify({ ownerId: userId, assessment }),
          encoding: 'utf8'
        }
      )
    )
  )

  if (assessment.draft)
    await page.evaluate(
      ({ id, promptId, text }) => {
        localStorage.setItem(
          `doom-or-bloom:draft:${id}`,
          JSON.stringify({ promptId, text })
        )
      },
      { id, promptId: assessment.prompts.at(-1)!.id, text: assessment.draft }
    )

  await page.goto(`/assessments/${id}`)
  return id
}

export async function savedAssessment(page: Page) {
  const id = new URL(page.url()).pathname.split('/').at(-1)!
  const response = await page.request.get(`/api/assessments/${id}`)
  expect(response.ok()).toBe(true)

  return savedSchema.parse(await response.json()).assessment
}
