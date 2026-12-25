import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import ResourceTweet from '@/components/assessment/resource-tweet'
import { coxonPublicPersona } from '../journeys/coxon-public-persona'
import { tweetIdFromUrl } from './tweet-url'

const state = vi.hoisted(() => ({ data: null, isLoading: false, error: false }))

vi.mock('react-tweet', () => ({
  useTweet: () => state,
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
