import { expect, test } from 'vitest'
import { mapHeight, scoreAtMapHeight } from './map-height'

const scores = Array.from({ length: 101 }, (_, i) => i / 100)

test('map height fills the axis and keeps every score in order', () => {
  expect(mapHeight(0)).toBe(0)
  expect(mapHeight(1)).toBe(1)

  for (const [i, score] of scores.slice(1).entries())
    expect(mapHeight(score)).toBeGreaterThan(mapHeight(scores[i]!))

  // The lowest simulated users (about 0.34) sit near the bottom edge.
  expect(mapHeight(0.34)).toBeLessThan(0.07)
  // The middle line falls between the "several sectors" and "broadly" levels.
  expect(mapHeight(0.5)).toBeLessThan(0.5)
  expect(mapHeight(0.75)).toBeGreaterThan(0.5)
})

test('a tapped height converts back to the score drawn there', () => {
  for (const score of scores)
    expect(scoreAtMapHeight(mapHeight(score))).toBeCloseTo(score, 6)
})

test('points stay on the map', () => {
  expect([mapHeight(-1), mapHeight(2)]).toEqual([0, 1])

  for (const height of [-1, 0, 1, 2]) {
    expect(scoreAtMapHeight(height)).toBeGreaterThanOrEqual(0)
    expect(scoreAtMapHeight(height)).toBeLessThanOrEqual(1)
  }
})
