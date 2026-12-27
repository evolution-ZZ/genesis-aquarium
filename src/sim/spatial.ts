import type { Creature, Food } from './index.ts'
import { HEIGHT, MAX_CREATURES, WIDTH } from './parameters.ts'
import { HEAD_LENGTH, MAX_JOINTS } from './morphology.ts'
import { sine, cosine } from './angles.ts'

// Each point belongs to a single cell. Rebuild the index
// per tick so snapshots never depend on mutable caches outside the world.
const CELL = 104
const KEY_STRIDE = 1024
type Point = { x: number; y: number }
type Grid<T> = Map<number, T[]>

export function createGrid<T extends Point>(points: T[]): Grid<T> {
  const grid: Grid<T> = new Map()
  for (const f of points) {
    const key = Math.floor(f.y / CELL) * KEY_STRIDE + Math.floor(f.x / CELL)
    const bucket = grid.get(key)
    if (bucket) bucket.push(f)
    else grid.set(key, [f])
  }
  return grid
}

export function nearby<T extends Point>(grid: Grid<T>, c: Creature, r: number, visit: (point: T) => void): void {
  const minX = Math.floor((c.x - r) / CELL)
  const maxX = Math.floor((c.x + r) / CELL)
  const minY = Math.floor((c.y - r) / CELL)
  const maxY = Math.floor((c.y + r) / CELL)
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const bucket = grid.get(y * KEY_STRIDE + x)
      if (!bucket) continue
      for (const point of bucket) visit(point)
    }
  }
}

export function nearbyFood(grid: Grid<Food>, c: Creature, consumed?: Set<number>): Food | undefined {
  const r = c.genome.sense
  let best: Food | undefined
  let bestDistance = r * r
  nearby(grid, c, r, f => {
    const distance = (f.x - c.x) ** 2 + (f.y - c.y) ** 2
    if (distance <= bestDistance && !consumed?.has(f.id)) {
      bestDistance = distance
      best = f
    }
  })
  return best
}

// One collision disc for the head and one at each link centre. The fins
// contribute to drag but can pass over one another. Store only temporary
// offsets here, so replay and interleaved experiments cannot share state.
const STRIDE = MAX_JOINTS + 1
const xx = new Float64Array(MAX_CREATURES * STRIDE)
const yy = new Float64Array(MAX_CREATURES * STRIDE)
const radii = new Float64Array(MAX_CREATURES * STRIDE)
const minX = new Float64Array(MAX_CREATURES), minY = new Float64Array(MAX_CREATURES)
const maxX = new Float64Array(MAX_CREATURES), maxY = new Float64Array(MAX_CREATURES)

function outline(c: Creature, index: number) {
  const { shape, body, genome } = c
  const size = genome.size
  let angle = c.angle
  const start = index * STRIDE
  const head = Math.max(HEAD_LENGTH / 2, shape.crown) * size
  minX[index] = minY[index] = -head
  maxX[index] = maxY[index] = head
  radii[start] = head
  let x = -HEAD_LENGTH / 2 * size * cosine(angle), y = -HEAD_LENGTH / 2 * size * sine(angle)
  for (let i = 0; i < shape.links.length; i++) {
    const id = start + 1 + i, link = shape.links[i]
    angle -= body.joints[i].bend
    const dx = -.5 * link.length * size * cosine(angle)
    const dy = -.5 * link.length * size * sine(angle)
    xx[id] = x + dx
    yy[id] = y + dy
    const radius = radii[id] = Math.max(link.depth, .49 * link.length) * size
    x += dx * 2
    y += dy * 2
    minX[index] = Math.min(minX[index], xx[id] - radius, x)
    maxX[index] = Math.max(maxX[index], xx[id] + radius, x)
    minY[index] = Math.min(minY[index], yy[id] - radius, y)
    maxY[index] = Math.max(maxY[index], yy[id] + radius, y)
  }
}

/** Translate two rigid chains symmetrically along their deepest contact.
 * Applying every adjacent contact separately would over-push long tails. */
function project(a: Creature, b: Creature, ia: number, ib: number) {
  const dx = a.x - b.x, dy = a.y - b.y
  if (dx > maxX[ib] - minX[ia] || dx < minX[ib] - maxX[ia] ||
      dy > maxY[ib] - minY[ia] || dy < minY[ib] - maxY[ia]) return
  let deepest = 0, px = 0, py = 0
  const endA = ia * STRIDE + a.shape.links.length
  const endB = ib * STRIDE + b.shape.links.length
  for (let i = ia * STRIDE; i <= endA; i++) {
    for (let j = ib * STRIDE; j <= endB; j++) {
      const x = dx + xx[i] - xx[j], y = dy + yy[i] - yy[j]
      const dsq = x * x + y * y, r = radii[i] + radii[j]
      if (dsq >= r * r) continue
      const distance = Math.sqrt(dsq), overlap = r - distance
      if (overlap <= deepest) continue
      deepest = overlap
      const shift = .27 * overlap
      px = distance ? x * shift / distance : shift
      py = distance ? y * shift / distance : 0
    }
  }
  a.x += px
  a.y += py
  b.x -= px
  b.y -= py
}

export function separate(creatures: Creature[]): void {
  for (let i = 0; i < creatures.length; i++) {
    const c = creatures[i]
    outline(c, i)
    for (let k = 0; k < i; k++) project(c, creatures[k], i, k)
  }
  for (let i = 0; i < creatures.length; i++) {
    const c = creatures[i]
    c.x = Math.max(2 - minX[i], Math.min(WIDTH - 2 - maxX[i], c.x))
    c.y = Math.max(2 - minY[i], Math.min(HEIGHT - 2 - maxY[i], c.y))
  }
}
