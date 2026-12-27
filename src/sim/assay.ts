import { cosine } from './angles.ts'
import { HIDDEN, INPUTS, IN_STRIDE, OUT_STRIDE, UNIT, WEIGHTS, inferCPU } from './brain.ts'

// Hold the same local stimulus for 10 decisions starting at rest. Every
// degree of bearing × each whole energy level, independent of world RNG.
export const COLS = 361
export const ROWS = 101
export const TRIALS = COLS * ROWS
export const ROUNDS = 10

/** One compact stimulus table is shared by both backends. */
export const stimuli = new Int32Array(COLS * 2 + ROWS)
for (let x = 0; x < COLS; x++) {
  const bearing = (x - 180) / 180
  stimuli[x] = Math.round(UNIT * bearing)
  stimuli[COLS + x] = Math.round(UNIT * cosine(bearing * Math.PI))
}
for (let y = 0; y < ROWS; y++) stimuli[2 * COLS + y] = Math.round(UNIT * (100 - y) / 100)

export function assayCPU(weights: number[]) {
  if (weights.length !== WEIGHTS) throw new Error('网络参数长度无效')
  const data = new Int32Array(COLS * IN_STRIDE)
  const output = new Int32Array(COLS * OUT_STRIDE)
  const result = new Int32Array(TRIALS * 2)
  for (let x = 0; x < COLS; x++) {
    const row = x * IN_STRIDE
    data.set(weights, row)
    data[row + WEIGHTS] = stimuli[x]
    data[row + WEIGHTS + 1] = stimuli[COLS + x]
    data[row + WEIGHTS + 2] = UNIT / 2 // food at half the sensory range
    data[row + WEIGHTS + 6] = UNIT * .75
  }
  const batch = { count: COLS, data }
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const base = x * IN_STRIDE + WEIGHTS
      data[base + 5] = stimuli[2 * COLS + y]
      data.fill(0, base + INPUTS, base + INPUTS + HIDDEN)
    }
    for (let n = 0; n < ROUNDS; n++) {
      inferCPU(batch, output, true)
      for (let x = 0; x < COLS; x++) {
        const mem = x * IN_STRIDE + WEIGHTS + INPUTS
        const pos = x * OUT_STRIDE
        if (n + 1 < ROUNDS) {
          for (let h = 0; h < HIDDEN; h++) data[mem + h] = output[pos + h]
        } else {
          const k = (y * COLS + x) * 2
          result[k] = output[pos + HIDDEN]
          result[k + 1] = output[pos + HIDDEN + 1]
        }
      }
    }
  }
  return result
}
