import type { Life } from './history.ts'
import type { Creature, World } from './index.ts'
import { bearing as relativeBearing, cosine, sine } from './angles.ts'

// A parallel pathway modulates the inherited foraging circuit. Each neuron
// has its own weights on the same sensory features, including two products
// that permit direction-dependent responses to size and exposed jaws.
export const SOCIAL_SCALE = 256
export const SOCIAL_BOUND = 4 * SOCIAL_SCALE
export const SOCIAL_INPUTS = ['相对方位', '方位 × 张颚', '方位 × 体差', '前向', '接近度', '体型差', '能量差', '朝向我', '张颚', '护盾', '接近速度', '痛觉', '饥饿', '食物近度']
export const SOCIAL_OUTPUTS = ['转向', '发力', '关注', '张颚', '防御']
const channels = ['bearing','bearingJaw','bearingSize','front','near','size','energy','facing','jaw','guard','closing','pain','hunger','food','bias']
export const SOCIAL_COLUMNS = ['turn','drive','focus','bite','guard'].flatMap(out => channels.map(key => out + '_' + key))
export const SOCIAL_FAN = SOCIAL_INPUTS.length + 1
export const SOCIAL_COUNT = SOCIAL_COLUMNS.length
export const COOLDOWN = 18
export const BEHAVIORS = ['idle','chase','flee','guard','bite'] as const
export type Behavior = typeof BEHAVIORS[number]
export const BEHAVIOR_LABELS = { idle: '巡游', chase: '追逐', flee: '逃逸', guard: '防御', bite: '咬击' }
export interface CombatStats {
  bites: number; kills: number; blocks: number
  chaseTicks: number; fleeTicks: number; guardTicks: number
  killer: number | null
}
export function emptyCombat(): CombatStats {
  return { bites: 0, kills: 0, blocks: 0, chaseTicks: 0, fleeTicks: 0, guardTicks: 0, killer: null }
}
export interface SocialGenes {
  jaw: number
  armor: number
  weights: number[]
}
export interface Social {
  genes: SocialGenes
  target: number | null
  inputs: number[] // signed Q10
  turn: number // signed [-1,1]
  drive: number // signed [-1,1]
  focus: number // [0,1]
  bite: number // [0,1]
  guard: number // [0,1]
  pain: number // [0,1]
  cooldown: number // integer 0..COOLDOWN
  trend: number // integer -30..30
  behavior: Behavior
}
export function newSocial(genes: SocialGenes): Social {
  return { genes, target: null, inputs: Array(SOCIAL_INPUTS.length).fill(0), turn: 0, drive: 0,
    focus: 0, bite: 0, guard: 0, pain: 0, cooldown: 0, trend: 0, behavior: 'idle' }
}

export function socialGenes(seed: number, id: number, parent?: SocialGenes, strength = 1): SocialGenes {
  let state = (seed ^ Math.imul(id, 0xb5297a4d) ^ 0x71ca0527) >>> 0
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
  const jitter = (m: number) => (random() * 2 - 1) * m
  const limit = (n: number) => Math.max(-SOCIAL_BOUND, Math.min(SOCIAL_BOUND, Math.round(n))) || 0
  const unit = (x: number) => Math.max(0, Math.min(1, Math.round(x * 1000) / 1000))
  if (parent) {
    const alter = (x: number) => unit(x + jitter(.09) * strength)
    return {
      jaw: alter(parent.jaw), armor: alter(parent.armor),
      weights: parent.weights.map(n => random() < .18 ? limit(n + jitter(42) * strength) : n),
    }
  }
  // Continuous, heritable variation in the starting reflexes. No immutable
  // role or family code. Every coefficient below can subsequently mutate.
  const jaw = unit(.1 + .85 * random()), armor = unit(.08 + .75 * random())
  const approach = jitter(1) + .75 * (jaw - .5)
  const weights: number[] = []
  function neuron(...values: number[]) {
    for (const v of values) weights.push(limit((v + jitter(.065)) * SOCIAL_SCALE))
  }
  // bearing, bearing x open jaw, bearing x size advantage, front, near,
  // size advantage, relative energy, gaze, jaw, shield, closing, pain, hunger, food, bias
  neuron(3.4 * approach, -1.85, 1.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0)
  neuron(0, 0, 0, .25, .11, .05, 0, .06, .22, -.15, 0, .48, .15, -.12, .09)
  neuron(0, 0, 0, .18, .62, .08, 0, .08, .44, -.16, .12, .45, .22, -.48, .25 * Math.abs(approach))
  neuron(0, 0, 0, .3, .43, .31, .22, -.09, -.28, -.24, .03, -.14, .33, -.21, .8 * jaw - .60)
  neuron(0, 0, 0, -.04, .17, -.25, -.14, .19, .78, -.16, .14, .89, -.15, 0, .6 * armor - .53)
  return { jaw, armor, weights }
}

