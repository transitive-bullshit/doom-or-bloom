import { z } from 'zod'
import { tweetIdFromUrl } from '../sharing/tweet-url'
import type { Persona } from './catalog'

export function sourceKey(value: string) {
  const tweet = tweetIdFromUrl(value)
  if (tweet) return 'post:' + tweet
  const url = new URL(value)

  if (
    /^(?:www\.)?(?:nitter|xitter|teapawt?|twitter-thread)\./i.test(url.hostname)
  ) {
    const id = /\/(?:status|t)\/(\d+)/.exec(url.pathname)?.[1]
    if (id) return 'post:' + id
  }

  const video =
    url.hostname === 'youtu.be'
      ? url.pathname.slice(1)
      : /^(?:www\.|m\.)?youtube\.com$/.test(url.hostname)
        ? url.searchParams.get('v')
        : null

  if (video) return 'video:' + video
  url.hash = ''
  url.hostname = url.hostname.replace(/^www\./, '')

  for (const key of Array.from(url.searchParams.keys()))
    if (/^(utm_.+|fbclid|gclid|si|ref_src)$/i.test(key))
      url.searchParams.delete(key)

  url.searchParams.sort()
  return url.host + url.pathname.replace(/\/+$/, '') + url.search
}

const addition = z.strictObject({
  url: z.url({ protocol: /^https?$/ }),
  title: z.string().trim().min(1),
  speaker: z.string().trim().min(1),
  publishedAt: z.iso.date(),
  summary: z.string().trim().min(1),
  quote: z.string().trim().min(1).optional(),
  transcriptUrl: z.url().optional()
})

const reviews = z.array(
  z.strictObject({
    slug: z.string(),
    through: z.iso.datetime(),
    reviewed: z.array(z.url()),
    additions: z.array(addition)
  })
)

// The authoring log stays outside the participant prompt and snapshot.
// Only the current cutoff and approved sources travel with the brief.
export function refreshCatalog(profiles: Persona[], data: unknown) {
  const index = new Map(
    profiles.filter((p) => p.sources.length).map((p) => [p.slug, p])
  )

  const seen = new Map<string, Set<string>>()

  for (const row of reviews.parse(data)) {
    const p = index.get(row.slug)
    if (!p) throw new Error('Unknown public profile: ' + row.slug)

    if (
      p.lastRefreshedAt &&
      Date.parse(row.through) <= Date.parse(p.lastRefreshedAt)
    )
      throw new Error('Non-increasing refresh: ' + row.slug)

    const keys =
      seen.get(row.slug) ??
      new Set(
        p.sources
          .flatMap((s) =>
            s.transcriptUrl ? [s.url, s.transcriptUrl] : [s.url]
          )
          .map(sourceKey)
      )

    const quotes = new Set(
      p.sources.map((s) => s.quote?.trim().toLowerCase()).filter(Boolean)
    )

    for (const source of row.additions) {
      if (source.publishedAt > row.through.slice(0, 10))
        throw new Error('Publication after review: ' + row.slug)

      const quote = source.quote?.trim().toLowerCase()

      if (quote && quotes.has(quote))
        throw new Error('Duplicate quotation: ' + row.slug)

      if (quote) quotes.add(quote)

      for (const url of new Set(
        [source.url, source.transcriptUrl]
          .filter((v): v is string => !!v)
          .map(sourceKey)
      )) {
        if (keys.has(url))
          throw new Error('Duplicate source: ' + row.slug + ' ' + url)

        keys.add(url)
      }
    }

    for (const url of row.reviewed) keys.add(sourceKey(url))
    seen.set(row.slug, keys)

    index.set(row.slug, {
      ...p,
      lastRefreshedAt: row.through,
      sources: [...row.additions, ...p.sources]
    })
  }

  return { profiles: profiles.map((p) => index.get(p.slug) ?? p), seen }
}
