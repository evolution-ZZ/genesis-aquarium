import { sine, cosine } from './angles.ts'
import type { Creature, Food } from './index.ts'
import { HEIGHT, MAX_ENERGY, WIDTH } from './parameters.ts'
import { createGrid, nearbyFood } from './spatial.ts'
import { MAX_JOINTS, MAX_RATE, MOTOR_COUNT, MOTOR_FAN, MOTOR_SCALE } from './morphology.ts'

export const INPUT_NAMES = ['食物方位', '食物朝向', '食物接近度', '边界方位', '边界接近度', '自身能量', '游速比例', '内部节律']
export const INPUTS = INPUT_NAMES.length
export const HIDDEN = 6
export const OUTPUTS = 2
export const BRAIN_PERIOD = 3 // one decision per three physics ticks
export const UNIT = 1024 // Q10 signals
export const WEIGHT = 256 // Q8 weights
export const MAX_WEIGHT = 5 * WEIGHT
export const FAN_IN = INPUTS + HIDDEN + 1
export const READOUT = HIDDEN * FAN_IN
export const WEIGHTS = READOUT + OUTPUTS * (HIDDEN + 1)
export const MOTOR_START = WEIGHTS + INPUTS + HIDDEN
export const MOTOR_STRIDE = MOTOR_COUNT + 4
export const MOTOR_OUT = HIDDEN + OUTPUTS
export const IN_STRIDE = MOTOR_START + MAX_JOINTS * MOTOR_STRIDE
export const OUT_STRIDE = MOTOR_OUT + MAX_JOINTS * 2

export interface Brain {
  weights: number[]
  inputs: number[]
  memory: number[]
  action: number[]
}

export interface Batch {
  count: number
  data: Int32Array<ArrayBuffer>
}

export interface InferenceEngine {
  predict(batch: Batch): Promise<Int32Array>
}

const clip = (x: number, max: number) => Math.max(-max, Math.min(max, x))
const signal = (x: number) => Math.round(clip(x, 1) * UNIT) || 0

// Birth-specific noise never consumes the world's food/position RNG. This
// also lets us reconstruct a dead ancestor's weights from its birth record.
export function weightsAtBirth(seed: number, id: number, parent?: number[], strength = 1): number[] {
  let state = ((seed ^ Math.imul(id, 0x85ebca6b)) + 0x9e3779b9) >>> 0
  const random = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return state / 0x100000000
  }
  if (parent) {
    if (strength === 0) return parent.slice()
    return parent.map(w => {
      if (random() >= .13) return w
      return clip(w + Math.round((random() * 2 - 1) * WEIGHT * .09 * strength), MAX_WEIGHT)
    })
  }

  // A weak inherited reflex prior. Only these initial weights encode a
  // directional preference. Afterwards every connection can drift.
  const genes = Array.from({ length: WEIGHTS }, () => Math.round((random() - .5) * 17) || 0)
  function gain(row: number, column: number, weight: number) {
    const idx = row < HIDDEN ? row * FAN_IN + column : READOUT + (row - HIDDEN) * (HIDDEN + 1) + column
    genes[idx] = Math.round(weight * WEIGHT * (.91 + random() * .18))
  }
  gain(0, 0, 3.6)
  gain(1, 1, .93)
  gain(2, 2, .9)
  gain(3, 3, 3.9)
  gain(4, 7, .66)
  gain(5, 5, .67)
  gain(5, 6, -.52)
  gain(5, 4, -.53)
  for (let h = 0; h < HIDDEN; h++) gain(h, INPUTS + h, [.09, .12, .18, .13, .28, .34][h])
  gain(6, 0, 1.48)
  gain(6, 3, 1.08)
  gain(6, 4, .18 + .12 * random())
  gain(7, 1, .94)
  gain(7, 2, .1)
  gain(7, 5, .25)
  gain(7, HIDDEN, .26)
  return genes
}

export function newBrain(weights: number[]): Brain {
  return { weights, inputs: Array(INPUTS).fill(0), memory: Array(HIDDEN).fill(0), action: [0, 0] }
}

function sense(c: Creature, f: Food | undefined, data: Int32Array, start: number) {
  const { x, y, angle, genome } = c
  const relative = (dx: number, dy: number) => {
    const diff = Math.atan2(dy, dx) - angle
    return Math.atan2(sine(diff), cosine(diff))
  }
  const food = f ? relative(f.x - x, f.y - y) : 0
  const wall = (d: number) => Math.max(0, 1 - d / 115)
  const dx = wall(x) - wall(WIDTH - x)
  const dy = wall(y) - wall(HEIGHT - y)
  const near = Math.min(1, Math.hypot(dx, dy))
  data[start] = signal(food / Math.PI)
  data[start + 1] = f ? signal(cosine(food)) : 0
  data[start + 2] = f ? signal(1 - Math.hypot(f.x - x, f.y - y) / genome.sense) : 0
  data[start + 3] = signal(relative(dx, dy) / Math.PI * near * near)
  data[start + 4] = signal(near)
  data[start + 5] = signal(c.energy / MAX_ENERGY)
  data[start + 6] = signal(c.speed / 78)
  data[start + 7] = signal(sine(c.body.phase))
}

