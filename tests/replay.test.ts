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

test('遭遇回放从种子重演，分支不包含未来遭遇，终点核对行为时长和神经状态', () => {
  const w = createWorld(42)
  stepWorld(w, 4400)
  const first = w.history.events.find(e => e.kind === 'bite' || e.kind === 'kill')!
  assert.ok(first)
  const plan = replayPlan(w)
  const replay = beginReplay(plan)
  advanceReplay(replay, plan, first.tick - 1)
  verifyReplay(w, replay)
  assert.ok(replay.history.events.every(e => e.tick < first.tick))
  advanceReplay(replay, plan, first.tick)
  verifyReplay(w, replay)
  const event = replay.history.events.find(e => e.kind === first.kind && e.id === first.id && e.target === first.target)!
  assert.ok(event)
  event.gain = first.gain! + 1
  assert.throws(() => verifyReplay(w, replay), /不符/)
  event.gain = first.gain
  advanceReplay(replay, plan, w.tick)
  verifyReplay(w, replay)
  assert.ok(serializeWorld(w) === serializeWorld(replay))
  const c = replay.creatures[0]
  const stats = replay.history.lives[c.id].combat!
  stats.chaseTicks++
  assert.throws(() => verifyReplay(w, replay), /不符/)
  stats.chaseTicks--
  c.social.pain = 1 - c.social.pain
  assert.throws(() => verifyReplay(w, replay), /不符/)
})
