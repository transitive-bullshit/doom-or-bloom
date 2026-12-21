import 'server-only'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { and, asc, eq, sql } from 'drizzle-orm'
import {
  componentSchema,
  resultSchema,
  worldviewIds
} from '../assessment/schema'
import { worldviewValues } from '../assessment/persona-matches'
import { personaProfileSchema } from '../journeys/catalog'
import { drizzle } from 'drizzle-orm/node-postgres'
import type { Pool } from 'pg'
import { assessments, assessmentSnapshots, personas, user } from '../db/schema'
import { fingerprint } from '../assessments/repository'
import {
  personaMetadataSchema,
  simulationPayload,
  type PersonaMetadata,
  type SimulationPayload
} from './payload'
import { usableRows } from './usable-rows'

export const simulationOwnerId = 'doom-or-bloom-simulations'

export function personaRepository(pool: Pool) {
  const db = drizzle(pool)

  const selectedQuery = () =>
    db
      .select({
        persona: personas,
        payload: assessmentSnapshots.payload,
        assessmentId: assessments.id
      })
      .from(personas)
      .innerJoin(
        assessments,
        and(
          eq(assessments.id, personas.selectedAssessmentId),
          eq(assessments.personaId, personas.id)
        )
      )
      .innerJoin(
        assessmentSnapshots,
        eq(assessmentSnapshots.id, assessments.publishedSnapshotId)
      )

  const publicSimulation = and(
    eq(assessments.visibility, 'public'),
    eq(assessments.origin, 'simulation')
  )

  const parseSelected = (
    row: Awaited<ReturnType<typeof selectedQuery>>[number]
  ) => ({
    ...row,
    metadata: personaMetadataSchema.parse(row.persona.metadata),
    payload: simulationPayload.parse(row.payload)
  })

  // What a public profile renders: the final result, the answered questions
  // and both source lists. Per-step results, projection inputs and other
  // evaluator detail stay in the snapshot; they are most of a journey.
  const profileColumns = {
    slug: personas.slug,
    assessmentId: assessments.id,
    metadata: personas.metadata,
    sources: sql<unknown>`coalesce(${personas.sourceBrief} -> 'sources', '[]'::jsonb)`,
    recordedSources: sql<unknown>`coalesce(${assessmentSnapshots.payload} #> '{journey,personaSnapshot,sources}', '[]'::jsonb)`,
    result: sql<unknown>`${assessmentSnapshots.payload} #> '{journey,result}'`,
    answers: sql<unknown>`coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', step #> '{prompt,id}',
        'promptId', step #> '{prompt,promptId}',
        'question', step #> '{prompt,text}',
        'answer', step -> 'answer'
      ) order by position)
      from jsonb_array_elements(${assessmentSnapshots.payload} #> '{journey,steps}')
        with ordinality as steps(step, position)
      where coalesce(step -> 'answer', 'null'::jsonb) <> 'null'::jsonb
    ), '[]'::jsonb)`
  }

  const profileQuery = () =>
    db
      .select(profileColumns)
      .from(personas)
      .innerJoin(
        assessments,
        and(
          eq(assessments.id, personas.selectedAssessmentId),
          eq(assessments.personaId, personas.id)
        )
      )
      .innerJoin(
        assessmentSnapshots,
        eq(assessmentSnapshots.id, assessments.publishedSnapshotId)
      )

  return {
    // Unparsed JSON, parsed by the code that renders it, so a stored copy
    // still gains render-time result upgrades.
    async selectedProfile(slug: string) {
      const [row] = await profileQuery().where(
        and(publicSimulation, eq(personas.slug, slug))
      )

      return row ?? null
    },
    // Every selected profile, for the build's catalog snapshot.
    async selectedProfiles() {
      return profileQuery().where(publicSimulation).orderBy(asc(personas.slug))
    },
    // One selected journey in full: About shows its final projection input.
    async selectedJourney(slug: string) {
      const [row] = await db
        .select({
          journey: sql<unknown>`${assessmentSnapshots.payload} -> 'journey'`
        })
        .from(personas)
        .innerJoin(
          assessments,
          and(
            eq(assessments.id, personas.selectedAssessmentId),
            eq(assessments.personaId, personas.id)
          )
        )
        .innerJoin(
          assessmentSnapshots,
          eq(assessmentSnapshots.id, assessments.publishedSnapshotId)
        )
        .where(and(publicSimulation, eq(personas.slug, slug)))

      return row?.journey ?? null
    },
    async selectedSlugs() {
      // Enumerate build paths without downloading every interview snapshot.
      return db
        .select({ username: personas.slug })
        .from(personas)
        .innerJoin(
          assessments,
          and(
            eq(assessments.id, personas.selectedAssessmentId),
            eq(assessments.personaId, personas.id)
          )
        )
        .innerJoin(
          assessmentSnapshots,
          eq(assessmentSnapshots.id, assessments.publishedSnapshotId)
        )
        .where(publicSimulation)
        .orderBy(asc(personas.slug))
    },
    async upsertProfile(metadata: PersonaMetadata, sourceBrief: unknown) {
      return db.transaction(async (tx) => {
        await tx
          .insert(user)
          .values({
            id: simulationOwnerId,
            name: 'Curated simulations',
            email: 'simulations@service.invalid',
            isAnonymous: false
          })
          .onConflictDoNothing()

        const [row] = await tx
          .insert(personas)
          .values({
            slug: metadata.slug,
            name: metadata.name,
            portrait: metadata.avatar,
            metadata,
            sourceBrief,
            featured: metadata.featured
          })
          .onConflictDoUpdate({
            target: personas.slug,
            set: {
              name: metadata.name,
              portrait: metadata.avatar,
              metadata,
              sourceBrief,
              featured: metadata.featured,
              updatedAt: new Date()
            }
          })
          .returning()

        return row!.id
      })
    },
    // Presentation fields only: the source brief and selected run stay as
    // they are. Profiles the database lacks are skipped and left out of the
    // returned slugs; they arrive with their run through an import.
    async updateProfiles(profiles: PersonaMetadata[]) {
      return db.transaction(async (tx) => {
        const updated: string[] = []

        for (const input of profiles) {
          const metadata = personaMetadataSchema.parse(input)

          const [persona] = await tx
            .select()
            .from(personas)
            .where(eq(personas.slug, metadata.slug))
            .for('update')

          if (!persona) continue

          if (personaMetadataSchema.parse(persona.metadata).id !== metadata.id)
            throw new Error(
              `${metadata.slug}: profile belongs to another persona`
            )

          await tx
            .update(personas)
            .set({
              name: metadata.name,
              portrait: metadata.avatar,
              metadata,
              featured: metadata.featured,
              updatedAt: new Date()
            })
            .where(eq(personas.id, persona.id))

          updated.push(metadata.slug)
        }

        return updated
      })
    },
    async publish(
      personaId: string,
      seedKey: string,
      input: SimulationPayload
    ) {
      const payload = simulationPayload.parse(input)

      if (payload.journey.error || !payload.journey.result)
        throw new Error(
          'Only successful simulations with results can be published'
        )

      const digest = fingerprint(payload)
      const generation = new Date(payload.provenance.createdAt)

      if (!Number.isFinite(generation.getTime()))
        throw new Error('Invalid generation date')

      return db.transaction(async (tx) => {
        const [persona] = await tx
          .select()
          .from(personas)
          .where(eq(personas.id, personaId))
          .for('update')

        if (!persona) throw new Error('Unknown curated persona')
        const metadata = personaMetadataSchema.parse(persona.metadata)

        if (payload.journey.personaId !== metadata.id)
          throw new Error('Simulation belongs to another persona')

        const [existing] = await tx
          .select()
          .from(assessments)
          .where(eq(assessments.seedKey, seedKey))

        let id: string

        if (existing) {
          if (
            existing.personaId !== personaId ||
            existing.createFingerprint !== digest
          )
            throw new Error(
              'Immutable simulation provenance key reused for different content'
            )

          id = existing.id
        } else {
          id = randomUUID()
          const snapshotId = randomUUID()

          await tx.insert(assessments).values({
            id,
            ownerId: simulationOwnerId,
            personaId,
            origin: 'simulation',
            title: `${metadata.name}’s simulated AI worldview`,
            visibility: 'public',
            currentSnapshotId: snapshotId,
            publishedSnapshotId: snapshotId,
            versions: payload.journey.result!.versions,
            createRequestKey: seedKey,
            createFingerprint: digest,
            seedKey,
            createdAt: generation
          })

          await tx.insert(assessmentSnapshots).values({
            id: snapshotId,
            assessmentId: id,
            revision: 0,
            format: payload.kind,
            payload,
            digest,
            evidenceRevision: payload.journey.result!.evidenceRevision,
            hasResult: true,
            createdAt: generation
          })
        }

        // Ordering is the start of generation, never its completion time. Replayed
        // imports or a slow older run cannot roll the selected result backward.
        if (
          !persona.selectedAssessmentId ||
          !persona.selectedGeneration ||
          generation > persona.selectedGeneration
        ) {
          await tx
            .update(personas)
            .set({
              selectedAssessmentId: id,
              selectedGeneration: generation,
              updatedAt: new Date()
            })
            .where(eq(personas.id, personaId))
        }

        return id
      })
    },
    // Comparison consumers need identity and directional values, not result
    // prose. Participants compare with featured users; similar-worldview lists
    // on profiles compare across the whole catalog.
    async selectedComparisons(featuredOnly = true) {
      const rows = await db
        .select({
          id: sql<string>`${personas.metadata}->>'id'`,
          name: sql<string>`${personas.metadata}->>'name'`,
          slug: sql<string>`${personas.metadata}->>'slug'`,
          avatar: sql<string>`${personas.metadata}->>'avatar'`,
          order: sql<number>`(${personas.metadata}->>'order')::integer`,
          components: sql<unknown>`coalesce((
            select jsonb_agg(jsonb_build_object(
              'vector', component->'vector', 'value', component->'value'
            ) order by position)
            from jsonb_array_elements(${assessmentSnapshots.payload} #> '{journey,result,components}')
              with ordinality as entries(component, position)
            where component->>'vector' in (${sql.join(
              worldviewIds.map((id) => sql`${id}`),
              sql`, `
            )})
          ), '[]'::jsonb)`,
          // The displayed map point; a stale experiment leaves y unplaced.
          map: sql<unknown>`jsonb_build_object(
            'x', ${assessmentSnapshots.payload} #> '{journey,result,horizontal,value}',
            'y', case when ${assessmentSnapshots.payload} #> '{journey,result,experiment,evidenceRevision}' = ${assessmentSnapshots.payload} #> '{journey,result,evidenceRevision}'
              then ${assessmentSnapshots.payload} #> '{journey,result,experiment,transformation,value}' end
          )`
        })
        .from(personas)
        .innerJoin(
          assessments,
          and(
            eq(assessments.id, personas.selectedAssessmentId),
            eq(assessments.personaId, personas.id)
          )
        )
        .innerJoin(
          assessmentSnapshots,
          eq(assessmentSnapshots.id, assessments.publishedSnapshotId)
        )
        .where(
          and(
            publicSimulation,
            featuredOnly ? eq(personas.featured, true) : undefined
          )
        )
        .orderBy(asc(personas.slug))

      return usableRows(
        rows.sort((a, b) => a.order - b.order),
        ({ order: _order, components, map, ...identity }) => ({
          ...personaMetadataSchema
            .pick({ id: true, name: true, slug: true, avatar: true })
            .parse(identity),
          values: worldviewValues({
            components: componentSchema
              .pick({ vector: true, value: true })
              .array()
              .parse(components)
          }),
          map: z
            .strictObject({
              x: z.number().nullable(),
              y: z.number().nullable()
            })
            .parse(map)
        }),
        { read: 'persona_comparisons', persona: (row) => row.slug }
      )
    },
    // List views need the result and source comparison, never interview history.
    async selectedSummaries(featuredOnly = false) {
      const rows = await db
        .select({
          slug: personas.slug,
          metadata: personas.metadata,
          sources: sql<unknown>`${personas.sourceBrief}->'sources'`,
          recordedSources: sql<unknown>`coalesce(${assessmentSnapshots.payload} #> '{journey,personaSnapshot,sources}', '[]'::jsonb)`,
          result: sql<unknown>`${assessmentSnapshots.payload} #> '{journey,result}'`,
          assessmentId: assessments.id
        })
        .from(personas)
        .innerJoin(
          assessments,
          and(
            eq(assessments.id, personas.selectedAssessmentId),
            eq(assessments.personaId, personas.id)
          )
        )
        .innerJoin(
          assessmentSnapshots,
          eq(assessmentSnapshots.id, assessments.publishedSnapshotId)
        )
        .where(
          and(
            publicSimulation,
            featuredOnly ? eq(personas.featured, true) : undefined
          )
        )
        .orderBy(asc(personas.slug))

      return usableRows(
        rows,
        (row) => ({
          assessmentId: row.assessmentId,
          metadata: personaMetadataSchema.parse(row.metadata),
          sources: personaProfileSchema
            .pick({ sources: true })
            .parse({ sources: row.sources }).sources,
          recordedSources: personaProfileSchema
            .pick({ sources: true })
            .parse({ sources: row.recordedSources }).sources,
          result: resultSchema.parse(row.result)
        }),
        { read: 'persona_summaries', persona: (row) => row.slug }
      ).sort((a, b) => a.metadata.order - b.metadata.order)
    },
    // Full catalog reads are reserved for offline import/verification tools.
    async selected() {
      const rows = await selectedQuery()
        .where(publicSimulation)
        .orderBy(asc(personas.slug))

      return rows
        .map(parseSelected)
        .sort((a, b) => a.metadata.order - b.metadata.order)
    }
  }
}
