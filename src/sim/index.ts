import { sine, cosine } from './angles.ts'
import { createGrid, nearbyFood, separate } from './spatial.ts'
import {
  DEFAULT_SETTINGS, FAMILY_COUNT, TRAITS, WIDTH, HEIGHT, TICKS_PER_SECOND,
  MAX_ENERGY, MAX_FOOD, MAX_CREATURES, INITIAL_CREATURES, INITIAL_FOOD,
} from './parameters.ts'
import {
  newBrain, weightsAtBirth, BRAIN_PERIOD, UNIT, prepareBatch, inferCPU, applyBatch,
  IN_STRIDE, OUT_STRIDE, MOTOR_OUT, SOCIAL_OUT, type Brain, type InferenceEngine,
} from './brain.ts'
import { recordBirth, recordStep, startHistory, type History } from './history.ts'
import { metabolicRate, moveBody, newBody, type Body } from './body.ts'
import { newSocial, socialGenes, type Social } from './social.ts'
import { encounters } from './encounters.ts'
import { shapeAtBirth, type Morphology } from './morphology.ts'

export * from './parameters.ts'

const DT = 1 / TICKS_PER_SECOND
const TAU = 2 * Math.PI
const FOOD_ENERGY = 8
const LIGHT_INPUT = 28 // food particles per second in an empty tank
const BIRTH_THRESHOLD = 92
const BIRTH_COST = 10

export interface Genome {
  size: number
  speed: number
  sense: number
}

export interface Food {
  id: number
  x: number
  y: number
}

export interface Creature {
  id: number
  family: number
  x: number
  y: number
  angle: number
  speed: number
  energy: number
  age: number
  generation: number
  parentId: number | null
  genome: Genome
  brain: Brain
  shape: Morphology
  body: Body
  social: Social
}

/** Everything needed to resume simulation is plain, serializable state. */
export interface World {
  seed: number
  rng: number
  tick: number
  creatures: Creature[]
  food: Food[]
  births: number
  deaths: number
  nextCreatureId: number
  nextFoodId: number
  lightCarry: number
  settings: { light: number; mutation: number }
  history: History
}

function clamp(x: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, x))
}

// Mulberry32. Neither wall time nor rendering consumes this stream.
function random(world: Pick<World, 'rng'>): number {
  world.rng = (world.rng + 0x6d2b79f5) >>> 0
  let x = world.rng
  x = Math.imul(x ^ (x >>> 15), x | 1)
  x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
  return ((x ^ (x >>> 14)) >>> 0) / 4294967296
}

function growFood(world: Pick<World, 'food' | 'nextFoodId' | 'rng'>, count: number): void {
  for (let i = 0; i < count && world.food.length < MAX_FOOD; i++) {
    world.food.push({
      id: world.nextFoodId++,
      x: 36 + random(world) * (WIDTH - 72),
      y: 36 + random(world) * (HEIGHT - 72),
    })
  }
}

/** External feeding. Scatter uniformly inside a disc, keeping edge clicks reachable. */
export function addFood(world: World, x: number, y: number, count = 12): void {
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(count)) return
  const before = world.food.length
  x = clamp(x, 0, WIDTH)
  y = clamp(y, 0, HEIGHT)
  for (let i = 0; i < Math.floor(count) && world.food.length < MAX_FOOD; i++) {
    const a = TAU * random(world)
    const r = 55 * Math.sqrt(random(world))
    world.food.push({
      id: world.nextFoodId++,
      x: clamp(x + cosine(a) * r, 36, WIDTH - 36),
      y: clamp(y + sine(a) * r, 36, HEIGHT - 36),
    })
  }
  const added = world.food.length - before
  if (added) world.history.events.push({ tick: world.tick, kind: 'feed', value: added, x, y })
}

export function createWorld(seed = 42): World {
  const world: Omit<World, 'history'> = {
    seed: seed >>> 0,
    rng: seed >>> 0,
    tick: 0,
    creatures: [],
    food: [],
    births: 0,
    deaths: 0,
    nextCreatureId: 1,
    nextFoodId: 1,
    lightCarry: 0,
    settings: { ...DEFAULT_SETTINGS },
  }
  for (let i = 0; i < INITIAL_CREATURES; i++) {
    let x = 0
    let y = 0
    for (let attempt = 0; attempt < 80; attempt++) {
      x = 78 + random(world) * (WIDTH - 156)
      y = 90 + random(world) * (HEIGHT - 180)
      if (world.creatures.every(c => (c.x - x) ** 2 + (c.y - y) ** 2 > 105 ** 2)) break
    }
    const genome: Genome = {
      size: 0.83 + random(world) * 0.37,
      speed: 44 + random(world) * 28,
      sense: 75 + random(world) * 60,
    }
    const shape = shapeAtBirth(world.seed, i + 1)
    world.creatures.push({
      id: world.nextCreatureId++,
      family: i % FAMILY_COUNT,
      x, y,
      angle: TAU * random(world),
      speed: 0,
      energy: 54 + random(world) * 30,
      age: 0,
      generation: 1,
      parentId: null,
      genome,
      brain: newBrain(weightsAtBirth(world.seed, i + 1)),
      shape, body: newBody(shape, i + 1),
      social: newSocial(socialGenes(world.seed, i + 1)),
    })
  }
  growFood(world, INITIAL_FOOD)
  return { ...world, history: startHistory(world, false) }
}

