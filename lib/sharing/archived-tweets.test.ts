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
  TweetContainer: 'article'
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
