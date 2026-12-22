/**
 * Where a scale-of-transformation score is drawn on the worldview map.
 *
 * Almost nobody expects little change from AI, so drawing scores linearly left
 * the bottom third of the map empty. This display-only curve is close to
 * linear above `knee` and eases into the bottom edge below it, so low scores
 * bunch near the edge but keep their order. Scores, ranges, distances and
 * every number shown stay on the original 0–1 scale.
 */
const knee = 0.35
const softness = 0.06

const curve = (score: number) =>
  softness * Math.log1p(Math.exp((score - knee) / softness))

const floor = curve(0)
const span = curve(1) - floor
const clamp = (value: number) => Math.min(1, Math.max(0, value))

/** Height on the map, from 0 (bottom edge) to 1 (top edge). */
export const mapHeight = (score: number) =>
  clamp((curve(clamp(score)) - floor) / span)

/** The score drawn at a height: the inverse of `mapHeight`. */
export const scoreAtMapHeight = (height: number) =>
  clamp(
    knee +
      softness * Math.log(Math.expm1((floor + clamp(height) * span) / softness))
  )
