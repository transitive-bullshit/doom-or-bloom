import { readFile, writeFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'

async function pauseIntentClock(page: Page) {
  const start = new Date('2026-10-11T00:00:00Z')
  await page.clock.install({ time: start })
  // A future pause avoids racing the automatically advancing install clock.
  // No intent has been selected yet; subsequent deadlines are driven explicitly.
  await page.clock.pauseAt(new Date(start.getTime() + 60_000))
}

test('build-time public shares serve cached HTML, RSC and social images with the database unavailable', async ({
  request
}) => {
  const manifest = JSON.parse(
    await readFile('.next/prerender-manifest.json', 'utf8')
  )

  // Pages render in app/[locale] (English at /en); images stay unprefixed.
  const paths = Object.keys(manifest.routes)
    .filter((path) => /^\/en\/public\/assessments\/[^/]+$/.test(path))
    .map((path) => path.slice('/en'.length))

  test.skip(
    paths.length === 0,
    'No public participant assessments at build time'
  )

  for (const path of paths) {
    const image = `${path}/social-image.png`

    for (const route of [`/en${path}`, image])
      expect(manifest.routes[route]?.initialRevalidateSeconds, route).toBe(
        172800
      )

    for (const headers of [{}, { RSC: '1' }] as Record<string, string>[]) {
      const response = await request.get(path, { headers })
      expect(response.status(), path).toBe(200)
      expect(response.headers()['x-nextjs-cache'], path).toBe('HIT')

      expect(response.headers()['cache-control'], path).toContain(
        's-maxage=172800'
      )
    }

    // Crawlers fetch versioned URLs; each is served from the build output.
    const preview = await request.get(`${image}?v=build`)
    expect(preview.status(), image).toBe(200)
    expect(preview.headers()['x-nextjs-cache'], image).toBe('HIT')
    expect(preview.headers()['content-type'], image).toBe('image/png')
  }
})

test('every built profile serves initial HTML and RSC without a database', async ({
  request
}) => {
  const manifest = JSON.parse(
    await readFile('.next/prerender-manifest.json', 'utf8')
  )

  const profiles = Object.keys(manifest.routes)
    .filter((path) => path.startsWith('/en/users/'))
    .map((path) => path.slice('/en'.length))

  expect(profiles.length).toBeGreaterThan(0)

  for (const path of profiles) {
    const response = await request.get(path)
    expect(response.status(), path).toBe(200)
    expect(response.headers()['x-nextjs-cache'], path).toBe('HIT')
    const html = await response.text()
    expect(html, path).toContain('Simulated Assessment')
    expect(html, path).toContain('id="answer-1"')
    const rsc = await request.get(path, { headers: { RSC: '1' } })
    expect(rsc.status(), path).toBe(200)
    expect(rsc.headers()['content-type'], path).toContain('text/x-component')
    expect(rsc.headers()['x-nextjs-cache'], path).toBe('HIT')
  }
})

test('proximity warms at most three profiles, cancels passing intent, and reuses one on click', async ({
  page
}, testInfo) => {
  // Session personalization remains separate from the static profile.
  await page.route('**/api/auth/get-session*', (route) =>
    route.fulfill({ json: null })
  )

  const requests: string[] = []

  page.on('request', (request) => {
    const url = new URL(request.url())

    if (url.pathname.startsWith('/users/') && request.headers().rsc === '1')
      requests.push(url.pathname)
  })

  await page.goto('/users')

  await expect(page.locator('.study-chart')).toHaveAttribute(
    'data-portraits-ready',
    'true'
  )

  await expect(page.locator('.study-chart')).toHaveAttribute(
    'data-layout-ready',
    'true'
  )

  // Proximity targets are measured from resting portraits.
  await expect(page.locator('.study-chart')).toHaveAttribute(
    'data-reveal',
    /^(landed|fade)$/
  )

  await pauseIntentClock(page)
  await page.mouse.move(0, 0)
  // Advance past the intent deadline without depending on machine load.
  await page.clock.runFor(400)
  expect(requests).toEqual([])

  const target = await page.locator('.study-chart').evaluate((chart) => {
    const bounds = chart.getBoundingClientRect()

    const points = Array.from(
      chart.querySelectorAll<HTMLAnchorElement>('.study-portrait'),
      (link) => {
        const rect = link.getBoundingClientRect()

        return {
          href: link.getAttribute('href')!,
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          radius: rect.width / 2
        }
      }
    )

    // Dense clusters can leave a portrait's center under a neighbor; only a
    // portrait that receives its own click can demonstrate reuse on click.
    const clickable = new Set(
      points
        .filter(
          (point) =>
            document
              .elementFromPoint(point.x, point.y)
              ?.closest('a')
              ?.getAttribute('href') === point.href
        )
        .map((point) => point.href)
    )

    // Find an empty patch near a portrait; there must be no actual link hover.
    for (const point of points) {
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1]
      ]) {
        const x = point.x + dx! * (point.radius + 18)
        const y = point.y + dy! * (point.radius + 18)

        if (
          x <= bounds.left ||
          x >= bounds.right ||
          y <= bounds.top ||
          y >= Math.min(bounds.bottom, innerHeight)
        )
          continue

        const node = document.elementFromPoint(x, y)
        if (!node || !chart.contains(node) || node.closest('a')) continue

        const nearest = [...points].sort(
          (a, b) =>
            Math.hypot(a.x - x, a.y - y) -
            a.radius -
            (Math.hypot(b.x - x, b.y - y) - b.radius)
        )[0]!

        if (!clickable.has(nearest.href)) continue
        return { x, y, href: nearest.href }
      }
    }

    return null
  })

  expect(target).not.toBeNull()
  await page.mouse.move(target!.x, target!.y)
  await page.mouse.move(0, 0)
  await page.clock.runFor(400)
  expect(requests).toEqual([])

  const warmed = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === target!.href &&
      response.request().headers().rsc === '1'
  )

  await page.mouse.move(target!.x, target!.y)
  await page.clock.runFor(1000)
  await (await warmed).finished()
  // The complete static RSC response is the observable settlement boundary.
  expect(requests).toContain(target!.href)
  expect(new Set(requests).size).toBeLessThanOrEqual(3)

  // The directory's small dots for unlisted people warm on direct hover only.
  const portraits = await page
    .locator('.study-chart .study-portrait')
    .evaluateAll((links) => links.map((link) => link.getAttribute('href')))

  expect(requests.filter((href) => !portraits.includes(href))).toEqual([])
  await page.mouse.move(0, 0)
  const count = requests.length
  const start = Date.now()
  await page.locator(`.study-portrait[href="${target!.href}"]`).click()
  await expect(page.locator('[data-slot="worldview-map"]')).toBeVisible()
  await expect(page).toHaveURL(new RegExp(`${target!.href}$`))
  expect(requests).toHaveLength(count)
  const evidence = testInfo.outputPath('prefetched-navigation.json')

  await writeFile(
    evidence,
    JSON.stringify({
      href: target!.href,
      clickToVisibleMs: Date.now() - start,
      clickTimeProfileRequests: requests.length - count
    })
  )

  await testInfo.attach('prefetched-navigation.json', {
    path: evidence,
    contentType: 'application/json'
  })
})

