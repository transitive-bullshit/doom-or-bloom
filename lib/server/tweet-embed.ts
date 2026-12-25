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

export type TextPost = {
  name: string
  username: string
  avatar?: string
  text: string
  date?: string
}

// Use only the requested post's text. Never forward X's HTML or widget script.
export function readEmbed(id: string, input: unknown): TextPost {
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

  return { name: embed.author_name, username, avatar, text, date }
}

export async function fetchEmbed(id: string) {
  const url = new URL('https://publish.twitter.com/oembed')
  url.searchParams.set('url', 'https://twitter.com/i/status/' + id)
  url.searchParams.set('omit_script', 'true')
  url.searchParams.set('hide_thread', 'true')
  const response = await fetch(url, { signal: AbortSignal.timeout(4000) })
  if (response.status === 404) return null
  if (!response.ok) throw new Error('X oEmbed request failed')
  return readEmbed(id, await response.json())
}
