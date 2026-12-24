import { expect, test } from 'vitest'
import { refreshCatalog, sourceKey } from './refresh'
import { personas } from './catalog'

const person = { ...personas[0]!, lastRefreshedAt: null }

const source = {
  title: 'Article',
  url: 'https://example.org/new',
  speaker: person.name,
  publishedAt: '2026-11-01',
  summary: 'A new statement'
}

const row = {
  slug: person.slug,
  through: '2026-12-01T00:00:00Z',
  reviewed: ['https://example.org/skip'],
  additions: [source]
}

test('records a successful review without changing old snapshots', () => {
  const next = { ...row, through: '2026-12-08T00:00:00Z', additions: [] }
  const { profiles, seen } = refreshCatalog([person], [row, next])
  expect(profiles[0]?.lastRefreshedAt).toBe(next.through)
  expect(profiles[0]?.sources).toEqual([source, ...person.sources])
  expect(person.lastRefreshedAt).toBeNull()
  expect(seen.get(row.slug!)?.has(sourceKey(row.reviewed[0]!))).toBe(true)
})

test('blocks replay, duplicates, future sources and unknown identities', () => {
  for (const duplicate of [
    source.url + '/?utm_source=x#abc',
    person.sources[0]!.url
  ]) {
    expect(() =>
      refreshCatalog(
        [person],
        [{ ...row, additions: [source, { ...source, url: duplicate }] }]
      )
    ).toThrow(/Duplicate/)
  }

  expect(() => refreshCatalog([person], [row, row])).toThrow(/Non-increasing/)

  expect(() =>
    refreshCatalog([person], [{ ...row, through: '2026-01-01T00:00:00Z' }])
  ).toThrow(/Publication/)

  expect(() => refreshCatalog([person], [{ ...row, slug: 'missing' }])).toThrow(
    /Unknown/
  )

  expect(sourceKey('https://x.com/a/status/12?s=1')).toBe(
    sourceKey('https://twitter.com/b/status/12/photo/1')
  )
})

test('links on mirrors and shortened video links share the original identity', () => {
  expect(sourceKey('https://nitter.gq/person/status/345')).toBe(
    sourceKey('https://x.com/person/status/345')
  )

  expect(sourceKey('https://youtu.be/abc?t=2')).toBe(
    sourceKey('https://www.youtube.com/watch?v=abc')
  )

  expect(
    sourceKey('https://example.org/a?utm_source=a&utm_campaign=b&keep=c')
  ).toBe(sourceKey('https://www.example.org/a/?keep=c#frag'))
})

test('no published brief repeats a canonical source', () => {
  for (const p of personas) {
    expect(new Set(p.sources.map((s) => sourceKey(s.url))).size).toBe(
      p.sources.length
    )
  }
})
