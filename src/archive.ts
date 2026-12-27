import {
  HEIGHT, INITIAL_CREATURES, INITIAL_FOOD, MAX_CREATURES, MAX_ENERGY, MAX_FOOD,
  WIDTH, FAMILY_COUNT, SETTING_MAX, TRAITS, TICKS_PER_SECOND,
  type Creature, type Food, type Genome, type World,
} from './sim/index.ts'
import { HIDDEN, INPUTS, MAX_WEIGHT, newBrain, OUTPUTS, UNIT, WEIGHTS, weightsAtBirth } from './sim/brain.ts'
import { inheritedBodies, inheritedNetworks, KINDS, MAX_SAMPLES, startHistory, type EventKind, type EventRecord, type History, type Sample } from './sim/history.ts'
import { MAX_SWIM, MAX_YAW, newBody, type Body } from './sim/body.ts'
import {
  CROWN, LINK_TRAITS, MAX_JOINTS, MAX_RATE, MIN_JOINTS, MOTOR_BOUND, MOTOR_COUNT,
  bodyLength, shapeAtBirth, type Morphology,
} from './sim/morphology.ts'

export const MAX_ARCHIVE_MIB = 128
export const MAX_ARCHIVE_BYTES = MAX_ARCHIVE_MIB * 1024 * 1024
const FORMAT = 'genesis-world'
const VERSION = 3
const UINT32_MAX = 0xffff_ffff

function sizeCheck(text: string) {
  // Most snapshots consist entirely of ASCII numbers and field names.
  if (text.length > MAX_ARCHIVE_BYTES ||
    (text.length > MAX_ARCHIVE_BYTES / 3 && new TextEncoder().encode(text).length > MAX_ARCHIVE_BYTES)) {
    throw new Error(`存档超过 ${MAX_ARCHIVE_MIB} MiB，请先导出历史记录。`)
  }
}

export function serializeWorld(world: World): string {
  const text = JSON.stringify({ format: FORMAT, version: VERSION, world })
  sizeCheck(text)
  return text
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('存档数据缺失、超出范围或相互矛盾，无法恢复世界。')
}

function record(value: unknown): Record<string, unknown> {
  check(typeof value === 'object' && value !== null && !Array.isArray(value))
  return value as Record<string, unknown>
}

function numeric(value: unknown, min: number, max: number): number {
  check(typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max)
  return value
}

function integer(value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  check(Number.isSafeInteger(value))
  return numeric(value, min, max)
}

function vector(value: unknown, n: number, min: number, max: number): number[] {
  check(Array.isArray(value) && value.length === n)
  return value.map(v => integer(v, min, max))
}

function traits(value: unknown): Genome {
  const g = record(value)
  return {
    size: numeric(g.size, TRAITS.size.min, TRAITS.size.max),
    speed: numeric(g.speed, TRAITS.speed.min, TRAITS.speed.max),
    sense: numeric(g.sense, TRAITS.sense.min, TRAITS.sense.max),
  }
}

function readBrain(value: unknown) {
  const b = record(value)
  return {
    weights: vector(b.weights, WEIGHTS, -MAX_WEIGHT, MAX_WEIGHT),
    inputs: vector(b.inputs, INPUTS, -UNIT, UNIT),
    memory: vector(b.memory, HIDDEN, -UNIT, UNIT),
    action: vector(b.action, OUTPUTS, -UNIT, UNIT),
  }
}

function readShape(value: unknown): Morphology {
  const s = record(value)
  check(Array.isArray(s.links) && s.links.length >= MIN_JOINTS && s.links.length <= MAX_JOINTS)
  const links = s.links.map(value => {
    const link = record(value)
    const gene = (key: keyof typeof LINK_TRAITS) => numeric(link[key], LINK_TRAITS[key].min, LINK_TRAITS[key].max)
    return {
      length: gene('length'), depth: gene('depth'), fin: gene('fin'),
      force: gene('force'), stiffness: gene('stiffness'), limit: gene('limit'),
      motor: vector(link.motor, MOTOR_COUNT, -MOTOR_BOUND, MOTOR_BOUND),
    }
  })
  return { crown: numeric(s.crown, CROWN.min, CROWN.max), links }
}

