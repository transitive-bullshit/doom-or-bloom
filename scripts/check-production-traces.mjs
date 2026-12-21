import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'

const output = process.env.NEXT_TEST_DIST_DIR || '.next'

const manifest = JSON.parse(
  await readFile(path.join(output, 'prerender-manifest.json'), 'utf8')
)

const { config } = JSON.parse(
  await readFile(path.join(output, 'required-server-files.json'), 'utf8')
)

// Next 16.4 deployment adapters emit prerenders in route-owner namespaces.
// Select the build's layout explicitly so stale runtime cache files cannot
// satisfy the checks for a regular local build.
const scopedArtifacts =
  Boolean(config.adapterPath) && config.output !== 'export'

const responseFiles = scopedArtifacts
  ? await readdir(path.join(output, 'server/route-cache'), { recursive: true })
  : []

async function readResponse(route, kind, extension, encoding) {
  if (!scopedArtifacts)
    return readFile(
      path.join(output, 'server/app', `${route.slice(1)}.${extension}`),
      encoding
    )

  const matches = responseFiles.filter(
    (file) =>
      file.startsWith(`${kind}/`) && file.endsWith(`/$${route}.${extension}`)
  )

  assert.equal(
    matches.length,
    1,
    `${route}: must have exactly one ${kind} prerendered ${extension} artifact`
  )

  return readFile(path.join(output, 'server/route-cache', matches[0]), encoding)
}

// Pages live in app/[locale]; unprefixed English URLs are rewrites to /en.
const directory = await readResponse('/en/users', 'APP_PAGE', 'html', 'utf8')

