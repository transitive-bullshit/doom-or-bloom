'use client'

import Image from 'next/image'
import archives from '@/lib/sharing/archived-tweets.json'
import {
  EmbeddedTweet,
  TweetContainer,
  TweetSkeleton,
  useTweet
} from 'react-tweet'
import { ResourceBookmark } from './resource-bookmark'

export default function ResourceTweet({
  id,
  resource,
  onOpen
}: {
  id: string
  resource: { title: string; url: string; question?: string; summary?: string }
  onOpen?: () => void
}) {
  const tweet = useTweet(id, `/api/tweet?id=${id}`)
  const { data, isLoading } = tweet

  if (!isLoading && !data) {
    // A successful empty response can mean a deleted or private post.
    if (tweet.error) {
      for (const author of archives) {
        const post = author.posts.find((item) => item.id === id)
        if (!post) continue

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
                  <Image
                    src={author.avatar}
                    width={44}
                    height={44}
                    alt=''
                    className='rounded-full'
                  />
                  <span className='flex flex-col leading-tight'>
                    <strong>{author.name}</strong>
                    <span className='text-sm text-muted-foreground'>
                      @{author.username}
                    </span>
                  </span>
                  <span className='ml-auto text-sm text-muted-foreground'>
                    X ↗
                  </span>
                </span>
                <span className='whitespace-pre-wrap text-lg leading-snug'>
                  {post.text}
                </span>
                <time
                  dateTime={post.createdAt}
                  className='text-sm text-muted-foreground'
                >
                  {post.createdAt.slice(0, 10)}
                </time>
              </a>
            </TweetContainer>
          </div>
        )
      }
    }

    return <ResourceBookmark resource={resource} onOpen={onOpen} />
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