function readBody(value: unknown, shape: Morphology): Body {
  const body = record(value)
  check(Array.isArray(body.joints) && body.joints.length === shape.links.length)
  const joints = body.joints.map((value, i) => {
    const j = record(value)
    const limit = shape.links[i].limit
    return {
      bend: numeric(j.bend, -limit, limit), rate: numeric(j.rate, -MAX_RATE, MAX_RATE),
      left: numeric(j.left, 0, 1), right: numeric(j.right, 0, 1),
      exciteL: numeric(j.exciteL, 0, 1), exciteR: numeric(j.exciteR, 0, 1),
    }
  })
  return {
    phase: numeric(body.phase, 0, Math.PI * 2),
    forward: numeric(body.forward, -MAX_SWIM, MAX_SWIM),
    lateral: numeric(body.lateral, -MAX_SWIM, MAX_SWIM),
    yaw: numeric(body.yaw, -MAX_YAW, MAX_YAW), effort: numeric(body.effort, 0, 50), joints,
  }
}

// Preserve iteration order: it affects which creature gets a contested particle.
function readEntities<T extends Food>(
  values: unknown, limit: number, nextId: number,
  decode: (row: Record<string, unknown>, position: Food) => T,
): T[] {
  check(Array.isArray(values) && values.length <= limit)
  let previous = 0
  return values.map(value => {
    const row = record(value)
    const id = integer(row.id, previous + 1, nextId - 1)
    previous = id
    return decode(row, { id, x: numeric(row.x, 0, WIDTH), y: numeric(row.y, 0, HEIGHT) })
  })
}

type Base = Omit<World, 'history'>

function sampleAt(value: unknown, tick: number, w: Base, motionSince: number | null, v2: boolean): Sample {
  const s = record(value)
  const population = integer(s.population, 0, MAX_CREATURES)
  const births = integer(s.births, 0, w.births)
  const deaths = integer(s.deaths, 0, w.deaths)
  const families = vector(s.families, FAMILY_COUNT, 0, MAX_CREATURES)
  check(tick <= w.tick && s.tick === tick && population === INITIAL_CREATURES + births - deaths)
  check(families.reduce((a, b) => a + b) === population)
  const unavailable = v2 || (motionSince !== null && tick <= motionSince && s.meanSegments === null)
  return {
    tick, population, food: integer(s.food, 0, MAX_FOOD), births, deaths,
    maxGeneration: integer(s.maxGeneration, population ? 1 : 0, population ? births + 1 : 0),
    meanEnergy: numeric(s.meanEnergy, 0, MAX_ENERGY),
    meanSize: numeric(s.meanSize, 0, TRAITS.size.max),
    meanSpeed: numeric(s.meanSpeed, 0, TRAITS.speed.max),
    meanSense: numeric(s.meanSense, 0, TRAITS.sense.max),
    meanSegments: unavailable ? null : numeric(s.meanSegments, 0, MAX_JOINTS + 1),
    meanLength: unavailable ? null : numeric(s.meanLength, 0, 132),
    meanSwim: unavailable ? null : numeric(s.meanSwim, 0, MAX_SWIM),
    meanEffort: unavailable ? null : numeric(s.meanEffort, 0, 50), families,
  }
}

