import { expect, test } from './fixtures'
import { people } from '../../components/landing/people'

test('landing portraits use tooltips and link to results; assessment drafts survive a trip home', async ({
  page
}) => {
  await page.goto('/')

  await expect(
    page.getByRole('heading', { name: 'How will AI change our future?' })
  ).toBeVisible()

  const portrait = page.getByRole('link', {
    name: 'View Eliezer Yudkowsky results'
  })

  await expect(portrait).not.toHaveAttribute('title')
  await portrait.hover()
  await expect(portrait.locator('span')).toHaveText('Eliezer Yudkowsky')
  await expect(portrait.locator('span')).toHaveCSS('opacity', '1')
  await portrait.click()
  await expect(page).toHaveURL(/\/users\/esyudkowsky$/)
  await expect(page.locator('[data-slot=worldview-map]')).toHaveCount(1)
  await expect(page.getByText(/^Eliezer Yudkowsky’s P\(doom\)/)).toBeVisible()

  await expect(
    page.getByText('What his outlook hinges on', { exact: true })
  ).toBeVisible()

  const marker = page.locator('[data-persona-marker="Eliezer Yudkowsky"]')

  await expect(marker.locator('image')).toHaveAttribute(
    'data-export-src',
    '/personas/yudkowsky.jpg'
  )

  await expect(page.getByText('Your view', { exact: true })).toHaveCount(0)
  const sources = page.getByRole('region', { name: 'Sources', exact: true })
  await expect(sources.getByRole('heading', { name: 'Sources' })).toBeVisible()

  await expect(sources.getByRole('link').first()).toHaveAttribute(
    'href',
    'https://time.com/6266923/ai-eliezer-yudkowsky-open-letter-not-enough/'
  )

  await expect(
    page.getByRole('region', { name: 'More details' })
  ).toContainText('Human influence')

  await page
    .getByRole('link', { name: 'Map your own worldview' })
    .last()
    .click()

  await expect(page).toHaveURL(/\/assessments\/[a-f0-9-]+$/)
  const savedUrl = page.url()
  const answer = page.getByLabel('Your answer', { exact: true })
  await answer.fill('A draft that should survive navigation.')

  await page
    .getByRole('banner')
    .getByRole('link', { name: 'Doom or Bloom', exact: true })
    .click()

  await expect(page).toHaveURL(/\/$/)
  await page.goBack()
  await expect(page).toHaveURL(savedUrl)
  await expect(answer).toHaveValue('A draft that should survive navigation.')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')

  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(390)

  const cta = page.getByRole('link', { name: 'Map your own worldview' }).last()
  await cta.scrollIntoViewIfNeeded()
  await expect(cta).toBeInViewport()
})

test('featured portraits stay square and inside their circular frames', async ({
  page
}) => {
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/')
    const portraits = page.locator('.study-point')
    await expect(portraits.first()).toBeVisible()

    // Measure resting frames, not portraits tilted mid-entrance.
    await expect(page.locator('.study-chart')).toHaveAttribute(
      'data-reveal',
      /^(landed|fade)$/
    )

    await portraits.evaluateAll(async (elements) => {
      await Promise.all(
        elements.map((element) => element.querySelector('img')!.decode())
      )
    })

    const overflow = await portraits.evaluateAll((elements) =>
      elements.flatMap((element) => {
        const image = element.querySelector('img')!.getBoundingClientRect()
        const frame = element.getBoundingClientRect()

        return Math.abs(image.width - image.height) > 0.5 ||
          image.bottom > frame.bottom ||
          image.right > frame.right
          ? [
              {
                person: element.getAttribute('aria-label'),
                image: [image.width, image.height],
                frame: [frame.width, frame.height]
              }
            ]
          : []
      })
    )

    expect(overflow).toEqual([])
  }
})

