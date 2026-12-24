import 'server-only'
import type { Pool } from 'pg'
import { fingerprint } from '../assessments/repository'
import { personaProfileSchema } from '../journeys/catalog'
import { simulationPayload } from './payload'

const published = `
  FROM personas p
  JOIN assessments a ON a.persona_id = p.id
  JOIN assessment_snapshots s ON s.assessment_id = a.id AND s.id = a.final_snapshot_id
  WHERE p.slug = $1 AND a.origin = 'simulation' AND a.visibility = 'public'
    AND s.has_result AND s.format IN ('simulation_v1','historical_journey_v1')`

export async function simulationHistory(pool: Pool, slug: string) {
  const { rows } = await pool.query<{
    id: string
    created_at: Date
    selected: boolean | null
    run: string | null
    recorded: boolean
  }>(
    `SELECT a.id, a.created_at, a.id = p.selected_assessment_id AS selected,
            s.payload #>> '{provenance,runId}' AS run,
            s.payload #> '{journey,personaSnapshot,sources}' IS NOT NULL AS recorded
     ${published} ORDER BY a.created_at DESC, a.id`,
    [slug]
  )

  if (!rows.length) throw new Error('No published simulations for this slug')
  return rows
}

type Target = {
  current_id: string | null
  persona_key: string
  version: string
  digest: string
  payload: unknown
}

// The plan token binds both the chosen snapshot and the current profile revision.
// No transaction stays open while the operator reviews the plan.
export async function restoreSimulation(
  pool: Pool,
  slug: string,
  assessmentId: string,
  expectedPlan?: string
) {
  const {
    rows: [target]
  } = await pool.query<Target>(
    `SELECT p.selected_assessment_id AS current_id, p.metadata->>'id' AS persona_key,
            p.xmin::text AS version, s.digest, s.payload
     ${published} AND a.id = $2`,
    [slug, assessmentId]
  )

  if (!target?.current_id)
    throw new Error('Missing selection or invalid target')

  if (fingerprint(target.payload) !== target.digest)
    throw new Error('Snapshot digest mismatch')

  const { journey, provenance } = simulationPayload.parse(target.payload)
  const brief = personaProfileSchema.parse(journey.personaSnapshot)

  if (
    journey.error ||
    !journey.result ||
    journey.personaId !== target.persona_key ||
    brief.id !== target.persona_key ||
    (brief.slug && brief.slug !== slug)
  )
    throw new Error('Incomplete simulation or mismatched persona')

  const plan = {
    slug,
    from: target.current_id,
    to: assessmentId,
    run: provenance.runId,
    sources: brief.sources.length,
    token: fingerprint([
      slug,
      assessmentId,
      target.current_id,
      target.version,
      target.digest
    ])
  }

  if (expectedPlan === undefined) return plan

  if (expectedPlan !== plan.token)
    throw new Error('Stale plan. Run plan again.')

  // Keep the previous generation high-water mark so replaying an old import
  // cannot immediately undo the operator's choice. Copy the exact stored JSON.
  const result = await pool.query(
    `UPDATE personas AS p SET
       selected_assessment_id = a.id,
       selected_generation = greatest(p.selected_generation, a.created_at),
       source_brief = s.payload #> '{journey,personaSnapshot}',
       updated_at = now()
     FROM assessments a JOIN assessment_snapshots s
       ON s.assessment_id = a.id AND s.id = a.final_snapshot_id
     WHERE p.slug = $1 AND a.id = $2 AND p.xmin::text = $3 AND s.digest = $4
       AND p.selected_assessment_id = $5 AND a.persona_id = p.id
       AND a.origin = 'simulation' AND a.visibility = 'public' AND s.has_result`,
    [slug, assessmentId, target.version, target.digest, target.current_id]
  )

  if (result.rowCount !== 1)
    throw new Error('Selection changed. Run plan again.')

  return plan
}
