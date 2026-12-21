import { reportServerError } from '@/lib/server/error-reporting'
import { cookies } from 'next/headers'
import {
  loadAssessmentOrDraft,
  draftPageCookies,
  draftApiCookie,
  draftCookieOptions
} from '@/lib/assessments/drafts'
import { z } from 'zod'
import { privateHeaders, privateRequest } from '@/lib/assessments/http'
import { submitSchema } from '@/lib/assessments/contracts'
import { repository, evaluateAssessment } from '@/lib/assessments/server'
import { readBoundedJson } from '@/lib/server/limits'
import {
  refreshPublicAssessment,
  refreshShareLinks
} from '@/lib/assessments/public-cache'
import { isBudgetFailure } from '@/lib/assessments/operation-failure'
import { requestCountry } from '@/lib/server/request-country'

export const dynamic = 'force-dynamic'
export const maxDuration = 150

export async function GET(
  request: Request,
  context: RouteContext<'/api/assessments/[id]'>
) {
  return privateRequest(request, async (owner) => {
    const id = z.uuid().parse((await context.params).id)

    return Response.json(
      await loadAssessmentOrDraft(
        owner,
        id,
        (await cookies()).get(draftApiCookie)?.value
      ),
      {
        headers: privateHeaders
      }
    )
  })
}

export async function POST(
  request: Request,
  context: RouteContext<'/api/assessments/[id]'>
) {
  return privateRequest(request, async (owner) => {
    const id = z.uuid().parse((await context.params).id)
    const input = submitSchema.parse(await readBoundedJson(request, 32_000))

    if (input.assessmentId !== id)
      return Response.json(
        { code: 'invalid_input', error: 'Refresh the page and try again.' },
        { status: 400, headers: privateHeaders }
      )

    const initial = await loadAssessmentOrDraft(
      owner,
      id,
      (await cookies()).get(draftApiCookie)?.value
    )

    const result = await repository().submit(
      owner,
      input,
      evaluateAssessment,
      request.signal,
      initial.unsaved ? initial.assessment : undefined,
      requestCountry(request)
    )

    if (initial.unsaved) {
      const cookieStore = await cookies()

      for (const { name, options } of draftPageCookies(id))
        cookieStore.set(name, '', { ...options, maxAge: 0 })

      cookieStore.set(draftApiCookie, '', {
        ...draftCookieOptions(id),
        path: `/api/assessments/${id}`,
        maxAge: 0
      })
    }

    const status =
      result.operation.status === 'running'
        ? 202
        : result.operation.status === 'succeeded'
          ? 200
          : 503

    if (status === 503)
      reportServerError(
        'assessment_failure_response',
        undefined,
        {
          boundary: 'api',
          requestId: result.operation.requestKey,
          assessmentId: id,
          operationId: result.operation.id,
          application: {
            effect: 'saved_operation_failure_returned',
            operationStatus: result.operation.status,
            publicFailureCategory: result.operation.failureCategory,
            responseStatus: status
          }
        },
        // An over-budget block is expected and has its own budget signals.
        isBudgetFailure(result.operation.failureCategory) ? 'warn' : 'error'
      )

    return Response.json(result, {
      status,
      headers: privateHeaders
    })
  })
}

export async function PATCH(
  request: Request,
  context: RouteContext<'/api/assessments/[id]'>
) {
  return privateRequest(request, async (owner) => {
    const id = z.uuid().parse((await context.params).id)

    const input = z
      .strictObject({
        expectedRevision: z.number().int().nonnegative(),
        visibility: z.enum(['private', 'public'])
      })
      .parse(await readBoundedJson(request, 2048))

    await repository().setVisibility(
      owner,
      id,
      input.expectedRevision,
      input.visibility
    )

    refreshPublicAssessment(id, input.visibility === 'public')

    return Response.json(await repository().load(owner, id), {
      headers: privateHeaders
    })
  })
}

export async function DELETE(
  request: Request,
  context: RouteContext<'/api/assessments/[id]'>
) {
  return privateRequest(request, async (owner) => {
    const id = z.uuid().parse((await context.params).id)
    const { shareLinkIds } = await repository().remove(owner, id)
    refreshPublicAssessment(id, false)
    refreshShareLinks(shareLinkIds)
    return new Response(null, { status: 204, headers: privateHeaders })
  })
}