test('keyboard focus warms a directory profile without viewport prefetching', async ({
  page
}) => {
  await page.route('**/api/auth/get-session*', (route) =>
    route.fulfill({ json: null })
  )

  await page.goto('/users')
  // The directory lists 48 people at first; Simon Willison may be further down.
  // A keyboard user reaches him this way. After a mouse click, Chrome treats
  // the later programmatic focus as pointer focus, which rightly stays cold.
  await page.getByRole('button', { name: /^Show all/ }).press('Enter')
  const link = page.locator('.study-legend a[href="/users/simonw"]')

  const warmed = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === '/users/simonw' &&
      response.request().headers().rsc === '1'
  )

  await link.focus()
  await (await warmed).finished()
  // Stay in the focused link's viewport so this exercises pointer priority,
  // independently of the intentional cancellation while scrolling.
  const neighbor = link.locator('xpath=preceding-sibling::a[1]')
  const neighborPath = await neighbor.getAttribute('href')

  const pointerWarm = page.waitForResponse(
    (response) =>
      new URL(response.url()).pathname === neighborPath &&
      response.request().headers().rsc === '1'
  )

  await neighbor.hover()
  await (await pointerWarm).finished()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/users\/simonw$/)

  await expect(
    page.getByRole('heading', { level: 1, name: 'Simon Willison' })
  ).toBeVisible()
})

test('directory paging moves focus but warms a profile only for visible focus', async ({
  page
}) => {
  await page.route('**/api/auth/get-session*', (route) =>
    route.fulfill({ json: null })
  )

  const requests: string[] = []

  page.on('request', (request) => {
    const url = new URL(request.url())

    if (url.pathname.startsWith('/users/') && request.headers().rsc === '1')
      requests.push(url.pathname)
  })

  const links = page.locator('.study-legend a')
  const all = page.getByRole('button', { name: /^Show all/ })
  await page.goto('/users')
  await pauseIntentClock(page)
  await all.click()
  await expect(links.nth(48)).toBeFocused()
  await page.clock.runFor(400)
  expect(requests).toEqual([])

  await page.goto('/users')
  await all.focus()
  await page.keyboard.press('Enter')
  await expect(links.nth(48)).toBeFocused()
  const first = await links.nth(48).getAttribute('href')
  await expect.poll(() => [...new Set(requests)]).toEqual([first])
})

test('data saver suppresses speculative profile requests', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'connection', {
      value: Object.assign(new EventTarget(), {
        saveData: true,
        effectiveType: '4g'
      })
    })
  })

  await page.route('**/api/auth/get-session*', (route) =>
    route.fulfill({ json: null })
  )

  const requests: string[] = []

  page.on('request', (request) => {
    if (new URL(request.url()).pathname.startsWith('/users/'))
      requests.push(request.url())
  })

  await page.goto('/users')
  await pauseIntentClock(page)
  await page.getByRole('button', { name: /^Show all/ }).click()
  await page.locator('.study-legend a[href="/users/simonw"]').hover()
  await page.clock.runFor(500)
  expect(requests).toEqual([])
})
