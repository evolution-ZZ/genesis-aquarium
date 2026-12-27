import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cosine, sine } from '../src/sim/angles.ts'
import { assayCPU, COLS, ROWS, ROUNDS, stimuli, TRIALS } from '../src/sim/assay.ts'
import {
  FAN_IN, HIDDEN, INPUTS, IN_STRIDE, OUT_STRIDE, READOUT, UNIT, WEIGHT, WEIGHTS,
  inferCPU, newBrain, prepareBatch, weightsAtBirth,
} from '../src/sim/brain.ts'
import { createWorld, stepAccelerated, stepWorld } from '../src/sim/index.ts'
import { serializeWorld } from '../src/archive.ts'

test('每只生物有独立的权重、记忆、观测和动作，子代不复制亲代活动状态', () => {
  const world = createWorld()
  const brains = world.creatures.map(c => c.brain)
  for (const key of ['weights', 'inputs', 'memory', 'action'] as const) {
    assert.equal(new Set(brains.map(b => b[key])).size, brains.length)
  }
  assert.equal(new Set(brains.map(b => b.weights.join(','))).size, brains.length)
  assert.equal(brains[0].weights.length, WEIGHTS)
  stepWorld(world)
  assert.ok(brains.every(b => b.memory.some(x => x !== 0)))
  const same = weightsAtBirth(world.seed, 101, brains[0].weights, 0)
  assert.deepEqual(same, brains[0].weights)
  assert.notEqual(same, brains[0].weights)
  assert.notDeepEqual(weightsAtBirth(world.seed, 101, same, 1), same)
  assert.deepEqual(newBrain(same).memory, Array(HIDDEN).fill(0))
})

test('强制相反的网络输出会改变转向、速度，单个体改动不会写入邻居脑状态', () => {
  const a = createWorld(3)
  const b = createWorld(3)
  for (const [w, dir] of [[a, 1], [b, -1]] as const) {
    w.creatures[0].social.genes.weights.fill(0)
    const weights = w.creatures[0].brain.weights.fill(0)
    weights[READOUT + HIDDEN] = dir * WEIGHT
    weights[READOUT + 2 * HIDDEN + 1] = dir * WEIGHT
    stepWorld(w)
  }
  assert.deepEqual(a.creatures[0].brain.action, [UNIT, UNIT])
  assert.deepEqual(b.creatures[0].brain.action, [-UNIT, -UNIT])
  assert.ok(a.creatures[0].angle > b.creatures[0].angle)
  assert.ok(a.creatures[0].speed > b.creatures[0].speed)
  assert.deepEqual(a.creatures.slice(1), b.creatures.slice(1))
})

test('相同观测但不同循环记忆会产生不同输出，饱和且负数向零截断', () => {
  const w = createWorld(8)
  w.creatures.length = 2
  for (const c of w.creatures) {
    const { weights } = c.brain
    weights.fill(0)
    weights[INPUTS] = WEIGHT / 2
    weights[READOUT] = WEIGHT
    weights[FAN_IN * 2 - 1] = WEIGHT * 4
    c.brain.memory[0] = c.id === 1 ? 7 : -7
  }
  const out = inferCPU(prepareBatch(w.creatures, []))
  assert.equal(out[HIDDEN], 3)
  assert.equal(out[OUT_STRIDE + HIDDEN], -3)
  assert.equal(out[1], UNIT)
})

test('异步批处理与同步结果相同，设备中断后不丢步，取消时不提交半步状态', async () => {
  const cpu = createWorld(221)
  const asyncWorld = createWorld(221)
  let calls = 0, failures = 0
  for (const count of [1, 2, 7, 8, 300, 2000]) {
    stepWorld(cpu, count)
    const done = await stepAccelerated(asyncWorld, count, {
      async predict(batch) {
        if (++calls === 200) throw new Error('device lost')
        return inferCPU(batch)
      },
    }, undefined, () => failures++)
    assert.equal(count, done)
    assert.equal(serializeWorld(cpu) === serializeWorld(asyncWorld), true)
  }
  assert.equal(failures, 1)
  const before = createWorld()
  const pending = createWorld()
  let revision = true
  const advanced = await stepAccelerated(pending, 3, {
    async predict(batch) { revision = false; return inferCPU(batch) },
  }, () => revision)
  assert.equal(advanced, 0)
  assert.deepEqual(pending, before)
  await stepAccelerated(pending, 3, { async predict() { return new Int32Array(2) } }, undefined, () => failures++)
  stepWorld(before, 3)
  assert.deepEqual(pending, before)
  assert.equal(failures, 2)
})

test('感知实验等同于各组从零记忆独立推理十次，且没有副作用', () => {
  const w = createWorld(99)
  const before = serializeWorld(w)
  const weights = w.creatures[3].brain.weights
  const results = assayCPU(weights)
  assert.equal(results.length, TRIALS * 2)
  for (const [x, y] of [[0, 0], [COLS - 1, ROWS - 1], [180, 50], [12, 74], [259, 78]]) {
    const data = new Int32Array(IN_STRIDE)
    data.set(weights)
    data.set([stimuli[x], stimuli[x + COLS], UNIT * .5, 0, 0, stimuli[COLS * 2 + y], UNIT * .75, 0], WEIGHTS)
    const pos = (COLS * y + x) * 2
    for (let n = 0; n < ROUNDS; n++) {
      const out = inferCPU({ count: 1, data })
      data.set(out.subarray(0, HIDDEN), WEIGHTS + INPUTS)
      if (n === ROUNDS - 1) assert.deepEqual(out.slice(HIDDEN, HIDDEN + 2), results.slice(pos, pos + 2))
    }
  }
  assert.equal(serializeWorld(w) === before, true)
})

test('固定多项式在仿真角度范围内保持数值精度', () => {
  for (let i = -30000; i <= 30000; i += 11) {
    const a = i * Math.PI / 7
    assert.ok(Math.abs(sine(a) - Math.sin(a)) < 4e-12)
    assert.ok(Math.abs(cosine(a) - Math.cos(a)) < 4e-12)
  }
})