export function inherited(life: Life, since: number | null) {
  return life.parentId !== null && (since === null || life.born > since)
}

export function archivedSocial(w: World, id: number): SocialGenes | undefined {
  const { lives, socialSince } = w.history
  let life = lives[id]
  if (!life?.combat) return
  const stack: Life[] = []
  while (inherited(life, socialSince)) {
    stack.push(life)
    life = lives[life.parentId!]
  }
  let genes = socialGenes(w.seed, life.id)
  for (let i = stack.length - 1; i >= 0; i--) {
    genes = socialGenes(w.seed, stack[i].id, genes, stack[i].mutation!)
  }
  return genes
}

export function* inheritedSocial(seed: number, records: Record<number, Life>, since: number | null) {
  const lives = Object.values(records)
  const lastChild = new Map<number, number>()
  for (const l of lives) if (inherited(l, since)) lastChild.set(l.parentId!, l.id)
  const parents = new Map<number, SocialGenes>()
  for (const life of lives) {
    if (!life.combat) continue
    const parent = inherited(life, since) ? parents.get(life.parentId!) : undefined
    if (inherited(life, since) && !parent) throw new Error('存档缺少亲代遭遇记录。')
    const genes = socialGenes(seed, life.id, parent, life.mutation ?? 1)
    if (lastChild.get(life.parentId!) === life.id) parents.delete(life.parentId!)
    if (lastChild.has(life.id)) parents.set(life.id, genes)
    yield { life, genes }
  }
}

export function radialSpeed(c: Creature, dx: number, dy: number) {
  const sn = sine(c.angle), cs = cosine(c.angle)
  return (dx * cs + dy * sn) * c.body.forward + (dy * cs - dx * sn) * c.body.lateral
}

/** A bite flashes for five ticks. During that flash the next neural
 * decision may already have selected another neighbour. */
export function behaviorTarget(w: World, c: Creature) {
  if (c.social.behavior !== 'bite') return c.social.target
  const { events } = w.history
  for (let i = events.length - 1; i >= 0 && events[i].tick > w.tick - 5; i--) {
    const e = events[i]
    if (e.id === c.id && e.target !== undefined) return e.target
  }
  return null
}

export function features(c: Creature, other: Creature, food: number) {
  const x = other.x - c.x, y = other.y - c.y
  const distance = Math.sqrt(x * x + y * y)
  const dx = x / (distance || 1), dy = y / (distance || 1)
  const angle = relativeBearing(y, x, c.angle)
  const bearing = angle / Math.PI
  const facing = -dx * cosine(other.angle) - dy * sine(other.angle)
  const size = (c.genome.size - other.genome.size) * 2
  const jaw = other.social.bite
  return [
    bearing, bearing * jaw, bearing * size, cosine(angle), 1 - distance / c.genome.sense,
    size, (c.energy - other.energy) / 70, facing, jaw, other.social.guard,
    (radialSpeed(c, dx, dy) - radialSpeed(other, dx, dy)) / 100,
    c.social.pain, 1 - c.energy / 100, food,
  ]
}
