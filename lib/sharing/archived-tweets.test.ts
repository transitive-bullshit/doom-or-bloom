import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import ResourceTweet from '@/components/assessment/resource-tweet'
import { coxonPublicPersona } from '../journeys/coxon-public-persona'
import { tweetIdFromUrl } from './tweet-url'

const state = vi.hoisted(() => ({
  data: null as unknown,
  isLoading: false,
  error: false
}))

vi.mock('swr', () => ({ default: () => state }))

vi.mock('react-tweet', () => ({
  TweetContainer: 'article',
  EmbeddedTweet: ({ tweet }: { tweet: { quoted_tweet: { text: string } } }) =>
    tweet.quoted_tweet.text
}))

test('the verified thread survives embed errors but respects unavailable posts', () => {
  const posts = coxonPublicPersona.sources.filter((s) => tweetIdFromUrl(s.url))
  expect(posts).toHaveLength(7)

  for (const resource of posts) {
    const id = tweetIdFromUrl(resource.url)!

    const render = () =>
      renderToStaticMarkup(createElement(ResourceTweet, { id, resource }))

    state.error = true
    expect(render()).toContain('@hilbertspaess')
    expect(render()).toContain(resource.url)
    state.error = false
    expect(render()).not.toContain('<article>')
  }
})

test('a recovered post displays its own text instead of the bookmark summary', () => {
  const id = '2097686835338375265'

  const resource = {
    title: 'Bookmark title',
    url: 'https://x.com/elonmusk/status/' + id
  }

  state.data = {
    data: null,
    post: {
      name: 'Elon Musk',
      username: 'elonmusk',
      text: 'Actual post text',
      date: '2026-09-09'
    }
  }

  const html = renderToStaticMarkup(
    createElement(ResourceTweet, { id, resource })
  )

  state.data = null
  expect(html).toContain('<article>')
  expect(html).toContain('Actual post text')
  expect(html).toContain('@elonmusk')
  expect(html).toContain(resource.url)
  expect(html).not.toContain(resource.title)
})

test('the quoted source has its own link beside the parent link', () => {
  const id = '2098789109980332057'

  const resource = {
    title: 'Source',
    url: 'https://x.com/elonmusk/status/' + id
  }

  state.data = {
    data: null,
    post: {
      name: 'Elon Musk',
      username: 'elonmusk',
      text: 'Dario is right',
      quoted: {
        id: '2098773920774074715',
        name: 'Dario Amodei',
        username: 'DarioAmodei',
        text: 'We Must Pace the Frontier'
      }
    }
  }

  const html = renderToStaticMarkup(
    createElement(ResourceTweet, { id, resource })
  )

  state.data = null
  expect(html).toContain(resource.url)

  expect(html).toMatch(
    /Dario is right.*<\/a><a href="https:\/\/x.com\/DarioAmodei\/status\/2098773920774074715".*We Must Pace the Frontier/
  )
})

test('full syndication payloads go straight to react-tweet with their quote intact', () => {
  const id = '2098789109980332057'

  const resource = {
    title: 'Source',
    url: 'https://x.com/elonmusk/status/' + id
  }

  state.data = { data: { quoted_tweet: { text: 'Native quoted post' } } }

  const html = renderToStaticMarkup(
    createElement(ResourceTweet, { id, resource })
  )

  state.data = null
  expect(html).toContain('Native quoted post')
})
