import { afterEach, expect, test, vi } from 'vitest'
import { getTweet } from 'react-tweet/api'
import { GET } from '@/app/api/tweet/route'

vi.mock('react-tweet/api', () => ({ getTweet: vi.fn<typeof getTweet>() }))
afterEach(() => vi.unstubAllGlobals())

const id = '2097686835338375265'
const request = new Request('http://localhost/api/tweet?id=' + id)

const embed = {
  url: 'https://x.com/elonmusk/status/' + id,
  author_name: 'Elon Musk',
  html:
    '<blockquote class="twitter-tweet"><p>AI &amp; robots<br><br>More <a href="https://example.com">here</a></p>— Author <a href="https://x.com/elonmusk/status/' +
    id +
    '?ref_src=twsrc">September 9, 2026</a></blockquote><script>evil()</script>'
}

test('a forbidden syndication request recovers the matching oEmbed as plain text', async () => {
  vi.mocked(getTweet).mockRejectedValueOnce(
    Object.assign(new Error('Forbidden'), { status: 403 })
  )

  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockResolvedValue(Response.json(embed))
  )

  const response = await GET(request)
  expect(response.status).toBe(200)

  expect(await response.json()).toMatchObject({
    data: null,
    post: {
      name: 'Elon Musk',
      username: 'elonmusk',
      text: 'AI & robots\n\nMore here',
      date: '2026-09-09'
    }
  })

  expect(response.headers.get('Cache-Control')).toContain('s-maxage=')
})

test('unavailable posts stay unavailable without an alternate lookup', async () => {
  vi.mocked(getTweet).mockResolvedValueOnce(undefined)
  const fetcher = vi.fn<typeof fetch>()
  vi.stubGlobal('fetch', fetcher)
  expect(await (await GET(request)).json()).toEqual({ data: null })
  expect(fetcher).not.toHaveBeenCalled()
})

test('rejects unrelated or missing post text', async () => {
  const { readEmbed } = await import('./tweet-embed')
  expect(() => readEmbed('123', embed)).toThrow()

  expect(() =>
    readEmbed(id, { ...embed, html: embed.html.replace(id, '123') })
  ).toThrow('Unexpected oEmbed permalink')

  expect(() =>
    readEmbed(id, { ...embed, html: '<script>evil()</script>' })
  ).toThrow()
})

const quoteId = '2098773920774074715'
const short = 'https://t.co/EwKgqQGaUo'
const target = 'https://twitter.com/darioamodei/status/' + quoteId

const parent = {
  ...embed,
  html: embed.html.replace(
    /<p>.*?<\/p>/,
    `<p>Dario is right <a href="${short}">${short}</a></p>`
  )
}

test('expands a trailing X short link once and keeps authors separate', async () => {
  const { fetchEmbed } = await import('./tweet-embed')

  const fetcher = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json(parent))
    .mockResolvedValueOnce(Response.redirect(target, 301))
    .mockResolvedValueOnce(
      Response.json({
        url: target,
        author_name: 'Dario Amodei',
        html: `<blockquote class="twitter-tweet"><p>We Must Pace the Frontier <a href="${short}">${short}</a></p><a href="${target}">September 12, 2026</a></blockquote>`
      })
    )

  vi.stubGlobal('fetch', fetcher)

  expect(await fetchEmbed(id)).toMatchObject({
    username: 'elonmusk',
    text: 'Dario is right',
    quoted: {
      id: quoteId,
      username: 'darioamodei',
      name: 'Dario Amodei',
      text: 'We Must Pace the Frontier ' + short
    }
  })

  expect(fetcher).toHaveBeenNthCalledWith(
    2,
    short,
    expect.objectContaining({ redirect: 'manual' })
  )

  expect(fetcher).toHaveBeenCalledTimes(3)
})

test.each(['https://example.org/status/123', embed.url, target])(
  'retains parent text on external, self or unavailable quote %s',
  async (destination) => {
    const { fetchEmbed } = await import('./tweet-embed')

    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json(parent))
      .mockResolvedValueOnce(Response.redirect(destination))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))

    vi.stubGlobal('fetch', fetcher)
    const post = await fetchEmbed(id)
    expect(post?.text).toBe('Dario is right ' + short)
    expect(fetcher).toHaveBeenCalledTimes(destination === target ? 3 : 2)
  }
)