test('persona framing uses her/their and exports the portrait in the map', async ({
  page
}, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto('/users/drfeifei')

  await expect(
    page.getByText('What her outlook hinges on', { exact: true })
  ).toBeVisible()

  const map = page.locator('[data-slot=worldview-map]')

  await expect(map.locator('[data-persona-marker] image')).toHaveAttribute(
    'data-export-src',
    '/personas/li.jpg'
  )

  await expect(map.locator('.map-stat')).toHaveCount(0)

  await expect(map.getByRole('heading', { level: 2 })).toHaveCSS(
    'font-size',
    '28px'
  )

  const portrait = map.locator('[data-persona-marker]')

  const summary = (await portrait.getAttribute('aria-label'))!.replace(
    'Fei-Fei Li: ',
    ''
  )

  await expect(map.locator('p').filter({ hasText: summary })).toHaveCount(0)
  await portrait.hover()
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  await expect(portrait).toHaveCSS('cursor', 'auto')
  await expect(portrait).not.toHaveAttribute('tabindex')
  const downloading = page.waitForEvent('download')
  await map.getByRole('button', { name: 'Map image actions' }).click()
  await page.getByRole('menuitem', { name: 'Download PNG' }).click()
  await (await downloading).saveAs(testInfo.outputPath('persona-map.png'))
  await page.goto('/users/tszzl')

  await expect(
    page.getByText('What their outlook hinges on', { exact: true })
  ).toBeVisible()

  expect(errors).toEqual([])
})

test('persona probability uses a dated public statement with its outcome and source', async ({
  page
}) => {
  await page.goto('/users/noahpinion')

  await expect(
    page.getByText('Noah Smith’s stated P(doom)', { exact: true })
  ).toBeVisible()

  await expect(page.getByText('≈10%', { exact: true })).toBeVisible()

  await expect(
    page.getByText(
      'Civilization collapse from AI-enabled bioterrorism; not human extinction',
      { exact: true }
    )
  ).toBeVisible()

  // The card grounds the number in the person's own words and the source.
  await expect(
    page.getByText('“about a 10% chance of bringing down civilization”')
  ).toBeVisible()

  await expect(page.getByText(/· Aug 2026/)).toBeVisible()
  await expect(page.getByText(/Separately states 30%/)).toHaveCount(0)

  // Their own number links its source, not our method.
  await expect(
    page.getByRole('link', { name: 'How we estimate P(doom)' })
  ).toHaveCount(0)
})

test('a simulated P(doom) links quietly to how we estimate it', async ({
  page
}) => {
  await page.goto('/users/tszzl')
  const link = page.getByRole('link', { name: 'How we estimate P(doom)' })

  await expect(link).toHaveAttribute(
    'href',
    '/blog/why-p-doom-estimates-vary#how-doom-or-bloom-estimates-pdoom'
  )

  await link.click()

  await expect(page).toHaveURL(
    /\/blog\/why-p-doom-estimates-vary#how-doom-or-bloom-estimates-pdoom$/
  )

  await expect(
    page.locator('#how-doom-or-bloom-estimates-pdoom')
  ).toBeInViewport()
})

test('persona answer references open the transcript and navigate to the exact answer', async ({
  page
}) => {
  // Simulated answers start closed; a reference in the results opens them.
  await page.goto('/users/geoffreyhinton')

  const disclosure = page.getByRole('button', {
    name: /View questions and simulated answers/
  })

  await expect(disclosure).toHaveAttribute('aria-expanded', 'false')
  const link = page.getByRole('link', { name: /^Answer \d+$/ }).first()
  const hash = (await link.getAttribute('href'))!
  await expect(link).toHaveCSS('text-decoration-line', 'none')
  await link.click()
  await expect(disclosure).toHaveAttribute('aria-expanded', 'true')
  await expect(page).toHaveURL(new RegExp(`${hash}$`))
  await expect(page.locator(hash)).toBeFocused()
  await expect(page.locator(hash)).toBeInViewport()
  await disclosure.click()
  await link.focus()
  await page.keyboard.press('Enter')
  await expect(disclosure).toHaveAttribute('aria-expanded', 'true')
  await expect(page.locator(hash)).toBeFocused()
  await page.reload()
  await expect(page.locator(hash)).toBeFocused()
})

