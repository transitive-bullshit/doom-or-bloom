import 'server-only'
import { load } from 'cheerio/slim'
import { z } from 'zod'
import { people } from '@/components/landing/people'
import { tweetIdFromUrl } from '../sharing/tweet-url'

const embedSchema = z.object({
  url: z.url(),
  author_name: z.string().trim().min(1),
  html: z.string()
})

type PostContent = {
  name: string
  username: string
  avatar?: string
  text: string
  date?: string
}

export type TextPost = PostContent & {
  quoted?: PostContent & { id: string }
}

// Use only the requested post's text. Never forward X's HTML or widget script.
export function readEmbed(id: string, input: unknown) {
  const embed = embedSchema.parse(input)

  const username = /^\/([a-zA-Z0-9_]{1,15})\/status\//.exec(
    new URL(embed.url).pathname
  )?.[1]

  if (!username || tweetIdFromUrl(embed.url) !== id)
    throw new Error('Unexpected oEmbed post')

  const $ = load(embed.html)
  const body = $('blockquote.twitter-tweet > p').first()
  body.find('script,style').remove()
  body.find('br').replaceWith('\n')
  const text = body.text().trim()
  if (!text) throw new Error('Empty oEmbed post')

  const link = body.siblings('a').last()

  if (tweetIdFromUrl(link.attr('href') ?? '') !== id)
    throw new Error('Unexpected oEmbed permalink')

  const time = Date.parse(link.text().trim() + ' UTC')

  const date = Number.isFinite(time)
    ? new Date(time).toISOString().slice(0, 10)
    : undefined

  const avatar = people.find(
    (person) => person.xUsername?.toLowerCase() === username.toLowerCase()
  )?.avatar

  const last = body.find('a').last()
  const href = last.attr('href')

  const trailingLink =
    href && last.text() === href && text.endsWith(href) ? href : undefined

  return {
    post: { name: embed.author_name, username, avatar, text, date },
    trailingLink
  }
}

async function loadPost(id: string, signal: AbortSignal) {
  const url = new URL('https://publish.twitter.com/oembed')
  url.searchParams.set('url', 'https://twitter.com/i/status/' + id)
  url.searchParams.set('omit_script', 'true')
  url.searchParams.set('hide_thread', 'true')
  const response = await fetch(url, { signal })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('X oEmbed request failed')
  return readEmbed(id, await response.json())
}

// X represents quote posts as trailing t.co links in oEmbed. Inspect just the
// redirect; never request a user-controlled destination or recurse into quotes.
async function resolveQuote(parentId: string, href: string) {
  const signal = AbortSignal.timeout(3000)
  let destination = href

  if (/^https:\/\/t\.co\/[a-zA-Z0-9]{1,32}$/.test(href)) {
    const response = await fetch(href, { redirect: 'manual', signal })
    await response.body?.cancel()
    if (response.status < 300 || response.status >= 400) return
    destination = response.headers.get('location') ?? ''
  }

  const id = tweetIdFromUrl(destination)

  if (
    !id ||
    id === parentId ||
    !new URL(destination).pathname.endsWith('/' + id)
  )
    return

  const quote = await loadPost(id, signal)
  if (quote) return { id, ...quote.post }
}

export async function fetchEmbed(id: string): Promise<TextPost | null> {
  const result = await loadPost(id, AbortSignal.timeout(4000))
  if (!result) return null
  const { post, trailingLink } = result
  if (!trailingLink) return post
  const quoted = await resolveQuote(id, trailingLink).catch(() => undefined)
  if (!quoted) return post

  return {
    ...post,
    text: post.text.slice(0, -trailingLink.length).trimEnd(),
    quoted
  }
}
