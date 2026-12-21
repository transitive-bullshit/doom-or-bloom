import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { test, expect } from '@playwright/test'
import { createAssessment } from '../../lib/assessment/state'
import { emptyComponent } from '../../lib/assessment/projections'

// Runtime responses live in a route-owner namespace, separate from build seeds.
// Discover that namespace without coupling this check to Next's route hash.
async function cachedResponse(kind: 'APP_PAGE' | 'APP_ROUTE', path: string) {
  const directory = `.next/server/route-cache/${kind}`

  const file = (await readdir(directory, { recursive: true })).find((entry) =>
    entry.endsWith(`/$${path}`)
  )

  if (!file) throw new Error(`No cached response for ${path}`)
  return readFile(`${directory}/${file}`, 'utf8')
}

test('publication warms HTML/RSC and social image; revocation expires them immediately', async ({
  request,
  playwright,
  baseURL
}) => {
  const headers = { origin: baseURL! }

  const signedIn = await request.post('/api/auth/sign-in/anonymous', {
    headers,
    data: {}
  })

  expect(signedIn.ok()).toBe(true)
  const session = await (await request.get('/api/auth/get-session')).json()
  const state = createAssessment(randomUUID(), 'fixture-v1')
  const marker = `Public cache fixture ${randomUUID()}`
  state.status = 'results'

  state.answers = [
    {
      id: 'cache-answer',
      promptInstanceId: state.prompts[0]!.id,
      promptText: state.prompts[0]!.text,
      text: marker,
      substantive: true,
      hasHorizon: false,
      hasConviction: false
    }
  ]

  state.result = {
    evidenceRevision: state.evidenceRevision,
    versions: state.versions,
    horizontal: emptyComponent('outlook', 'Doom–Bloom'),
    vertical: emptyComponent('epistemic', 'Demonstrated reasoning'),
    components: [],
    findings: [],
    resources: [],
    fingerprint: [],
    sources: [],
    provisional: true,
    capped: false,
    insufficient: true,
    reason: 'Synthetic cache acceptance fixture; no inference.'
  }

  const { id } = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--conditions=react-server',
        '--import',
        'tsx',
        'tests/browser/seed-assessment.ts'
      ],
      {
        input: JSON.stringify({ ownerId: session.user.id, assessment: state }),
        encoding: 'utf8'
      }
    )
  ) as { id: string }

  const visitor = await playwright.request.newContext({
    baseURL,
    ignoreHTTPSErrors: true
  })

  const path = `/public/assessments/${id}`
  // The Spanish variant renders on its first request and is revoked with English.
  const spanish = `/es${path}`
  const image = `${path}/social-image.png`
  // The Spanish page advertises its own card, rendered on first request.
  const spanishImage = `/es${image}`
  const mutation = `/api/assessments/${id}`

  const visibility = async (value: 'public' | 'private') => {
    const response = await request.patch(mutation, {
      headers,
      data: { expectedRevision: 0, visibility: value }
    })

    expect(response.status()).toBe(200)
  }

  const unavailable = async () => {
    for (const page of [path, spanish])
      for (const extraHeaders of [{}, { RSC: '1' }] as Record<
        string,
        string
      >[]) {
        const response = await visitor.get(page, { headers: extraHeaders })
        expect(response.status()).toBe(404)
        expect(await response.text()).not.toContain(marker)
      }

    expect((await visitor.get(`${path}/data`)).status()).toBe(404)
    expect((await visitor.get(image)).status()).toBe(404)
    expect((await visitor.get(spanishImage)).status()).toBe(404)
  }

  try {
    await unavailable() // Also exercise invalidation of cached private 404s.

    expect(
      (
        await visitor.patch(mutation, {
          headers,
          data: { expectedRevision: 0, visibility: 'public' }
        })
      ).status()
    ).toBe(401)

    await visibility('public')

    // Observe generation on disk instead of warming the page with a test GET.
    await expect
      .poll(
        async () => {
          try {
            return (
              // Rendered by app/[locale]; the public URL rewrites to /en.
              (await cachedResponse('APP_PAGE', `/en${path}.html`)).includes(
                marker
              )
            )
          } catch {
            return false
          }
        },
        { timeout: 20_000 }
      )
      .toBe(true)

    await expect
      .poll(
        async () => {
          try {
            const meta = await cachedResponse('APP_ROUTE', `${image}.meta`)

            return (JSON.parse(meta) as { headers: Record<string, string> })
              .headers['content-type']
          } catch {
            return null
          }
        },
        { timeout: 20_000 }
      )
      .toBe('image/png')

    // Crawler cache-busting query strings share the one generated image.
    for (const url of [image, `${image}?v=test`]) {
      const response = await visitor.get(url)
      expect(response.status()).toBe(200)
      expect(response.headers()['x-nextjs-cache']).toBe('HIT')
      expect(response.headers()['content-type']).toBe('image/png')
      expect(response.headers()['cache-control']).toContain('s-maxage=172800')
    }

    for (const extraHeaders of [{}, { RSC: '1' }] as Record<string, string>[]) {
      const response = await visitor.get(path, { headers: extraHeaders })
      expect(response.status()).toBe(200)
      expect(response.headers()['x-nextjs-cache']).toBe('HIT')
      expect(response.headers()['cache-control']).toContain('s-maxage=172800')
      expect(await response.text()).toContain(marker)
    }

    // Rendered on the first request, then served from the full-route cache.
    for (const cached of [false, true]) {
      const response = await visitor.get(spanish)
      expect(response.status()).toBe(200)
      if (cached) expect(response.headers()['x-nextjs-cache']).toBe('HIT')
      expect(response.headers()['set-cookie']).toBeUndefined()
      const html = await response.text()
      expect(html).toContain(marker)
      expect(html).toContain('<html lang="es"')
      expect(html).toContain('<meta name="robots" content="noindex, follow"/>')
      expect(html).toContain(`${spanishImage}?v=`)
    }

    for (const cached of [false, true]) {
      const response = await visitor.get(spanishImage)
      expect(response.status()).toBe(200)
      if (cached) expect(response.headers()['x-nextjs-cache']).toBe('HIT')
      expect(response.headers()['content-type']).toBe('image/png')
      expect(response.headers()['set-cookie']).toBeUndefined()
    }

    const data = await visitor.get(`${path}/data`)
    expect(data.headers()['cache-control']).toContain('no-store')

    expect(
      (
        await visitor.patch(mutation, {
          headers,
          data: { expectedRevision: 0, visibility: 'private' }
        })
      ).status()
    ).toBe(401)

    expect((await visitor.get(path)).status()).toBe(200)
    expect((await visitor.get(spanish)).status()).toBe(200)
    await visibility('private')
    await unavailable()
    await visibility('public')
    const republished = await visitor.get(path)
    expect(republished.status()).toBe(200)
    expect(await republished.text()).toContain(marker)
    expect((await visitor.get(image)).status()).toBe(200)
    expect((await request.delete(mutation, { headers })).status()).toBe(204)
    await unavailable()
    expect((await visitor.get('/sitemap.xml')).status()).toBe(200)
    expect(await (await visitor.get('/sitemap.xml')).text()).not.toContain(id)
  } finally {
    await request.delete(mutation, { headers })
    await visitor.dispose()
  }
})