test('people legend keeps display names readable across responsive sizes and larger text', async ({
  page
}, testInfo) => {
  await page.goto('/')
  const legend = page.locator('.landing-map-legend')
  await expect(legend.locator('a[href="/users/esyudkowsky"]')).toBeVisible()

  for (const width of [1365, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 960 })

    if (width === 320) {
      await page.addStyleTag({
        content: '.map-study .landing-map-legend a { font-size: 20px; }'
      })
    }

    const clipped = await legend
      .locator('.study-person-name')
      .evaluateAll((names) =>
        names
          .filter(
            (name) =>
              name.scrollWidth > name.clientWidth ||
              name.scrollHeight > name.clientHeight
          )
          .map((name) => name.textContent)
      )

    expect(clipped).toEqual([])

    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
      .toBeLessThanOrEqual(width)

    await legend.screenshot({
      path: testInfo.outputPath(`people-legend-${width}.png`)
    })
  }
})

test('legacy persona URLs redirect to user pages and user pages omit the back link', async ({
  page,
  request
}) => {
  const response = await request.get('/personas/esyudkowsky', {
    maxRedirects: 0
  })

  expect(response.status()).toBe(308)
  expect(response.headers().location).toBe('/users/esyudkowsky')
  await page.goto('/personas/esyudkowsky#answer-1')
  await expect(page).toHaveURL(/\/users\/esyudkowsky#answer-1$/)

  await expect(
    page.getByRole('heading', { level: 1, name: 'Eliezer Yudkowsky' })
  ).toBeVisible()

  await expect(page.getByRole('link', { name: 'Back to the map' })).toHaveCount(
    0
  )

  const sitemap = await request.get('/sitemap.xml')
  expect(await sitemap.text()).toContain('/users/esyudkowsky')
  expect(await sitemap.text()).not.toContain('/personas/')
})

test('primary CTAs share the expanding-arrow treatment and remain navigable', async ({
  page
}, testInfo) => {
  const hydrationErrors: string[] = []

  page.on('console', (message) => {
    if (message.type() === 'error' && /hydrat/i.test(message.text()))
      hydrationErrors.push(message.text())
  })

  await page.goto('/')

  const cta = page
    .getByRole('link', {
      name: 'Map your own worldview',
      exact: true
    })
    .last()

  await expect(cta).toHaveAttribute('data-slot', 'primary-cta')
  await expect(cta).toHaveAttribute('data-expanded', 'false')
  const initial = await cta.boundingBox()
  await cta.screenshot({ path: testInfo.outputPath('cta-rest.png') })
  await cta.hover()
  await expect(cta).toHaveAttribute('data-expanded', 'true')
  await expect(cta.locator(':scope > span').last()).toHaveCSS('opacity', '0')
  expect((await cta.boundingBox())!.width).toBeCloseTo(initial!.width, 1)
  await cta.screenshot({ path: testInfo.outputPath('cta-hover.png') })
  await page.mouse.move(0, 0)
  await cta.focus()
  await expect(cta).toHaveAttribute('data-expanded', 'true')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/\/assessments\/[a-f0-9-]+$/)
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/users/esyudkowsky')

  const userCtas = page.getByRole('link', {
    name: 'Map your own worldview',
    exact: true
  })

  // The shared anonymous header action is intentionally hidden on phones.
  await expect(userCtas).toHaveCount(1)

  for (const link of await userCtas.all())
    await expect(link).toHaveAttribute('data-slot', 'primary-cta')

  await userCtas
    .first()
    .screenshot({ path: testInfo.outputPath('cta-dark-mobile.png') })

  await userCtas.last().click()
  await expect(page).toHaveURL(/\/assessments\/[a-f0-9-]+$/)
  expect(hydrationErrors).toEqual([])
})

