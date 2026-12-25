'use client'

import type { Tweet } from 'react-tweet/api'
import type { TextPost } from '@/lib/server/tweet-embed'
import useSWR from 'swr'
import Image from 'next/image'
import archives from '@/lib/sharing/archived-tweets.json'
import { EmbeddedTweet, TweetContainer, TweetSkeleton } from 'react-tweet'
import { ResourceBookmark } from './resource-bookmark'

type TweetResponse = { data: Tweet | null; post?: TextPost }

async function fetchResource(url: string): Promise<TweetResponse> {
  const response = await fetch(url)
  if (!response.ok) throw new Error('Tweet request failed')
  return response.json() as Promise<TweetResponse>
}

function archivedPost(id: string): TextPost | undefined {
  for (const { posts, ...author } of archives) {
    const post = posts.find((item) => item.id === id)

    if (post)
      return { ...author, text: post.text, date: post.createdAt.slice(0, 10) }
  }
}

export default function ResourceTweet({
  id,
  resource,
  onOpen
}: {
  id: string
  resource: { title: string; url: string; question?: string; summary?: string }
  onOpen?: () => void
}) {
  const {
    data: response,
    isLoading,
    error
  } = useSWR<TweetResponse, Error>(`/api/tweet?id=${id}`, fetchResource, {
    revalidateOnFocus: false,
    revalidateIfStale: false,
    shouldRetryOnError: false
  })

  const data = response?.data

  if (!isLoading && !data) {
    const post = response?.post ?? (error ? archivedPost(id) : undefined)
    if (!post) return <ResourceBookmark resource={resource} onOpen={onOpen} />

    return (
      <div className='resource-tweet'>
        <TweetContainer>
          <a
            href={resource.url}
            target='_blank'
            rel='noreferrer'
            onClick={onOpen}
            className='flex flex-col gap-3'
          >
            <span className='flex items-center gap-3'>
              {post.avatar && (
                <Image
                  src={post.avatar}
                  width={44}
                  height={44}
                  alt=''
                  className='rounded-full'
                />
              )}
              <span className='flex flex-col leading-tight'>
                <strong>{post.name}</strong>
                <span className='text-sm text-muted-foreground'>
                  @{post.username}
                </span>
              </span>
              <span className='ml-auto text-sm text-muted-foreground'>X ↗</span>
            </span>
            <span className='whitespace-pre-wrap wrap-anywhere text-lg leading-snug'>
              {post.text}
            </span>
            {post.date && (
              <time
                dateTime={post.date}
                className='text-sm text-muted-foreground'
              >
                {post.date}
              </time>
            )}
          </a>
        </TweetContainer>
      </div>
    )
  }

  // react-tweet themes itself from the `light`/`dark` class next-themes sets on
  // <html> before paint, so the markup stays identical on server and client.
  return (
    <div
      className='resource-tweet'
      onClickCapture={(event) => {
        if (event.target instanceof Element && event.target.closest('a'))
          onOpen?.()
      }}
    >
      {isLoading || !data ? <TweetSkeleton /> : <EmbeddedTweet tweet={data} />}
    </div>
  )
}
