import type { Locator, Page } from '@playwright/test'
import { expect, test, startAssessment, skipSelfPlacement } from './fixtures'

async function reachResult(page: Page) {
  await startAssessment(page)

  // Fixture judgments place the map after one answer; this does not test live semantics.
  await page
    .getByLabel('Your answer', { exact: true })
    .fill('I expect useful tools and serious risks, depending on oversight.')

  await page.getByRole('button', { name: /^Continue/ }).click()
  await page.getByRole('button', { name: 'View my results' }).click()
  await skipSelfPlacement(page)
}

test('the result shares a card-only link, created on first use, and publishing beside it', async ({
  page,
  context
}) => {
  await reachResult(page)
  const id = new URL(page.url()).pathname.split('/').at(-1)!
  const bar = page.getByRole('region', { name: 'Share your result' })
  await expect(bar).toBeVisible()
  await expect(bar).toContainText('Where do you land?')

  await expect(bar).toContainText(
    'Posts link to a page with just your results. Your answers stay private.'
  )

  const xLink = async () =>
    new URL(
      (await bar.getByRole('link', { name: 'Post on X' }).getAttribute('href'))!
    )

  // Until someone shares, no link exists and composers point home.
  const before = await xLink()
  expect(before.origin + before.pathname).toBe('https://x.com/intent/post')
  expect(new URL(before.searchParams.get('url')!).pathname).toBe('/')
  expect(before.searchParams.get('text')).toContain('Where do you land?')

  for (const name of ['Threads', 'Bluesky', 'LinkedIn'])
    await expect(bar.getByRole('link', { name })).toHaveAttribute(
      'target',
      '_blank'
    )

  await expect(
    bar.getByRole('button', { name: 'Stop sharing link' })
  ).toHaveCount(0)

  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await bar.getByRole('button', { name: 'Copy link' }).click()
  await expect(page.getByText('Link copied.', { exact: true })).toBeVisible()
  await expect(bar.getByLabel('Name on your link')).toHaveCount(0)

  const copied = new URL(
    await page.evaluate(() => navigator.clipboard.readText())
  )

  expect(copied.pathname).toMatch(/^\/s\/[A-Za-z0-9_-]{16}$/)
  expect(copied.searchParams.get('ref')).toBe('share-copy-link')
  // The link is reused, so every composer previews the participant's card.
  const after = new URL((await xLink()).searchParams.get('url')!)
  expect(after.pathname).toBe(copied.pathname)
  expect(after.searchParams.get('ref')).toBe('share-x')

  // Stopping revokes it; the next share creates a new one.
  await bar.getByRole('button', { name: 'Stop sharing link' }).click()
  await expect(page.getByText('Sharing stopped')).toBeVisible()
  expect((await page.request.get(copied.pathname)).status()).toBe(404)
  expect(new URL((await xLink()).searchParams.get('url')!).pathname).toBe('/')

  // Publishing moved from above the conversation into the share bar.
  await bar.getByRole('button', { name: 'Publish assessment' }).click()

  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Publish assessment' })
    .click()

  await expect(bar).toContainText('Your answers and results are public')

  const published = new URL(
    (await bar.getByRole('link', { name: 'Post on X' }).getAttribute('href'))!
  ).searchParams.get('url')!

  expect(new URL(published).pathname).toBe(`/public/assessments/${id}`)

  // Visitors get one compare prompt. Wider screens already show the header
  // CTA, so it follows the results and replaces the closing card.
  await page.goto(`/public/assessments/${id}`)

  await expect(
    page.getByRole('heading', { level: 1, name: 'A shared AI worldview' })
  ).toBeVisible()

  await expect(
    page.getByRole('region', { name: 'Share your result' })
  ).toHaveCount(0)

  const prompts = page
    .locator('[data-slot="card"]:visible')
    .filter({ hasText: 'Where do you land?' })

  const top = async (locator: Locator) =>
    (await locator.boundingBox())!.y + (await page.evaluate(() => scrollY))

  const map = page.locator('[data-slot="worldview-map-svg"]').first()
  const conversation = page.getByRole('heading', { name: 'Full conversation' })
  await expect(prompts).toHaveCount(1)
  expect(await top(prompts)).toBeGreaterThan(await top(map))
  expect(await top(prompts)).toBeLessThan(await top(conversation))
  // Phones hide the header CTA, so the prompt leads, with the closing card kept.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(prompts).toHaveCount(2)
  expect(await top(prompts.first())).toBeLessThan(await top(map))
  expect(await top(prompts.last())).toBeGreaterThan(await top(conversation))
})

test('simulated-user pages invite a comparison, pinned on phones', async ({
  page
}) => {
  await page.goto('/users/karpathy')
  const name = (await page.getByRole('heading', { level: 1 }).textContent())!

  await expect(
    page.getByText(`Where do you land vs ${name.trim()}?`, { exact: true })
  ).toBeVisible()

  const pinned = page
    .locator('.fixed')
    .filter({ hasText: 'Where do you land?' })

  await expect(pinned).toBeHidden()
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(pinned).toBeVisible()

  await expect(
    pinned.getByRole('link', { name: 'Map my worldview' })
  ).toHaveAttribute('href', '/assessments?start=1&compare=persona%3Akarpathy')
})