test('featured map lays out before reveal and fills mobile width with inset edge labels', async ({
  page
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  const chart = page.locator('.study-chart')
  await expect(chart).toHaveAttribute('data-layout-ready', 'true')
  await expect(chart).toHaveAttribute('data-portraits-ready', 'true')
  await expect(chart).toHaveCSS('margin-left', '0px')

  const checkBounds = async () => {
    const bounds = await chart.boundingBox()
    const doom = await chart.locator('.study-doom').boundingBox()
    const bloom = await chart.locator('.study-bloom').boundingBox()
    expect(doom!.x).toBeCloseTo(12)
    expect(bloom!.x + bloom!.width).toBeCloseTo(378)

    for (const selector of ['.study-portrait']) {
      for (const box of await chart.locator(selector).evaluateAll((nodes) =>
        nodes.map((node) => {
          const rect = node.getBoundingClientRect()
          return { left: rect.left, right: rect.right, width: rect.width }
        })
      )) {
        const allowance = selector === '.study-portrait' ? box.width / 2 : 0
        expect(box.left).toBeGreaterThanOrEqual(bounds!.x - allowance - 0.5)

        expect(box.right).toBeLessThanOrEqual(
          bounds!.x + bounds!.width + allowance + 0.5
        )
      }
    }
  }

  await checkBounds()

  // Compare the whole layout: a portrait seeded at a corner keeps its
  // position at every width.
  const layout = () =>
    chart
      .locator('.study-portrait')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('style')))

  const initial = await layout()
  await page.setViewportSize({ width: 1280, height: 900 })
  await expect.poll(layout).not.toEqual(initial)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(layout).toEqual(initial)
  await checkBounds()
})

test('featured portraits fly in once per page load and land on their layout positions', async ({
  page
}) => {
  await page.addInitScript(() => {
    const record = window as unknown as {
      reveals: string[]
      launchOverflow: number
    }

    record.reveals = []

    new MutationObserver(() => {
      const state =
        document.querySelector<HTMLElement>('.study-chart')?.dataset.reveal

      if (!state || state === record.reveals.at(-1)) return
      record.reveals.push(state)

      // Flights start beyond the chart and page edges.
      if (state === 'fly')
        record.launchOverflow =
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth
    }).observe(document, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-reveal']
    })
  })

  await page.goto('/')
  const chart = page.locator('.study-chart')
  await expect(chart).toHaveAttribute('data-reveal', 'landed')

  expect(
    await page.evaluate(
      () => (window as unknown as { reveals: string[] }).reveals
    )
  ).toEqual(['fly', 'landed'])

  expect(
    await page.evaluate(
      () => (window as unknown as { launchOverflow: number }).launchOverflow
    )
  ).toBe(0)

  await expect(chart.locator('[data-flying]')).toHaveCount(0)
  await expect(chart.locator('.study-dot').first()).toBeHidden()

  const drift = await chart.evaluate((node) => {
    const origin = node.getBoundingClientRect()

    return Array.from(
      node.querySelectorAll<HTMLElement>('.study-portrait'),
      (portrait) => {
        const [, x, y] = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(
          portrait.style.transform
        )!

        const rect = portrait.getBoundingClientRect()

        return Math.hypot(
          rect.left + rect.width / 2 - origin.left - Number(x),
          rect.top + rect.height / 2 - origin.top - Number(y)
        )
      }
    )
  })

  expect(Math.max(...drift)).toBeLessThan(0.5)
  // Later visits in the same page load skip straight to a fade.
  await page.getByRole('link', { name: 'Explore all simulated users' }).click()
  await expect(page).toHaveURL(/\/users$/)
  await page.goBack()

  await expect(page.locator('.study-chart')).toHaveAttribute(
    'data-reveal',
    'fade'
  )
})

