import { expect, test } from 'vitest'
import {
  compareUsers,
  directoryPdoom,
  directoryValue,
  directorySorts,
  followerCount,
  followersCapturedLabel,
  matchesFilter,
  outlookSide
} from '@/components/landing/directory-sort'
import type { Example, MapExample } from '@/components/landing/shared'
import { resultSchema } from '@/lib/assessment/schema'
import recorded from '@/lib/journeys/__fixtures__/sample-journeys.json'

test('explicit approximate P(doom) is displayed and sorted even without numeric bounds', () => {
  const result = resultSchema.parse(recorded.journeys[0]!.result)
  result.experiment!.pdoom = { source: 'stated', token: 'roughly 70%' }
  const original = structuredClone(result)

  const zvi = {
    id: 'thezvi',
    name: 'Zvi',
    pdoom: directoryPdoom(result),
    pdoomLabel: result.experiment!.pdoom.token
  } as Example

  const inferred = { id: 'other', name: 'Other', pdoom: 0.5 } as Example
  expect(zvi.pdoom).toBe(0.7)
  expect(directoryValue(zvi, 'pdoom')).toBe('roughly 70%')
  expect(compareUsers(zvi, inferred, 'pdoom', 'desc')).toBeLessThan(0)
  expect(compareUsers(zvi, inferred, 'pdoom', 'asc')).toBeGreaterThan(0)
  expect(result).toEqual(original)

  result.experiment!.pdoom = { source: 'stated', token: 'about 0 percent' }
  expect(directoryPdoom(result)).toBe(0)

  result.experiment!.pdoom = {
    source: 'public-statement',
    token: '10–20%',
    bounds: [0.1, 0.2]
  }

  expect(directoryPdoom(result)).toBeCloseTo(0.15)
  result.experiment!.pdoom = { source: 'inferred', estimate: 0.4 }
  expect(directoryPdoom(result)).toBe(0.4)
})

test('explicit qualifiers remain visible without inventing an exact sortable estimate', () => {
  const result = resultSchema.parse(recorded.journeys[0]!.result)

  for (const token of ['less than 10%', '70% ± 10%', '101%', 'unknown']) {
    result.experiment!.pdoom = { source: 'stated', token }

    const person = {
      pdoom: directoryPdoom(result),
      pdoomLabel: token
    } as Example

    expect(person.pdoom).toBeNull()
    expect(directoryValue(person, 'pdoom')).toBe(token)
  }

  result.experiment!.pdoom = null
  expect(directoryPdoom(result)).toBeNull()

  expect(directoryValue({ pdoom: null } as Example, 'pdoom')).toBe(
    'Not available'
  )
})

test('numeric sorts preserve zero, put missing values last in both directions, and break ties by name', () => {
  for (const key of directorySorts.filter(
    (key): key is Exclude<(typeof directorySorts)[number], 'name'> =>
      key !== 'name'
  )) {
    const base: Example = {
      id: '',
      name: '',
      slug: '',
      shortName: '',
      initials: '',
      stance: '',
      description: '',
      tone: '',
      outlook: null,
      transformation: null,
      avatar: ''
    }

    const users = [
      { ...base, id: 'missing', name: 'Absent', [key]: null },
      { ...base, id: 'zero', name: 'Zero', [key]: 0 },
      { ...base, id: 'b', name: 'Beta', [key]: 1 },
      { ...base, id: 'a', name: 'Alpha', [key]: 1 }
    ]

    expect(
      [...users].sort((a, b) => compareUsers(a, b, key, 'asc')).map((p) => p.id)
    ).toEqual(['zero', 'a', 'b', 'missing'])

    expect(
      [...users]
        .sort((a, b) => compareUsers(a, b, key, 'desc'))
        .map((p) => p.id)
    ).toEqual(['a', 'b', 'zero', 'missing'])
  }
})

test('the follower note spans the capture dates of the counts it shows', () => {
  const person = (
    id: string,
    followers: number | null,
    followersCapturedAt?: string
  ) => ({ id, followers, followersCapturedAt }) as MapExample

  expect(
    followersCapturedLabel([
      person('a', 10, '2026-09-25T10:53:48.171Z'),
      person('b', 20, '2026-09-25T10:53:48.171Z')
    ])
  ).toBe('2026-09-25')

  expect(
    followersCapturedLabel([
      person('a', 10, '2026-10-05'),
      person('b', 20, '2026-09-25T10:53:48.171Z'),
      person('c', null, '2026-10-09')
    ])
  ).toBe('2026-09-25–2026-10-05')

  expect(followersCapturedLabel([person('a', null)])).toBe('')
})

test('directory filters split the map by nearest outlook level and stated P(doom)', () => {
  expect([0, 0.37, 0.375, 0.6, 0.625, 1].map(outlookSide)).toEqual([
    'doom',
    'doom',
    'mixed',
    'mixed',
    'bloom',
    'bloom'
  ])

  expect(outlookSide(null)).toBeNull()

  const person = (outlook: number | null, pdoomStated?: boolean) =>
    ({ id: 'a', outlook, pdoomStated }) as MapExample

  expect(matchesFilter(person(0.2), 'all')).toBe(true)
  expect(matchesFilter(person(0.2), 'doom')).toBe(true)
  expect(matchesFilter(person(0.2), 'bloom')).toBe(false)
  expect(matchesFilter(person(null), 'mixed')).toBe(false)
  expect(matchesFilter(person(0.9, true), 'stated')).toBe(true)
  expect(matchesFilter(person(0.9), 'stated')).toBe(false)
})

test('follower counts read like X: exact below 10,000, then compact', () => {
  expect(
    [7975, 10_000, 12_345, 344_446, 2_195_259, 241_680_205].map((count) =>
      followerCount(count)
    )
  ).toEqual(['7,975', '10K', '12.3K', '344.4K', '2.2M', '241.7M'])

  // Each locale keeps its own abbreviation and spacing.
  expect(followerCount(2_195_259, 'de')).toMatch(/^2,2\sMio\.$/u)
})
