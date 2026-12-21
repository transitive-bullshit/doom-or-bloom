'use client'
// beui.dev/components/blocks/not-found

import { useEffect, useState } from 'react'
import { useReducedMotion } from 'motion/react'
import { useTranslations } from 'next-intl'
import { NotFoundActions, NotFoundStage, type NotFoundProps } from './shared'

const GLYPHS = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#%&@$?/\\'
const SCRAMBLE_MS = 700
const TICK_MS = 45

/**
 * Renders the code, scrambling each character on mount before it settles.
 * SSR and the first paint show the real code, so the scramble is a pure
 * client-side enhancement and reduced-motion users see the code immediately.
 */
function Scramble({ text }: { text: string }) {
  const reduce = useReducedMotion()
  const [display, setDisplay] = useState(text)

  useEffect(() => {
    if (reduce) return
    const chars = text.split('')
    const start = performance.now()
    let raf = 0
    let last = 0

    const loop = (now: number) => {
      if (now - last >= TICK_MS) {
        last = now
        const progress = Math.min((now - start) / SCRAMBLE_MS, 1)
        const settled = Math.floor(progress * chars.length)

        setDisplay(
          chars
            .map((ch, i) =>
              i < settled || ch === ' '
                ? ch
                : GLYPHS[Math.floor(Math.random() * GLYPHS.length)]
            )
            .join('')
        )
      }

      if (now - start < SCRAMBLE_MS) {
        raf = requestAnimationFrame(loop)
      } else {
        setDisplay(text)
      }
    }

    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [text, reduce])

  return <span className='tabular-nums'>{reduce ? text : display}</span>
}

export function NotFoundGlitch({
  className,
  code = '404',
  title,
  description
}: NotFoundProps) {
  const t = useTranslations('NotFound')
  title ??= t('title')
  description ??= t('description')

  return (
    <NotFoundStage className={className}>
      <div
        aria-hidden='true'
        className='group relative select-none font-mono font-bold leading-none tracking-tighter text-foreground [font-size:clamp(5rem,18vw,11rem)]'
      >
        {/* Chromatic ghost layers, nudged apart on hover. */}
        <span
          aria-hidden
          className='pointer-events-none absolute inset-0 text-[var(--prism-coral)] opacity-0 transition-[transform,opacity] duration-150 ease-out group-hover:translate-x-[3px] group-hover:opacity-70 motion-reduce:hidden'
        >
          <Scramble text={code} />
        </span>
        <span
          aria-hidden
          className='pointer-events-none absolute inset-0 text-[var(--prism-mint)] opacity-0 transition-[transform,opacity] duration-150 ease-out group-hover:-translate-x-[3px] group-hover:opacity-70 motion-reduce:hidden'
        >
          <Scramble text={code} />
        </span>
        <div className='relative bg-linear-to-r from-[var(--prism-coral)] via-[var(--prism-peach)] to-[var(--prism-mint)] bg-clip-text text-transparent'>
          <Scramble text={code} />
        </div>
      </div>

      <div className='flex flex-col items-center gap-2'>
        <h1>
          {code} · {title}
        </h1>
        <p className='max-w-md text-base text-pretty text-muted-foreground'>
          {description}
        </p>
      </div>

      <NotFoundActions />
    </NotFoundStage>
  )
}