const profilePaths = new Set(
  Array.from(
    directory.matchAll(/href="\/(users\/[^"?#]+)"/g),
    (match) => `/en/${match[1]}`
  )
)

// Social images stay outside app/[locale], at the public URL.
const publicImagePaths = Object.keys(manifest.routes).filter(
  (route) =>
    route.startsWith('/public/assessments/') &&
    route.endsWith('/social-image.png')
)

const publicAssessmentPaths = Object.keys(manifest.routes).filter((route) =>
  /^\/en\/public\/assessments\/[^/]+$/.test(route)
)

const publicRoutes = [...publicAssessmentPaths, ...publicImagePaths]

// Only English is pregenerated; other locales render on first request.
assert(
  !Object.keys(manifest.routes).some((route) =>
    /^\/(?!en\/)[^/]+\/(users|public\/assessments)\/[^/]+$/.test(route)
  ),
  'Only English simulated-user and public assessment pages are pregenerated'
)

for (const route of [
  '/[locale]/public/assessments/[id]',
  '/public/assessments/[id]/social-image.png'
])
  assert.equal(
    manifest.dynamicRoutes[route].fallback,
    null,
    `${route}: newly published assessments must support on-demand generation`
  )

assert.deepEqual(
  publicImagePaths.toSorted(),
  publicAssessmentPaths
    .map((route) => `${route.slice('/en'.length)}/social-image.png`)
    .toSorted(),
  'Every pregenerated public assessment must pregenerate its social image'
)

assert(
  profilePaths.size > 0,
  'Build must contain the selected simulated-user catalog'
)

assert.equal(
  manifest.dynamicRoutes['/[locale]/users/[username]'].fallback,
  null,
  'Profiles outside English must render on their first request'
)

const localeCodes = ['en', 'es', 'pt', 'hi', 'zh', 'th', 'ja', 'de', 'fr', 'id']

// The catalog changes only with a deployment, so its pages never regenerate.
for (const route of [
  ...localeCodes.flatMap((code) => [
    `/${code}`,
    `/${code}/users`,
    `/${code}/p-doom`,
    `/${code}/about`
  ]),
  '/sitemap.xml',
  '/llms.txt',
  '/p-doom/data.csv',
  ...profilePaths
]) {
  assert.equal(
    manifest.routes[route]?.initialRevalidateSeconds,
    false,
    `${route}: must be pregenerated and cached until the next deployment`
  )
}

for (const route of publicRoutes) {
  assert.equal(
    manifest.routes[route]?.initialRevalidateSeconds,
    172800,
    `${route}: must be pregenerated with a 48-hour revalidation interval`
  )
}

for (const route of profilePaths) {
  const html = await readResponse(route, 'APP_PAGE', 'html', 'utf8')

  assert(
    html.includes('Simulated Assessment') &&
      html.includes('data-slot="worldview-map"') &&
      html.includes('id="answer-1"'),
    `${route}: results and answers must be rendered into the initial HTML`
  )
}

for (const route of publicImagePaths) {
  const meta = JSON.parse(
    await readResponse(route, 'APP_ROUTE', 'meta', 'utf8')
  )

  const png = await readResponse(route, 'APP_ROUTE', 'body')

  assert(
    meta.headers['content-type'] === 'image/png' &&
      png.toString('latin1', 1, 4) === 'PNG' &&
      png.readUInt32BE(16) === 1200 &&
      png.readUInt32BE(20) === 630,
    `${route}: must be pregenerated as a 1200 × 630 PNG`
  )
}

// Blog posts change only with a deployment: the index and every post render
// at build in every locale, and the feed and post cards render once.
const posts = (await readdir('content/blog')).filter((file) =>
  file.endsWith('.mdx')
)

assert(posts.length > 0, 'Build must contain the blog posts')

// A translated post (content/l10n/<code>/blog/<slug>.mdx) has a card in each
// language too.
const translatedPosts = posts.filter((file) =>
  existsSync(path.join('content/l10n/es/blog', file))
)

for (const route of [
  ...localeCodes.flatMap((code) => [
    `/${code}/blog`,
    ...posts.map((file) => `/${code}/blog/${file.slice(0, -'.mdx'.length)}`),
    ...(code === 'en'
      ? []
      : translatedPosts.map(
          (file) =>
            `/${code}/blog/${file.slice(0, -'.mdx'.length)}/opengraph-image`
        ))
  ]),
  '/blog/rss.xml',
  ...posts.map(
    (file) => `/blog/${file.slice(0, -'.mdx'.length)}/opengraph-image`
  )
])
  assert(manifest.routes[route], `${route}: must be pregenerated`)

assert.equal(
  manifest.dynamicRoutes['/[locale]/blog/[slug]'].fallback,
  false,
  'Unknown blog slugs must 404 without rendering'
)

console.log(
  `Verified ${profilePaths.size} pregenerated simulated profiles with server-rendered results and answers, and ${publicAssessmentPaths.length} cached public assessments with PNG social images`
)

const required = path.resolve('eval/development/live-persona-journeys.json')

for (const route of [
  '[locale]/(site)/assessments/[id]/page',
  '[locale]/(site)/about/page',
  '[locale]/(site)/users/[username]/page',
  '(internal)/prototypes/landing/personas/[id]/page',
  'users/[username]/opengraph-image/route'
]) {
  const trace = path.join(output, 'server/app', `${route}.js.nft.json`)
  const { files } = JSON.parse(await readFile(trace, 'utf8'))

  assert(
    !files.some(
      (file) =>
        path.resolve(path.dirname(trace), file) === required ||
        path
          .resolve(path.dirname(trace), file)
          .startsWith(path.resolve('work/journeys') + path.sep)
    ),
    `${route}: runtime bundle must read personas from the catalog snapshot or PostgreSQL, not canonical fixture JSON`
  )
}

// Public pages, cards and participant comparisons read the catalog from the
// build's snapshot, never from Postgres at request time.
const snapshot = JSON.parse(
  gunzipSync(await readFile('catalog-snapshot/catalog.json.gz')).toString()
)

assert.deepEqual(
  snapshot.slugs.map((slug) => `/en/users/${slug}`).toSorted(),
  [...profilePaths].toSorted(),
  'The catalog snapshot must hold every pregenerated profile'
)

const snapshotFiles = [
  'catalog-snapshot/catalog.json.gz',
  `catalog-snapshot/profiles/${snapshot.slugs[0]}.json.gz`
].map((file) => path.resolve(file))

for (const route of [
  '[locale]/(site)/users/[username]/page',
  '[locale]/(site)/assessments/[id]/page',
  '[locale]/(site)/public/assessments/[id]/page',
  '[locale]/(site)/s/[id]/page',
  'users/[username]/opengraph-image/route',
  'api/personas/[slug]/comparison/route',
  'api/assessments/[id]/results-image/route',
  'public/assessments/[id]/social-image.png/route'
]) {
  const trace = path.join(output, 'server/app', `${route}.js.nft.json`)
  const { files } = JSON.parse(await readFile(trace, 'utf8'))

  const bundled = new Set(
    files.map((file) => path.resolve(path.dirname(trace), file))
  )

  for (const file of snapshotFiles)
    assert(
      bundled.has(file),
      `${route}: catalog snapshot ${path.relative('.', file)} is missing from the bundle`
    )
}

for (const portraitRoute of [
  'users/[username]/opengraph-image',
  'api/share-card',
  'api/assessments/[id]/results-image',
  'public/assessments/[id]/social-image.png',
  '[locale]/(site)/s/[id]/social-image.png'
]) {
  const portraitTrace = path.join(
    output,
    `server/app/${portraitRoute}/route.js.nft.json`
  )

  const { files: portraitFiles } = JSON.parse(
    await readFile(portraitTrace, 'utf8')
  )

  const bundled = new Set(
    portraitFiles.map((file) => path.resolve(path.dirname(portraitTrace), file))
  )

  for (const file of await readdir('public/personas')) {
    if (!/\.(jpg|png|webp)$/.test(file)) continue

    assert(
      bundled.has(path.resolve('public/personas', file)),
      `Social image bundle is missing portrait ${file}`
    )
  }
}

// Pages that show authored text bundle every release and its translations.
for (const page of [
  '[locale]/(site)/assessments/[id]/page',
  '[locale]/(site)/public/assessments/[id]/page',
  '[locale]/(site)/users/[username]/page'
]) {
  const trace = path.join(output, 'server/app', `${page}.js.nft.json`)
  const { files } = JSON.parse(await readFile(trace, 'utf8'))

  const bundled = new Set(
    files.map((file) => path.resolve(path.dirname(trace), file))
  )

  for (const file of [
    'content/releases/0.4.0-draft/prompts.json',
    'content/rubrics/0.1.0-draft/rubric.json',
    'content/l10n/ja/releases/0.4.0-draft.json',
    'content/l10n/th/rubrics/0.1.0-draft.json'
  ])
    assert(
      bundled.has(path.resolve(file)),
      `${page}: authored content ${file} is missing from the bundle`
    )
}

// The sitemap and llms.txt regenerate at runtime and list blog posts from
// their frontmatter, so they bundle the post files.
for (const route of ['sitemap.xml', 'llms.txt']) {
  const trace = path.join(output, `server/app/${route}/route.js.nft.json`)
  const { files } = JSON.parse(await readFile(trace, 'utf8'))

  const bundled = new Set(
    files.map((file) => path.resolve(path.dirname(trace), file))
  )

  for (const file of posts)
    assert(
      bundled.has(path.resolve('content/blog', file)),
      `${route}: blog post ${file} is missing from the bundle`
    )

  // The sitemap lists translated posts in every locale.
  if (route === 'sitemap.xml')
    for (const file of translatedPosts)
      assert(
        bundled.has(path.resolve('content/l10n/ja/blog', file)),
        `${route}: translation ja/${file} is missing from the bundle`
      )
}

// Takumi never reads system fonts: card routes bundle the Noto subsets.
const cardFonts = (await readdir('lib/sharing/fonts')).filter((file) =>
  file.endsWith('.woff2')
)

for (const fontRoute of [
  'users/[username]/opengraph-image',
  'api/share-card',
  'api/assessments/[id]/results-image',
  'api/map-png',
  'public/assessments/[id]/social-image.png',
  '[locale]/(site)/public/assessments/[id]/social-image.png',
  '[locale]/(site)/s/[id]/social-image.png'
]) {
  const trace = path.join(output, `server/app/${fontRoute}/route.js.nft.json`)
  const { files } = JSON.parse(await readFile(trace, 'utf8'))

  const bundled = new Set(
    files.map((file) => path.resolve(path.dirname(trace), file))
  )

  for (const file of cardFonts)
    assert(
      bundled.has(path.resolve('lib/sharing/fonts', file)),
      `${fontRoute}: card font ${file} is missing from the bundle`
    )
}

console.log(
  'Production persona bundles read the catalog snapshot and include required social portraits and card fonts'
)

const routes = JSON.parse(
  await readFile(path.join(output, 'routes-manifest.json'), 'utf8')
)

assert(
  routes.rewrites.beforeFiles.some(
    (entry) =>
      entry.source === '/admin/:path*' &&
      entry.destination === '/internal-unavailable'
  ),
  'Every production artifact must block admin routes before filesystem routing'
)

console.log('Production routing blocks all local admin paths')

// Locale routing is next.config rewrites/redirects: no proxy function runs
// before cached pages, and no response sets the locale cookie.
const middleware = JSON.parse(
  await readFile(path.join(output, 'server/middleware-manifest.json'), 'utf8')
)

assert.deepEqual(
  Object.keys(middleware.middleware),
  [],
  'Locale routing must not add a proxy function'
)

// The root rewrites before Vercel maps RSC requests to prerendered files;
// see localeRewrites in i18n/next-routes.ts.
assert(
  routes.rewrites.beforeFiles.some(
    (entry) => entry.source === '/' && entry.destination === '/en'
  ),
  'The home page must be served from the English tree before files'
)

assert(
  routes.rewrites.afterFiles.some((entry) => entry.destination === '/en/:path'),
  'Unprefixed URLs must be served from the English tree'
)

console.log('Locale routing uses static rewrites without a proxy function')
