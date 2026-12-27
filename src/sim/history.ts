import { emptyCombat, type CombatStats } from './social.ts'
import type { Creature, Genome, World } from './index.ts'
import { FAMILY_COUNT, SETTING_MAX, TICKS_PER_SECOND } from './parameters.ts'
import { weightsAtBirth } from './brain.ts'
import { bodyLength, shapeAtBirth, type Morphology } from './morphology.ts'

export interface Life {
  id: number
  parentId: number | null
  generation: number
  family: number
  born: number
  died: number | null
  meals: number
  genome: Genome
  /** Null means the individual died before the V0.3 mechanics upgrade. */
  segments: number | null
  length: number | null
  /** null for founders and V0.1 survivors initialized at migration. */
  mutation: number | null
  combat: CombatStats | null
}

export interface Sample {
  tick: number
  population: number
  food: number
  births: number
  deaths: number
  maxGeneration: number
  meanEnergy: number
  meanSize: number
  meanSpeed: number
  meanSense: number
  meanSegments: number | null
  meanLength: number | null
  meanSwim: number | null
  meanEffort: number | null
  families: number[]
  chasing: number | null
  fleeing: number | null
  guarding: number | null
}

export const KINDS = ['start', 'upgrade', 'generation', 'lost', 'extinct', 'feed', 'light', 'mutation', 'bite', 'kill', 'block'] as const
export type EventKind = typeof KINDS[number]

export interface EventRecord {
  tick: number
  kind: EventKind
  value: number
  id?: number
  x?: number
  y?: number
  target?: number
  gain?: number
}

export interface History {
  start: number
  migrated: boolean
  motionSince: number | null
  socialSince: number | null
  peakGeneration: number
  lives: Record<number, Life>
  events: EventRecord[]
  cadence: number
  samples: Sample[]
}

export function birthRecord(c: Creature, tick: number, mutation: number | null): Life {
  return {
    id: c.id, parentId: c.parentId, generation: c.generation, family: c.family,
    born: tick - c.age, died: null, meals: 0, genome: { ...c.genome },
    segments: c.shape.links.length + 1, length: bodyLength(c.shape, c.genome.size), mutation, combat: emptyCombat(),
  }
}

export function summarize(w: Pick<World, 'tick' | 'creatures' | 'food' | 'births' | 'deaths'>): Sample {
  const population = w.creatures.length
  const families: number[] = Array(FAMILY_COUNT).fill(0)
  let energy = 0, size = 0, speed = 0, sense = 0, maxGeneration = 0
  let chasing = 0, fleeing = 0, guarding = 0
  let segments = 0, length = 0, swim = 0, effort = 0
  for (const c of w.creatures) {
    families[c.family]++
    if (c.social.behavior === 'chase') chasing++
    if (c.social.behavior === 'flee') fleeing++
    if (c.social.behavior === 'guard') guarding++
    energy += c.energy
    size += c.genome.size
    speed += c.genome.speed
    sense += c.genome.sense
    segments += 1 + c.shape.links.length
    length += bodyLength(c.shape, c.genome.size)
    swim += c.speed
    effort += c.body.effort
    maxGeneration = Math.max(maxGeneration, c.generation)
  }
  const mean = (n: number) => population ? Math.round(n / population * 10000) / 10000 : 0
  return {
    tick: w.tick, population, food: w.food.length, births: w.births, deaths: w.deaths,
    maxGeneration, meanEnergy: mean(energy), meanSize: mean(size),
    meanSpeed: mean(speed), meanSense: mean(sense),
    meanSegments: mean(segments), meanLength: mean(length), meanSwim: mean(swim), meanEffort: mean(effort), families, chasing, fleeing, guarding,
  }
}

export function startHistory(w: Omit<World, 'history'>, migrated: boolean): History {
  const sample = summarize(w)
  const lives: Record<number, Life> = {}
  for (const c of w.creatures) lives[c.id] = birthRecord(c, w.tick, null)
  return {
    start: w.tick, migrated, motionSince: migrated ? w.tick : null, socialSince: migrated ? w.tick : null, peakGeneration: sample.maxGeneration, lives,
    events: [{ tick: w.tick, kind: migrated ? 'upgrade' : 'start', value: sample.population }],
    cadence: TICKS_PER_SECOND, samples: [sample],
  }
}

export function recordBirth(w: World, c: Creature) {
  const h = w.history
  h.lives[c.id] = birthRecord(c, w.tick, w.settings.mutation)
  if (c.generation > h.peakGeneration) {
    h.peakGeneration = c.generation
    h.events.push({ tick: w.tick, kind: 'generation', value: c.generation, id: c.id })
  }
}

export function configure(w: World, changes: Partial<World['settings']>) {
  for (const kind of ['light', 'mutation'] as const) {
    const value = changes[kind]
    if (value === undefined || value === w.settings[kind]) continue
    if (!Number.isFinite(value) || value < 0 || value > SETTING_MAX[kind]) throw new RangeError('环境设置超出范围')
    w.settings[kind] = value
    const last = w.history.events.at(-1)
    if (last?.tick === w.tick && last.kind === kind) last.value = value
    else w.history.events.push({ tick: w.tick, kind, value })
  }
}