function offspring(world: World, parent: Creature): Creature {
  const mutate = (trait: keyof Genome) => {
    const { min, max, variation } = TRAITS[trait]
    const delta = (2 * random(world) - 1) * variation * world.settings.mutation
    return clamp(parent.genome[trait] + delta, min, max)
  }
  const genome: Genome = {
    size: mutate('size'),
    speed: mutate('speed'),
    sense: mutate('sense'),
  }
  const angle = parent.angle + (random(world) < 0.5 ? -1 : 1) * Math.PI / 2
  parent.energy = (parent.energy - BIRTH_COST) / 2
  world.births++
  const id = world.nextCreatureId++
  const shape = shapeAtBirth(world.seed, id, parent.shape, world.settings.mutation)
  const child = {
    id,
    family: parent.family,
    x: clamp(parent.x + 24 * cosine(angle), 16, WIDTH - 16),
    y: clamp(parent.y + 24 * sine(angle), 16, HEIGHT - 16),
    angle,
    speed: 0,
    energy: parent.energy,
    age: 0,
    generation: parent.generation + 1,
    parentId: parent.id,
    genome,
    brain: newBrain(weightsAtBirth(world.seed, id, parent.brain.weights, world.settings.mutation)),
    shape, body: newBody(shape, id),
    social: newSocial(socialGenes(world.seed, id, parent.social.genes, world.settings.mutation)),
  }
  recordBirth(world, child)
  return child
}

function physics(world: World): void {
  world.tick++
  world.lightCarry += DT * LIGHT_INPUT * world.settings.light * (1 - world.food.length / MAX_FOOD)
  const growth = Math.floor(world.lightCarry)
  growFood(world, growth)
  world.lightCarry -= growth

  const grid = createGrid(world.food)
  const consumed = new Set<number>()
  const newborns: Creature[] = []
  let deadFamilies = 0
  for (const c of world.creatures) {
    c.age++
    moveBody(c)
  }
  separate(world.creatures)
  for (const c of world.creatures) {
    const target = nearbyFood(grid, c, consumed)
    const { size } = c.genome
    c.energy -= DT * metabolicRate(c)
    if (target && (target.x - c.x) ** 2 + (target.y - c.y) ** 2 <= (13 * size) ** 2) {
      consumed.add(target.id)
      world.history.lives[c.id].meals++
      c.energy = Math.min(MAX_ENERGY, c.energy + FOOD_ENERGY * (1 - .14 * c.social.genes.jaw ** 2))
    }
  }
  encounters(world)
  for (const c of world.creatures) {
    if (c.energy <= 0) {
      world.deaths++
      world.history.lives[c.id].died = world.tick
      deadFamilies |= 1 << c.family
    } else if (c.energy >= BIRTH_THRESHOLD && c.age >= 8 * c.genome.size * TICKS_PER_SECOND
      && world.creatures.length + newborns.length < MAX_CREATURES) {
      newborns.push(offspring(world, c))
    }
  }
  if (consumed.size) world.food = world.food.filter(food => !consumed.has(food.id))
  if (newborns.length || world.creatures.some(c => c.energy <= 0)) {
    world.creatures = world.creatures.filter(c => c.energy > 0).concat(newborns)
    if (newborns.length) separate(world.creatures)
  }
  recordStep(world, deadFamilies)
}

// Only scratch storage is shared. No sensor, weight or activation survives
// between calls unless it is held by a creature in the serialized world.
const inputs = new Int32Array(MAX_CREATURES * IN_STRIDE)
const actions = new Int32Array(MAX_CREATURES * OUT_STRIDE)

export function stepWorld(world: World, count = 1): void {
  if (!Number.isSafeInteger(count) || count < 0) throw new RangeError('Expected a non-negative tick count')
  for (let i = 0; i < count; i++) {
    if (world.tick % BRAIN_PERIOD === 0 && world.creatures.length) {
      const batch = prepareBatch(world.creatures, world.food, inputs)
      applyBatch(world.creatures, batch, inferCPU(batch, actions))
    }
    physics(world)
  }
}

/** A GPU request never spans a partially committed tick. Return the number
 * actually advanced if the UI cancels the pending result. */
export async function stepAccelerated(
  world: World, count: number, engine: InferenceEngine, valid = () => true,
  onFailure: (reason: unknown) => void = () => {},
): Promise<number> {
  if (!Number.isSafeInteger(count) || count < 0) throw new RangeError('Expected a non-negative tick count')
  for (let i = 0; i < count; i++) {
    if (!valid()) return i
    if (world.tick % BRAIN_PERIOD === 0 && world.creatures.length) {
      const batch = prepareBatch(world.creatures, world.food)
      const tick = world.tick
      let out: Int32Array
      try {
        out = await engine.predict(batch)
        if (out.length !== batch.count * OUT_STRIDE || out.some((v, k) =>
          Math.abs(v) > UNIT || (k % OUT_STRIDE >= MOTOR_OUT && ![SOCIAL_OUT, SOCIAL_OUT + 1].includes(k % OUT_STRIDE) && v < 0))) {
          throw new Error('GPU 输出无效')
        }
      } catch (reason) {
        if (!valid() || world.tick !== tick) return i
        onFailure(reason)
        stepWorld(world, count - i)
        return count
      }
      if (!valid() || world.tick !== tick) return i
      applyBatch(world.creatures, batch, out)
    }
    physics(world)
  }
  return count
}