test('hovering a featured portrait keeps its map position and tooltip anchor stable', async ({
  page
}) => {
  await page.goto('/')
  const portrait = page.locator('.study-portrait').last()
  await expect(portrait).toBeVisible()

  await portrait.evaluate(async (node) => {
    await Promise.all(
      node.getAnimations().map((animation) => animation.finished)
    )
  })

  const before = await portrait.boundingBox()

  await page.mouse.move(
    before!.x + before!.width / 2,
    before!.y + before!.height / 2
  )

  const drift = await portrait.evaluate(
    async (node, origin) => {
      let maximum = 0
      const start = performance.now()

      await new Promise<void>((resolve) => {
        const sample = () => {
          const rect = node.getBoundingClientRect()

          maximum = Math.max(
            maximum,
            Math.hypot(
              rect.x + rect.width / 2 - origin.x,
              rect.y + rect.height / 2 - origin.y
            )
          )

          if (performance.now() - start < 350) requestAnimationFrame(sample)
          else resolve()
        }

        requestAnimationFrame(sample)
      })

      return maximum
    },
    { x: before!.x + before!.width / 2, y: before!.y + before!.height / 2 }
  )

  expect(drift).toBeLessThan(0.5)
  await expect(portrait.locator('span')).toHaveCSS('opacity', '1')
})

test('all-users directory lists the most followed first, a page at a time, and keeps everyone on the map', async ({
  page
}) => {
  await page.goto('/')

  await expect(page.locator('.study-legend a')).toHaveCount(
    people.filter((person) => person.featured).length
  )

  const unfeatured = people.find((person) => !person.featured)!

  await expect(
    page.getByRole('link', {
      name: `View ${unfeatured.name} results`,
      exact: true
    })
  ).toHaveCount(0)

  await page.getByRole('link', { name: 'Explore all simulated users' }).click()
  await expect(page).toHaveURL(/\/users$/)
  const page1 = Math.min(48, people.length)
  await expect(page.locator('.study-legend a')).toHaveCount(page1)

  await expect(page.locator('.study-chart')).toHaveAttribute(
    'data-layout-ready',
    'true'
  )

  // Listed people get portraits; everyone else stays on the map as a dot.
  await expect(page.locator('.study-point')).toHaveCount(page1)

  const mapCount =
    (await page.locator('.study-point').count()) +
    (await page.locator('.study-marker').count())

  // Most followed first by default.
  await expect(page.locator('.directory-metric').first()).toContainText(
    'followers'
  )

  const followerValues = await page
    .locator('.directory-metric')
    .allTextContents()

  // Counts read like X: 7,975, then 12.3K, 2.2M.
  const scale: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9 }

  const counts = followerValues
    .filter((value) => value !== 'Not available')
    .map((value) => {
      const [, digits, unit] = value.match(/^([\d.,]+)([KMB]?) followers$/)!
      return Number(digits!.replaceAll(',', '')) * (scale[unit!] ?? 1)
    })

  expect(counts).toEqual([...counts].sort((a, b) => b - a))
  expect(followerValues[0]).toMatch(/^\d+(\.\d)?M followers$/)

  if (people.length > page1) {
    await page.getByRole('button', { name: /^Show \d+ more$/ }).click()

    await expect(page.locator('.study-legend a')).toHaveCount(
      Math.min(96, people.length)
    )

    await page.getByRole('button', { name: /^Show all/ }).click()
  }

  await expect(page.locator('.study-legend a')).toHaveCount(people.length)
  await page.getByLabel('Sort by', { exact: true }).selectOption('name')
  // Changing the order starts the list over.
  await expect(page.locator('.study-legend a')).toHaveCount(page1)

  // Names sort by full name; the grid shows short names.
  const byName = people.toSorted(
    (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
  )

  const names = page.locator('.study-legend .study-person-name')
  await expect(names.first()).toHaveText(byName[0]!.shortName)
  await page.getByLabel('Order', { exact: true }).selectOption('desc')
  await expect(names.first()).toHaveText(byName.at(-1)!.shortName)
  await page.getByLabel('Sort by', { exact: true }).selectOption('reasoning')
  await expect(page.locator('.directory-metric').first()).toContainText('/ 100')
  // A filter narrows the list and fades everyone else's dot.
  const doom = page.getByRole('radio', { name: /^Toward doom/ })

  const doomCount = Number(
    (await doom.locator('.directory-filter-count').textContent()) ?? 0
  )

  await doom.click()

  await expect(page.locator('.study-legend a')).toHaveCount(
    Math.min(48, doomCount)
  )

  await expect(page.locator('.study-marker[data-matches="true"]')).toHaveCount(
    Math.max(0, doomCount - 48)
  )

  await page.getByRole('radio', { name: /^Everyone/ }).click()
  const search = page.getByLabel('Find a simulated user')
  await search.fill('@SIMONW')
  await expect(page.locator('.study-legend a')).toHaveCount(1)
  await expect(page.locator('.study-legend a')).toContainText('Simon Willison')
  await expect(page.locator('.study-point')).toHaveCount(1)

  expect(
    (await page.locator('.study-point').count()) +
      (await page.locator('.study-marker').count())
  ).toBe(mapCount)

  await search.fill('no such simulated user')
  await expect(page.getByText(/No users match/)).toBeVisible()
  await search.fill('Simon Willison')
  await page.locator('.study-legend a').click()
  await expect(page).toHaveURL(/\/users\/simonw$/)
  await expect(page.locator('[data-slot=worldview-map]')).toHaveCount(1)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/users')

  expect(
    await page.evaluate(() => document.documentElement.scrollWidth)
  ).toBeLessThanOrEqual(390)
})

