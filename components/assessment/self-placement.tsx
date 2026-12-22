'use client'
import { useState } from 'react'
import { useTranslations } from 'next-intl'
import { Map } from './worldview-map'
import { emptyComponent } from '@/lib/assessment/projections'
import { experimentalAxes } from '@/lib/assessment/worldview-experiment'
import { mapHeight, scoreAtMapHeight } from '@/lib/assessment/map-height'
import type { MapPoint } from '@/lib/assessment/self-placement'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

const arrowSteps: Record<string, number | undefined> = {
  ArrowUp: 1,
  ArrowRight: 1,
  ArrowDown: -1,
  ArrowLeft: -1
}

/** Asks where participants expect to land before their result is revealed. */
export function SelfPlacement({
  busy,
  onSubmit,
  onSkip
}: {
  busy: boolean
  onSubmit: (guess: MapPoint) => void
  onSkip: () => void
}) {
  const t = useTranslations('Placement')
  const map = useTranslations('Map')
  const [guess, setGuess] = useState<MapPoint | null>(null)
  // Untouched sliders start at the middle of the map.
  const current = guess ?? { x: 0.5, y: scoreAtMapHeight(0.5) }

  const place = (key: keyof MapPoint, value: number) =>
    setGuess({ ...current, [key]: value })

  const slider = (
    key: keyof MapPoint,
    label: string,
    low: string,
    high: string
  ) => (
    <label className='flex flex-col gap-2 text-sm'>
      <span className='font-medium'>{label}</span>
      <input
        type='range'
        min={0}
        max={100}
        // The scale slider follows the map's height; its spoken value and the
        // saved guess are the score there, as when tapping the map.
        step={key === 'y' ? 'any' : 1}
        value={
          key === 'y' ? mapHeight(current.y) * 100 : Math.round(current.x * 100)
        }
        onChange={(event) => {
          const value = Number(event.target.value) / 100
          place(key, key === 'y' ? scoreAtMapHeight(value) : value)
        }}
        // Arrow keys move one score point, however little height that covers.
        onKeyDown={(event) => {
          const step = arrowSteps[event.key]
          if (key !== 'y' || !step) return
          event.preventDefault()
          const score = Math.round(current.y * 100) + step
          place('y', Math.min(100, Math.max(0, score)) / 100)
        }}
        aria-valuetext={t('sliderValue', {
          value: Math.round(current[key] * 100),
          low,
          high
        })}
        className='accent-current'
      />
      <span className='flex justify-between text-xs text-muted-foreground'>
        <span>{low}</span>
        <span>{high}</span>
      </span>
    </label>
  )

  return (
    <section aria-label={t('label')} className='flex flex-col gap-5'>
      <div>
        <h2>{t('title')}</h2>
        <p className='mt-2 text-pretty text-body-foreground'>{t('intro')}</p>
      </div>
      <Map
        horizontal={emptyComponent('outlook', 'Doom–Bloom')}
        vertical={emptyComponent(
          'transformation',
          experimentalAxes.transformation.label
        )}
        axis='transformation'
        layout='contained'
        pick={setGuess}
        guess={guess}
      />
      <div className='grid gap-5 sm:grid-cols-2'>
        {slider('x', t('outlook'), t('outlookLow'), t('outlookHigh'))}
        {slider(
          'y',
          t('scale'),
          map('low', { axis: 'transformation' }),
          map('high', { axis: 'transformation' })
        )}
      </div>
      <div className='flex flex-wrap items-center gap-3'>
        <Button
          disabled={!guess || busy}
          onClick={() => guess && onSubmit(guess)}
        >
          {busy && <Spinner data-icon='inline-start' aria-hidden='true' />}
          {t('show')}
        </Button>
        <Button variant='ghost' disabled={busy} onClick={onSkip}>
          {t('skip')}
        </Button>
      </div>
      <p className='text-xs text-muted-foreground'>{t('privacy')}</p>
    </section>
  )
}
