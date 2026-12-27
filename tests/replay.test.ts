import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseWorld, serializeWorld } from '../src/archive.ts'
import { addFood, createWorld, stepWorld } from '../src/sim/index.ts'
import { configure } from '../src/sim/history.ts'
import { beginReplay, advanceReplay, replayPlan, verifyReplay } from '../src/sim/replay.ts'

test('回放按原顺序重现同一步的多次投喂、调光及变异调整，保留完整记忆和可分支存档', () => {
  const w = createWorld(108)
  configure(w, { light: 0 })
  configure(w, { light: 1 })
  addFood(w, 100, 7, 5)
  const snapshots = new Map<number, string>([[0, serializeWorld(w)]])
  for (const tick of [1, 15, 673, 674, 1000, 1341, 3107, 4500, 6528]) {
    stepWorld(w, tick - w.tick)
    if (tick === 673) {
      addFood(w, 900, 200)
      configure(w, { mutation: 2 })
      addFood(w, 200, 700, 600)
      configure(w, { light: 1.6 })
    }
    if (tick === 1341) configure(w, { light: .55, mutation: .15 })
    if (tick === 6528) addFood(w, 1500, 750)
    snapshots.set(tick, serializeWorld(w))
  }
  const source = parseWorld(serializeWorld(w))
  const plan = replayPlan(source)
  const playback = beginReplay(plan)
  for (const [tick, expected] of snapshots) {
    advanceReplay(playback, plan, tick)
    verifyReplay(source, playback)
    assert.equal(serializeWorld(playback) === expected, true, 'tick ' + tick)
  }
  assert.throws(() => advanceReplay(playback, plan, w.tick - 1), /范围/)
  assert.throws(() => advanceReplay(playback, plan, w.tick + 1), /范围/)
  configure(playback, { light: 2 })
  stepWorld(playback, 10)
  assert.deepEqual(source, w)
  assert.deepEqual(parseWorld(serializeWorld(playback)), playback)
})

test('回放拒绝旧档或与历史不符的轨迹', () => {
  const w = createWorld(17)
  stepWorld(w, 3600)
  const plan = replayPlan(w)
  const past = beginReplay(plan)
  advanceReplay(past, plan, 3000)
  verifyReplay(w, past)
  past.history.lives[1].genome.speed++
  assert.throws(() => verifyReplay(w, past), /不符/)
  w.history.migrated = true
  assert.throws(() => replayPlan(w), /V0.1/)
})
