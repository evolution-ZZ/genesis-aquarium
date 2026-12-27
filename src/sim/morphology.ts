import { cosine, sine } from './angles.ts'

// A body consists of one rigid sensor head and 2–7 hinged swimming links.
// The first six motor inputs are followed by a bias in each motor row.
export const MIN_JOINTS = 2
export const MAX_JOINTS = 7
export const MOTOR_INPUTS = ['转向', '发力', '节律 S', '节律 C', '关节角', '角速度', '偏置']
export const MOTOR_FAN = MOTOR_INPUTS.length
export const MOTOR_COUNT = 2 * MOTOR_FAN
export const MAX_RATE = 18
export const HEAD_LENGTH = 14
export const MOTOR_SCALE = 256
export const MOTOR_BOUND = MOTOR_SCALE * 3

export interface Link {
  length: number
  depth: number
  fin: number
  force: number
  stiffness: number
  limit: number
  motor: number[]
}

export interface Morphology {
  crown: number
  links: Link[]
}

export const LINK_TRAITS = {
  length: { min: 5, max: 13, change: .44 },
  depth: { min: 1.6, max: 8, change: .27 },
  fin: { min: .4, max: 15, change: .68 },
  force: { min: .48, max: 1.62, change: .055 },
  stiffness: { min: .55, max: 1.65, change: .055 },
  limit: { min: .38, max: 1.07, change: .037 },
} as const

export const CROWN = { min: 3.6, max: 9.2, change: .25 }
export function bodyLength(shape: Morphology, size: number) {
  return size * shape.links.reduce((s, j) => s + j.length, HEAD_LENGTH)
}

export function cloneShape(shape: Morphology): Morphology {
  return { crown: shape.crown, links: shape.links.map(j => ({ ...j, motor: j.motor.slice() })) }
}

function bound(value: number, trait: { min: number; max: number }) {
  return Math.min(trait.max, Math.max(trait.min, Math.round(value * 1000) / 1000))
}
function motorWeight(n: number) {
  return Math.max(-MOTOR_BOUND, Math.min(MOTOR_BOUND, Math.round(n))) || 0
}

export function shapeAtBirth(seed: number, id: number, parent?: Morphology, mutation = 1): Morphology {
  let state = (Math.imul(id, 0x9e3779b1) ^ seed ^ 0x3b9aca07) >>> 0
  const noise = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 0x100000000
  }
  const jitter = (n: number) => n * (noise() * 2 - 1)
  if (parent) {
    const shape = cloneShape(parent)
    if (!mutation) return shape
    const { links } = shape
    const event = noise()
    if (event < .035 * mutation && links.length > MIN_JOINTS) {
      links.pop()
    } else if (event >= .035 * mutation && event < .07 * mutation && links.length < MAX_JOINTS) {
      // A duplicated terminal segment inherits its own antagonist pair.
      // Rotate its two oscillator connections so the travelling wave can
      // continue, leaving all upstream nerves and mechanics intact.
      const last = links.at(-1)!
      const motor = last.motor.slice()
      const delay = 1.2 + jitter(.25)
      for (const k of [2, MOTOR_FAN + 2]) {
        const a = motor[k], b = motor[k + 1]
        motor[k] = motorWeight(a * cosine(delay) + b * sine(delay))
        motor[k + 1] = motorWeight(b * cosine(delay) - a * sine(delay))
      }
      links.push({ ...last, motor })
    }
    shape.crown = bound(shape.crown + jitter(CROWN.change) * mutation, CROWN)
    for (const link of links) {
      for (const key of Object.keys(LINK_TRAITS) as (keyof typeof LINK_TRAITS)[]) {
        const trait = LINK_TRAITS[key]
        if (noise() < .55) link[key] = bound(link[key] + jitter(trait.change) * mutation, trait)
      }
      link.motor = link.motor.map(n => noise() < .15 ? motorWeight(n + jitter(18) * mutation) : n)
    }
    return shape
  }

  const count = 3 + Math.floor(noise() * 4)
  const crown = bound(6 + jitter(1.65), CROWN)
  const phase = 1.24 + jitter(.18)
  const aspect = jitter(1.1)
  const wing = noise()
  const links: Link[] = []
  for (let k = 0; k < count; k++) {
    const u = k / (count - 1)
    const a = phase * k + jitter(.07)
    const amplitude = .88 + .22 * u + jitter(.045)
    // Per-joint steering is independent of chain length. Inverse-length
    // gains saturated both ends of the gait on short bodies.
    const steering = .64 - .16 * u
    const motor: number[] = []
    for (const side of [-1, 1]) {
      const row = [side * steering, .22, side * amplitude * cosine(a),
        -side * amplitude * sine(a), -.05 * side, -.08 * side, .055]
      for (const weight of row) motor.push(motorWeight((weight + jitter(.025)) * MOTOR_SCALE))
    }
    links.push({
      length: bound(8.8 + aspect + jitter(.95), LINK_TRAITS.length),
      depth: bound(crown * (.98 - .58 * u) + jitter(.5), LINK_TRAITS.depth),
      fin: bound(k === count - 1 ? 6.7 + jitter(2.3) :
        1.5 + wing * 9.5 * (1 - u) + jitter(1.1), LINK_TRAITS.fin),
      force: bound(1 + jitter(.11), LINK_TRAITS.force),
      stiffness: bound(1.02 + jitter(.12), LINK_TRAITS.stiffness),
      limit: bound(.65 + .16 * u + jitter(.055), LINK_TRAITS.limit),
      motor,
    })
  }
  return { crown, links }
}