/** Collect a snapshot without changing the world. GPU readback can safely
 * be discarded if a newer input, pause or world replacement arrives. */
export function prepareBatch(creatures: Creature[], food: Food[], reuse?: Int32Array<ArrayBuffer>): Batch {
  const count = creatures.length
  const data = reuse && reuse.length >= count * IN_STRIDE ? reuse : new Int32Array(count * IN_STRIDE)
  const grid = createGrid(food)
  for (let i = 0; i < count; i++) {
    const c = creatures[i]
    const base = i * IN_STRIDE
    data.set(c.brain.weights, base)
    sense(c, nearbyFood(grid, c), data, base + WEIGHTS)
    data.set(c.brain.memory, base + WEIGHTS + INPUTS)
    const sn = signal(sine(c.body.phase)), cs = signal(cosine(c.body.phase))
    let pos = base + MOTOR_START
    for (let k = 0; k < c.shape.links.length; k++) {
      const link = c.shape.links[k], joint = c.body.joints[k]
      data.set(link.motor, pos)
      data[pos + MOTOR_COUNT] = sn
      data[pos + MOTOR_COUNT + 1] = cs
      data[pos + MOTOR_COUNT + 2] = signal(joint.bend / link.limit)
      data[pos + MOTOR_COUNT + 3] = signal(joint.rate / MAX_RATE)
      pos += MOTOR_STRIDE
    }
    data.fill(0, pos, base + IN_STRIDE)
  }
  return { data, count }
}

// Clipped linear activation. The absolute largest dot product is
// 15 * 1280 * 1024, safely within signed 32-bit for both JS and WGSL.
export function inferCPU({ count, data }: Batch, out: Int32Array = new Int32Array(count * OUT_STRIDE), centralOnly = false) {
  for (let i = 0; i < count; i++) {
    let w = i * IN_STRIDE
    const input = w + WEIGHTS
    const dst = i * OUT_STRIDE
    for (let h = 0; h < HIDDEN; h++) {
      let sum = 0
      for (let j = 0; j < FAN_IN - 1; j++) sum += data[w++] * data[input + j]
      out[dst + h] = clip(Math.trunc((sum + data[w++] * UNIT) / WEIGHT), UNIT)
    }
    for (let a = 0; a < OUTPUTS; a++) {
      let sum = 0
      for (let h = 0; h < HIDDEN; h++) sum += data[w++] * out[dst + h]
      out[dst + HIDDEN + a] = clip(Math.trunc((sum + data[w++] * UNIT) / WEIGHT), UNIT)
    }
    if (centralOnly) continue
    for (let j = 0; j < MAX_JOINTS; j++) {
      const start = i * IN_STRIDE + MOTOR_START + j * MOTOR_STRIDE
      for (let side = 0; side < 2; side++) {
        const row = start + side * MOTOR_FAN
        let sum = data[row] * out[dst + HIDDEN] + data[row + 1] * out[dst + HIDDEN + 1]
        for (let k = 0; k < 4; k++) sum += data[row + 2 + k] * data[start + MOTOR_COUNT + k]
        out[dst + MOTOR_OUT + 2 * j + side] = Math.min(UNIT, Math.max(0,
          Math.trunc((sum + data[row + MOTOR_FAN - 1] * UNIT) / MOTOR_SCALE)))
      }
    }
  }
  return out
}

export function applyBatch(creatures: Creature[], batch: Batch, out: Int32Array) {
  for (let i = 0; i < creatures.length; i++) {
    const brain = creatures[i].brain
    const start = i * IN_STRIDE + WEIGHTS
    for (let j = 0; j < INPUTS; j++) brain.inputs[j] = batch.data[start + j]
    for (let h = 0; h < HIDDEN; h++) brain.memory[h] = out[i * OUT_STRIDE + h]
    for (let a = 0; a < OUTPUTS; a++) brain.action[a] = out[i * OUT_STRIDE + HIDDEN + a]
    for (let j = 0; j < creatures[i].body.joints.length; j++) {
      const joint = creatures[i].body.joints[j]
      const read = i * OUT_STRIDE + MOTOR_OUT + j * 2
      joint.exciteL = out[read] / UNIT
      joint.exciteR = out[read + 1] / UNIT
    }
  }
}
