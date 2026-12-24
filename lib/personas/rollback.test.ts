import { readFileSync } from 'node:fs'
import type { Pool } from 'pg'
import { expect, test, vi } from 'vitest'
import { fingerprint } from '../assessments/repository'
import type { JourneySuite } from '../journeys/schema'
import { historicalPayload } from './payload'
import { restoreSimulation } from './rollback'

const suite: JourneySuite = JSON.parse(
  readFileSync('lib/journeys/__fixtures__/sample-journeys.json', 'utf8')
)

function fixture() {
  const payload = historicalPayload(suite, suite.journeys[0]!)

  const target = {
    current_id: 'current',
    persona_key: payload.journey.personaId,
    version: '123',
    digest: fingerprint(payload),
    payload
  }

  const query = vi.fn<
    (sql: string) => Promise<{ rowCount: number } | { rows: (typeof target)[] }>
  >(async (sql) =>
    sql.startsWith('UPDATE') ? { rowCount: 1 } : { rows: [target] }
  )

  const pool = { query } as unknown as Pool

  return {
    query,
    target,
    run: (token?: string) => restoreSimulation(pool, 'slug', 'old', token)
  }
}

test('read-only plan followed by a single conditional profile write', async () => {
  const { run, query, target } = fixture()
  const plan = await run()
  expect(query).toHaveBeenCalledTimes(1)
  expect(plan).toMatchObject({ from: 'current', to: 'old' })
  await run(plan.token)

  expect(query).toHaveBeenLastCalledWith(
    expect.stringContaining('UPDATE personas'),
    ['slug', 'old', '123', target.digest, 'current']
  )
})

test('blocks stale plans and races during the write', async () => {
  const { run, query, target } = fixture()
  const plan = await run()
  target.version = '124'
  await expect(run(plan.token)).rejects.toThrow('Stale plan')
  expect(query).toHaveBeenCalledTimes(2)
  const next = await run()

  query
    .mockResolvedValueOnce({ rows: [target] })
    .mockResolvedValueOnce({ rowCount: 0 })

  await expect(run(next.token)).rejects.toThrow('Selection changed')
})

test('rejects missing targets, damaged snapshots, mismatched people and missing evidence', async () => {
  const { run, query, target } = fixture()
  query.mockResolvedValueOnce({ rows: [] })
  await expect(run()).rejects.toThrow('invalid target')
  target.persona_key = 'different'
  await expect(run()).rejects.toThrow('mismatched persona')
  target.persona_key = target.payload.journey.personaId
  delete target.payload.journey.personaSnapshot
  await expect(run()).rejects.toThrow('digest mismatch')
  target.digest = fingerprint(target.payload)
  await expect(run()).rejects.toThrow()
})