test('directory paging keeps keyboard focus in the list when its buttons go away', async ({
  page
}) => {
  // Show more must both stay (a later page remains) and go (the last page).
  expect(people.length).toBeGreaterThan(96)
  const links = page.locator('.study-legend a')
  const more = page.getByRole('button', { name: /^Show \d+ more$/ })
  const all = page.getByRole('button', { name: /^Show all/ })

  const focusVisible = (index: number) =>
    links.nth(index).evaluate((link) => link.matches(':focus-visible'))

  await page.goto('/users')
  await expect(links).toHaveCount(48)
  await links.nth(47).focus()
  await page.keyboard.press('Tab')
  await expect(more).toBeFocused()
  // While people remain, Show more stays put and keeps focus.
  let listed = 48

  while (people.length - listed > 48) {
    await page.keyboard.press('Enter')
    listed += 48
    await expect(links).toHaveCount(listed)
    await expect(more).toBeFocused()
  }

  // The last page removes both buttons; focus moves to its first person.
  await page.keyboard.press('Enter')
  await expect(links).toHaveCount(people.length)
  await expect(more).toHaveCount(0)
  await expect(links.nth(listed)).toBeFocused()
  expect(await focusVisible(listed)).toBe(true)

  await page.goto('/users')
  await expect(links).toHaveCount(48)
  await links.nth(47).focus()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(all).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(links).toHaveCount(people.length)
  await expect(links.nth(48)).toBeFocused()
  expect(await focusVisible(48)).toBe(true)
  // Tab continues through the newly listed people, not past the list.
  await page.keyboard.press('Tab')
  await expect(links.nth(49)).toBeFocused()

  // A mouse click keeps the place too, without a focus ring (and so
  // without the speculative prefetch that keyboard focus earns).
  await page.goto('/users')
  await expect(links).toHaveCount(48)
  await all.click()
  await expect(links).toHaveCount(people.length)
  await expect(links.nth(48)).toBeFocused()
  expect(await focusVisible(48)).toBe(false)
})
