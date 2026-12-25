import { fetchEmbed } from '@/lib/server/tweet-embed'
import { withDiagnosticContext } from '@/lib/server/diagnostic-context'
import { apiDiagnostics } from '@/lib/server/error-reporting'
import { getTweet } from 'react-tweet/api'

export async function GET(request: Request) {
  const diagnostics = apiDiagnostics(request, '/api/tweet')
  const id = new URL(request.url).searchParams.get('id')

  if (!id || !/^\d{1,25}$/.test(id))
    return Response.json(
      { data: null },
      { status: 400, headers: diagnostics.headers }
    )

  try {
    diagnostics.setPhase('fetch_tweet')

    const result = await withDiagnosticContext(
      { requestId: diagnostics.requestId, route: '/api/tweet' },
      async () => {
        try {
          const data = await getTweet(id, { signal: AbortSignal.timeout(5000) })
          return { data: data ?? null }
        } catch (err) {
          // Preserve the primary transport error for diagnostics if both fail.
          const post = await fetchEmbed(id).catch(() => {
            throw err
          })

          return post ? { data: null, post } : { data: null }
        }
      }
    )

    diagnostics.setPhase('serialize_response')

    return Response.json(result, {
      headers: {
        ...diagnostics.headers,
        'Cache-Control':
          result.data || result.post
            ? 'public, max-age=3600, s-maxage=86400'
            : 'public, max-age=60'
      }
    })
  } catch (err) {
    diagnostics.report(err, 502)

    return Response.json(
      { data: null },
      {
        status: 502,
        headers: { 'Cache-Control': 'no-store', ...diagnostics.headers }
      }
    )
  }
}
