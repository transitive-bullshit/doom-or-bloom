import { z } from 'zod'
import { personas, reviewedSources } from '../lib/journeys/catalog'
import { people } from '../components/landing/people'
import baseline from '../docs/research/refresh/2026-12-24.json'
import { sourceKey } from '../lib/journeys/refresh'
import { readFileSync } from 'node:fs'

const [input] = process.argv.slice(2)

const candidates: Record<string, string[]> = input
  ? z
      .record(z.string(), z.array(z.url()))
      .parse(JSON.parse(readFileSync(input, 'utf8')))
  : {}

const plan = people.map((person) => {
  const p = personas.find((p) => p.id === person.id)!
  const prior = baseline.find((row) => row.slug === person.slug)
  const since = p.lastRefreshedAt ?? prior?.generated
  const keys = new Set(reviewedSources.get(person.slug) ?? [])

  for (const s of p.sources) {
    keys.add(sourceKey(s.url))
    if (s.transcriptUrl) keys.add(sourceKey(s.transcriptUrl))
  }

  const urls = (candidates[person.slug] ?? []).filter((url) => {
    const key = sourceKey(url)
    if (keys.has(key)) return false
    keys.add(key)
    return true
  })

  return {
    id: p.id,
    slug: person.slug,
    name: person.name,
    xUsername: p.xUsername,
    lastRefreshedAt: p.lastRefreshedAt,
    searchFrom: since
      ? new Date(Date.parse(since) - 86400000).toISOString().slice(0, 10)
      : null,
    urls
  }
})

console.log(JSON.stringify(plan, null, 2))