export const MAX_SAMPLES = 4096

export function recordStep(w: World, deadFamilies: number) {
  const h = w.history
  if (deadFamilies) {
    for (const c of w.creatures) deadFamilies &= ~(1 << c.family)
    for (let i = 0; i < FAMILY_COUNT; i++) {
      if (deadFamilies & (1 << i)) h.events.push({ tick: w.tick, kind: 'lost', value: i })
    }
    if (!w.creatures.length) h.events.push({ tick: w.tick, kind: 'extinct', value: 0 })
  }
  if ((w.tick - h.start) % h.cadence !== 0) return
  h.samples.push(summarize(w))
  // Bound the trend series, never thin life records or milestones.
  if (h.samples.length > MAX_SAMPLES) {
    h.samples = h.samples.filter((_, i) => i % 2 === 0)
    h.cadence *= 2
  }
}

export function ancestors(h: History, id: number) {
  const result: Life[] = []
  let life = h.lives[id]
  while (life?.parentId && h.lives[life.parentId]) {
    life = h.lives[life.parentId]
    result.push(life)
  }
  return result.reverse()
}

/** Reconstruct inherited weights iteratively. An upgraded V0.1 survivor
 * starts a new neural ancestry even when its biological parent is known. */
export function archivedWeights(w: World, id: number): number[] {
  const stack: Life[] = []
  let life = w.history.lives[id]
  while (life && life.mutation !== null) {
    stack.push(life)
    life = w.history.lives[life.parentId!]
  }
  if (!life) throw new Error('该个体没有已知的神经网络记录。')
  let result = weightsAtBirth(w.seed, life.id)
  for (let i = stack.length - 1; i >= 0; i--) {
    const c = stack[i]
    result = weightsAtBirth(w.seed, c.id, result, c.mutation!)
  }
  return result
}

export function inheritsBody(life: Life, motionSince: number | null) {
  return life.parentId !== null && (motionSince === null || life.born > motionSince)
}

/** Body and peripheral nerves share the same mutation event. V0.2
 * survivors receive their own starting body at the time of conversion. */
export function archivedShape(w: World, id: number): Morphology | undefined {
  const { lives, motionSince } = w.history
  let life = lives[id]
  if (!life || life.segments === null) return
  const stack: Life[] = []
  while (inheritsBody(life, motionSince)) {
    stack.push(life)
    life = lives[life.parentId!]
  }
  let result = shapeAtBirth(w.seed, life.id)
  for (let i = stack.length - 1; i >= 0; i--) {
    result = shapeAtBirth(w.seed, stack[i].id, result, stack[i].mutation!)
  }
  return result
}

export function* inheritedBodies(seed: number, records: History['lives'], motionSince: number | null) {
  const lives = Object.values(records)
  const lastChild = new Map<number, number>()
  for (const l of lives) if (inheritsBody(l, motionSince)) lastChild.set(l.parentId!, l.id)
  const parents = new Map<number, Morphology>()
  for (const life of lives) {
    if (life.segments === null) continue
    const inherit = inheritsBody(life, motionSince)
    const parent = inherit ? parents.get(life.parentId!) : undefined
    if (inherit && !parent) throw new Error('族谱缺少亲代身体。')
    const shape = shapeAtBirth(seed, life.id, parent, life.mutation ?? 1)
    if (lastChild.get(life.parentId!) === life.id) parents.delete(life.parentId!)
    if (lastChild.has(life.id)) parents.set(life.id, shape)
    yield { life, shape }
  }
}

/** Recover the whole population in one pass in birth order. A parent can
 * be released as soon as its last recorded child has inherited the genes. */
export function* inheritedNetworks(seed: number, records: History['lives']) {
  const lives = Object.values(records)
  const lastChild = new Map<number, number>()
  for (const l of lives) if (l.mutation !== null) lastChild.set(l.parentId!, l.id)
  const parents = new Map<number, number[]>()
  for (const life of lives) {
    const parent = life.mutation === null ? undefined : parents.get(life.parentId!)
    if (life.mutation !== null && !parent) throw new Error('族谱缺少亲代网络。')
    const weights = weightsAtBirth(seed, life.id, parent, life.mutation ?? 1)
    if (lastChild.get(life.parentId!) === life.id) parents.delete(life.parentId!)
    if (lastChild.has(life.id)) parents.set(life.id, weights)
    yield { life, weights }
  }
}

export function familyIndex(h: History) {
  const lives = Object.values(h.lives)
  const children = new Map<number, number[]>()
  const descendants = new Map<number, number>()
  const survivors = new Map<number, number>()
  // Numeric ids are birth ordered. Reduce from the leaves to the founders.
  for (let i = lives.length - 1; i >= 0; i--) {
    const { parentId, id, died } = lives[i]
    if (!parentId || !h.lives[parentId]) continue
    if (!children.has(parentId)) children.set(parentId, [])
    children.get(parentId)!.push(id)
    descendants.set(parentId, (descendants.get(parentId) ?? 0) + 1 + (descendants.get(id) ?? 0))
    survivors.set(parentId, (survivors.get(parentId) ?? 0) + (died === null ? 1 : 0) + (survivors.get(id) ?? 0))
  }
  return { lives, children, descendants, survivors }
}
