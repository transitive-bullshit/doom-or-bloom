// Offline export of selected public simulations only. No participant data.
import { writeFileSync } from 'node:fs'
import { fingerprint } from '../lib/assessments/repository'
import { resultPoint } from '../lib/assessment/self-placement'
import { simulationPayload } from '../lib/personas/payload'
import { targetPool } from './persona-target'

const [env, output] = process.argv.slice(2)

if (!env || !output)
  throw new Error('Expected an env file and a new export path')

const pool = targetPool(env, false)
const client = await pool.connect()

try {
  await client.query('begin isolation level repeatable read read only')

  const { rows } = await client.query<{
    slug: string
    featured: boolean
    run: string
    snapshot: string
    digest: string
    id: string
  }>(`
 SELECT p.slug, p.featured, a.id as run, a.final_snapshot_id as snapshot, s.digest,p.metadata->>'id' as id
 FROM personas p
 JOIN assessments a ON a.id=p.selected_assessment_id AND a.persona_id=p.id
 JOIN assessment_snapshots s ON s.id=a.final_snapshot_id AND s.assessment_id=a.id
 WHERE a.visibility='public' AND a.origin='simulation' AND s.has_result
 ORDER BY p.slug`)

  if (!rows.length) throw new Error('No selected profiles')
  const points = []

  for (const row of rows) {
    const result = await client.query<{ payload: unknown }>(
      'select payload from assessment_snapshots where id=$1',
      [row.snapshot]
    )

    const raw = result.rows[0]!.payload

    if (fingerprint(raw) !== row.digest)
      throw new Error('Bad snapshot digest: ' + row.slug)

    const { journey, provenance } = simulationPayload.parse(raw)

    if (journey.error || !journey.result || journey.personaId !== row.id)
      throw new Error('Invalid simulation: ' + row.slug)

    const r = journey.result

    const risk =
      r.experiment?.evidenceRevision === r.evidenceRevision
        ? r.experiment?.pdoom
        : undefined

    points.push({
      ...row,
      generated: provenance.createdAt,
      ...resultPoint(r),
      probability: risk?.estimate ?? null,
      basis: risk?.source ?? null,
      model: r.versions.model,
      engine: r.versions.assessment,
      content: r.versions.content,
      answers: journey.accepted
    })
  }

  await client.query('commit')
  writeFileSync(output, JSON.stringify(points, null, 2) + '\n', { flag: 'wx' })
} finally {
  client.release(true)
  await pool.end()
}