function readHistory(value: unknown, w: Base, v2: boolean): History {
  const h = record(value)
  const start = integer(h.start, 0, w.tick)
  const migrated = h.migrated
  const motionSince = v2 ? w.tick : h.motionSince === null ? null : integer(h.motionSince, start, w.tick)
  check(!migrated || motionSince !== null)
  check(typeof migrated === 'boolean' && (migrated || start === 0))
  const cadence = integer(h.cadence, TICKS_PER_SECOND)
  check(Number.isInteger(Math.log2(cadence / TICKS_PER_SECOND)))
  check(Array.isArray(h.samples) && h.samples.length <= MAX_SAMPLES)
  check(h.samples.length === Math.floor((w.tick - start) / cadence) + 1)
  const samples = h.samples.map((s, i) => sampleAt(s, start + i * cadence, w, motionSince, v2))
  const first = samples[0]
  if (!migrated) check(first.births === 0 && first.deaths === 0)
  const lives: History['lives'] = {}
  const initialLastId = INITIAL_CREATURES + first.births
  let count = 0, living = 0, peakGeneration = 0, lastBirth = start
  for (const [key, raw] of Object.entries(record(h.lives))) {
    const l = record(raw)
    const id = integer(l.id, 1, w.nextCreatureId - 1)
    check(key === String(id))
    const family = integer(l.family, 0, FAMILY_COUNT - 1)
    const generation = integer(l.generation, 1, w.births + 1)
    const parentId = l.parentId === null ? null : integer(l.parentId, 1, id - 1)
    check((id <= INITIAL_CREATURES) === (parentId === null) && (generation === 1) === (parentId === null))
    const born = integer(l.born, 0, w.tick)
    const died = l.died === null ? null : integer(l.died, Math.max(born, start) + 1, w.tick)
    const meals = integer(l.meals, 0, (died ?? w.tick) - Math.max(born, start))
    const mutation = l.mutation === null ? null : numeric(l.mutation, 0, SETTING_MAX.mutation)
    const parent = parentId && lives[parentId]
    if (id <= initialLastId) {
      check(born <= start && mutation === null)
    } else {
      check(id === count + first.deaths + 1 && born > start && born >= lastBirth && parent && mutation !== null)
      lastBirth = born
    }
    if (parent) {
      check(parent.generation + 1 === generation && parent.family === family &&
        parent.born < born && (parent.died === null || parent.died > born))
    }
    const genome = traits(l.genome)
    const absent = motionSince !== null && died !== null && died <= motionSince
    const initial = v2 && !absent ? shapeAtBirth(w.seed, id) : undefined
    if (absent && !v2) check(l.segments === null && l.length === null)
    const segments = absent ? null : initial ? initial.links.length + 1 : integer(l.segments, MIN_JOINTS + 1, MAX_JOINTS + 1)
    const length = absent ? null : initial ? bodyLength(initial, genome.size) : numeric(l.length, 1, 132)
    lives[id] = { id, parentId, generation, family, born, died, meals, genome, segments, length, mutation }
    if (died === null) living++
    peakGeneration = Math.max(peakGeneration, generation)
    count++
  }
  check(h.peakGeneration === peakGeneration && living === w.creatures.length)
  check(count + first.deaths === w.nextCreatureId - 1)
  // A weight edit with a legal numeric value is still inconsistent if the
  // same animal would reconstruct differently after its death.
  let nextLiving = 0
  for (const { life, weights } of inheritedNetworks(w.seed, lives)) {
    if (life.died !== null) continue
    const c = w.creatures[nextLiving++]
    check(c.id === life.id && weights.every((weight, i) => weight === c.brain.weights[i]))
  }
  nextLiving = 0
  for (const { life, shape } of inheritedBodies(w.seed, lives, motionSince)) {
    check(life.segments === shape.links.length + 1 && life.length === bodyLength(shape, life.genome.size))
    if (life.died === null) check(JSON.stringify(shape) === JSON.stringify(w.creatures[nextLiving++].shape))
  }
  for (const c of w.creatures) {
    const l = lives[c.id]
    check(l && l.died === null && l.born === w.tick - c.age && l.parentId === c.parentId &&
      l.generation === c.generation && l.family === c.family && l.genome.size === c.genome.size &&
      l.genome.speed === c.genome.speed && l.genome.sense === c.genome.sense)
  }
  check(Array.isArray(h.events) && h.events.length > 0)
  let previous = start
  const events = h.events.map((raw, i): EventRecord => {
    const e = record(raw)
    const tick = integer(e.tick, previous, w.tick)
    previous = tick
    const kind = e.kind as EventKind
    check(KINDS.includes(kind))
    if (!i) check(tick === start && kind === (migrated ? 'upgrade' : 'start') && e.value === first.population)
    else check(kind !== 'start' && kind !== 'upgrade')
    if (kind === 'generation') {
      const id = integer(e.id, 1, w.nextCreatureId - 1)
      check(lives[id]?.born === tick && lives[id].generation === e.value)
      return { tick, kind, value: lives[id].generation, id }
    }
    if (kind === 'feed') return {
      tick, kind, value: integer(e.value, 1, MAX_FOOD),
      x: numeric(e.x, 0, WIDTH), y: numeric(e.y, 0, HEIGHT),
    }
    if (kind === 'light' || kind === 'mutation') return { tick, kind, value: numeric(e.value, 0, SETTING_MAX[kind]) }
    const max = kind === 'lost' ? FAMILY_COUNT - 1 : kind === 'extinct' ? 0 : MAX_CREATURES
    return { tick, kind, value: integer(e.value, 0, max) }
  })
  return { start, migrated, motionSince, peakGeneration, lives, events, cadence, samples }
}

