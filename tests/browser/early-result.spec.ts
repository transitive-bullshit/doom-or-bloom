import type { AssessmentResponse } from '../../lib/assessment/schema'
import { startAssessment, mockEvaluation, skipSelfPlacement } from './fixtures'
import { expect, test } from './fixtures'
import { execFileSync } from 'node:child_process'

// The browser uses the real engine with explicit mocked judgments in a
// server-conditioned Node process. No live inference is made.
test('automatic results after the answer floor offer voluntary follow-ups and scoped detail cards', async ({
  page
}, testInfo) => {
  const operations: string[] = []

  await mockEvaluation(page, async (input) => {
    operations.push(input.operation.type)

    const response = JSON.parse(
      execFileSync(
        process.execPath,
        [
          '--conditions=react-server',
          '--import',
          'tsx',
          'tests/browser/early-engine.ts'
        ],
        { input: JSON.stringify(input), encoding: 'utf8' }
      )
    ) as AssessmentResponse

    return response
  })

  await startAssessment(page)

  // Mocked judgments place the map at once; automatic results wait for four answers.
  for (let i = 0; i < 4; i++) {
    await page
      .getByLabel('Your answer', { exact: true })
      .fill(
        'I expect useful tools and serious risks, with outcomes depending on oversight. Research should continue, but deployment should require meaningful safeguards.'
      )

    await page.getByRole('button', { name: /^Continue/ }).click()

    if (i < 3)
      await expect(page.getByLabel('Your answer', { exact: true })).toHaveValue(
        ''
      )
  }

  await skipSelfPlacement(page)
  await expect(page.getByRole('region', { name: 'More details' })).toBeVisible()

  await page
    .getByRole('region', { name: 'More details' })
    .screenshot({ path: testInfo.outputPath('worldview-details.png') })

  const matches = page.getByRole('region', { name: 'Your closest worldviews' })
  await expect(matches.getByRole('link')).toHaveCount(3)
  await expect(matches.getByRole('img')).toHaveCount(3)
  const firstMatch = matches.getByRole('link').first()
  await expect(firstMatch).toHaveAttribute('href', /^\/users\//)
  await firstMatch.focus()
  await expect(firstMatch).toBeFocused()

  await matches.screenshot({
    path: testInfo.outputPath('closest-personas.png')
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await expect(matches).toBeVisible()

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true)

  await matches.screenshot({
    path: testInfo.outputPath('closest-personas-mobile.png')
  })

  const destination = await firstMatch.getAttribute('href')
  const personaPage = await page.context().newPage()
  await personaPage.goto(destination!)
  await expect(personaPage.getByRole('heading', { level: 1 })).toBeVisible()
  await personaPage.close()
  expect(operations).toEqual(['answer', 'answer', 'answer', 'answer'])

  await page
    .getByRole('button', { name: 'Continue answering questions' })
    .click()

  await expect(page.getByLabel('Your answer', { exact: true })).toBeVisible()

  expect(operations).toEqual([
    'answer',
    'answer',
    'answer',
    'answer',
    'continue'
  ])
})