/** Never merge untrusted data into a live simulation. V1 survivors have no
 * past weights or life log, so migration establishes an explicit boundary. */
export function parseWorld(text: string): World {
  sizeCheck(text)
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('无法读取 JSON，请检查存档是否完整。')
  }
  const archive = record(data)
  if (archive.format !== FORMAT) throw new Error('请选择由创生导出的世界存档。')
  const legacy = archive.version === 1
  const v2 = archive.version === 2
  if (!legacy && !v2 && archive.version !== VERSION) throw new Error('当前版本不支持此存档格式。')
  const w = record(archive.world)
  const settings = record(w.settings)
  const seed = integer(w.seed, 0, UINT32_MAX)
  const tick = integer(w.tick)
  const births = integer(w.births)
  const deaths = integer(w.deaths)
  const nextCreatureId = integer(w.nextCreatureId, 1)
  const nextFoodId = integer(w.nextFoodId, INITIAL_FOOD + 1)
  check(nextCreatureId === INITIAL_CREATURES + births + 1)
  const lightCarry = numeric(w.lightCarry, 0, 1)
  check(lightCarry < 1)

  const creatures = readEntities<Creature>(w.creatures, MAX_CREATURES, nextCreatureId, (c, pos) => {
    const genome = traits(c.genome)
    const founder = pos.id <= INITIAL_CREATURES
    if (founder) check(c.parentId === null)
    const speed = numeric(c.speed, 0, legacy || v2 ? genome.speed : MAX_SWIM)
    const shape = legacy || v2 ? shapeAtBirth(seed, pos.id) : readShape(c.shape)
    const body = legacy || v2 ? newBody(shape, pos.id) : readBody(c.body, shape)
    if (legacy || v2) body.forward = speed
    check(Math.abs(Math.hypot(body.forward, body.lateral) - speed) < 1e-8)
    return {
      id: pos.id, family: integer(c.family, 0, FAMILY_COUNT - 1),
      x: pos.x, y: pos.y,
      angle: numeric(c.angle, -Number.MAX_VALUE, Number.MAX_VALUE),
      speed,
      energy: numeric(c.energy, Number.MIN_VALUE, MAX_ENERGY),
      age: integer(c.age, 0, tick),
      generation: founder ? integer(c.generation, 1, 1) : integer(c.generation, 2, births + 1),
      parentId: founder ? null : integer(c.parentId, 1, pos.id - 1),
      genome,
      brain: legacy ? newBrain(weightsAtBirth(seed, pos.id)) : readBrain(c.brain),
      shape, body,
    }
  })
  check(creatures.length === INITIAL_CREATURES + births - deaths)
  const base = {
    seed, rng: integer(w.rng, 0, UINT32_MAX), tick, creatures,
    food: readEntities(w.food, MAX_FOOD, nextFoodId, (_, pos) => pos),
    births, deaths, nextCreatureId, nextFoodId, lightCarry,
    settings: {
      light: numeric(settings.light, 0, SETTING_MAX.light),
      mutation: numeric(settings.mutation, 0, SETTING_MAX.mutation),
    },
  }
  return { ...base, history: legacy ? startHistory(base, true) : readHistory(w.history, base, v2) }
}
