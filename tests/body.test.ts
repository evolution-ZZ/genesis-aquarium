import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseWorld, serializeWorld } from '../src/archive.ts'
import { poseOf } from '../src/render/animals.ts'
import { MAX_SWIM, MAX_YAW, moveBody, spine } from '../src/sim/body.ts'
import {
  applyBatch, HIDDEN, inferCPU, MOTOR_OUT, OUT_STRIDE, prepareBatch, READOUT, SOCIAL_OUT, UNIT, WEIGHT,
} from '../src/sim/brain.ts'
import {
  archivedShape, archivedWeights, configure, inheritedBodies, type Life,
} from '../src/sim/history.ts'
import { createWorld, HEIGHT, stepWorld, WIDTH } from '../src/sim/index.ts'
import {
  bodyLength, CROWN, LINK_TRAITS, MAX_JOINTS, MAX_RATE, MIN_JOINTS,
  MOTOR_BOUND, MOTOR_COUNT, MOTOR_FAN, MOTOR_SCALE, shapeAtBirth,
} from '../src/sim/morphology.ts'
import { csvRows, timeline } from '../src/sim/records.ts'
import { replayPlan } from '../src/sim/replay.ts'
import { separate } from '../src/sim/spatial.ts'
import { swimTrials } from '../src/sim/trials.ts'

test('复制不共享关节和权重，连续高变异可增减体节，参数保持有界', () => {
  let shape = shapeAtBirth(17, 1)
  const same = shapeAtBirth(17, 2, shape, 0)
  assert.deepEqual(shape, same)
  assert.notEqual(shape.links[0], same.links[0])
  assert.notEqual(shape.links[1].motor, same.links[1].motor)
  const lengths = new Set<number>()
  for (let id = 2; id < 1800; id++) {
    const child = shapeAtBirth(17, id, shape, 3)
    assert.ok(Math.abs(shape.links.length - child.links.length) <= 1)
    shape = child
    lengths.add(shape.links.length)
    assert.ok(shape.crown >= CROWN.min && shape.crown <= CROWN.max)
    for (const link of shape.links) {
      for (const key of Object.keys(LINK_TRAITS) as (keyof typeof LINK_TRAITS)[]) {
        assert.ok(link[key] >= LINK_TRAITS[key].min && link[key] <= LINK_TRAITS[key].max)
      }
      assert.equal(link.motor.length, MOTOR_COUNT)
      assert.ok(link.motor.every(n => Number.isInteger(n) && Math.abs(n) <= MOTOR_BOUND))
    }
  }
  assert.equal(Math.min(...lengths), MIN_JOINTS)
  assert.equal(Math.max(...lengths), MAX_JOINTS)
  assert.equal(lengths.size, MAX_JOINTS - MIN_JOINTS + 1)
})

test('运动神经元只激励对应的肌肉，反馈来自真实关节角和角速度，填充区全为零', () => {
  const { creatures } = createWorld()
  for (const c of creatures) for (const link of c.shape.links) link.motor.fill(0)
  const c = creatures[0], link = c.shape.links[0], joint = c.body.joints[0]
  link.motor[4] = MOTOR_SCALE
  link.motor[MOTOR_FAN + 5] = -MOTOR_SCALE
  joint.bend = link.limit / 2
  joint.rate = -MAX_RATE / 4
  const batch = prepareBatch(creatures, [])
  const out = inferCPU(batch)
  applyBatch(creatures, batch, out)
  assert.equal(joint.exciteL, .5)
  assert.equal(joint.exciteR, .25)
  assert.equal(joint.left, 0)
  for (let i = 0; i < creatures.length; i++) {
    assert.ok(out.subarray(i * OUT_STRIDE + MOTOR_OUT + (i ? 0 : 2), i * OUT_STRIDE + SOCIAL_OUT).every(v => !v))
  }
  moveBody(c)
  assert.ok(joint.left > joint.right && joint.left < .5 && joint.right > 0)
})

test('单凭中枢指令无法平移或旋转，锁定或切断肌肉后静止，耗能不同', () => {
  const world = createWorld()
  const c = world.creatures[0]
  const { x, y, angle } = c
  c.brain.weights.fill(0)
  c.brain.weights[READOUT + HIDDEN] = WEIGHT
  c.brain.weights[c.brain.weights.length - 1] = WEIGHT
  for (const link of c.shape.links) link.motor.fill(0)
  for (let n = 0; n < 90; n++) {
    const batch = prepareBatch([c], [])
    applyBatch([c], batch, inferCPU(batch))
    moveBody(c)
  }
  assert.deepEqual(c.brain.action, [UNIT, UNIT])
  assert.deepEqual([c.x, c.y, c.angle, c.speed], [x, y, angle, 0])
  const [free, locked, silent] = swimTrials(world, 39)
  assert.ok(free.reached && free.distance > 40)
  assert.equal(locked.distance, 0)
  assert.equal(silent.distance, 0)
  assert.ok(locked.work > silent.work && locked.used > silent.used)
  assert.equal(silent.work, 0)
})

test('同一姿态用于渲染和墙面接触，刚体节长不随弯曲而改变', () => {
  const world = createWorld(737)
  configure(world, { mutation: 3 })
  for (let k = 0; k < 50; k++) {
    stepWorld(world, 53)
    for (const c of world.creatures) {
      assert.ok(c.speed <= MAX_SWIM && Math.abs(c.body.yaw) <= MAX_YAW)
      assert.equal(c.body.joints.length, c.shape.links.length)
      const physical = spine(c), drawn = poseOf(c)
      for (const [i, j] of c.body.joints.entries()) {
        assert.ok(Math.abs(j.bend) <= c.shape.links[i].limit && Math.abs(j.rate) <= MAX_RATE)
        assert.ok(j.left >= 0 && j.left <= 1 && j.right >= 0 && j.right <= 1)
        const p = physical[i], q = physical[i + 1], r = drawn[i]
        assert.ok(Math.abs(Math.hypot(p.x - q.x, p.y - q.y) - c.shape.links[i].length * c.genome.size) < 1e-9)
        const x = (r.endX * Math.cos(c.angle) - r.endY * Math.sin(c.angle)) * c.genome.size
        const y = (r.endY * Math.cos(c.angle) + r.endX * Math.sin(c.angle)) * c.genome.size
        assert.ok(Math.hypot(c.x + x - q.x, c.y + y - q.y) < 1e-9)
      }
    }
  }
  for (const c of world.creatures) {
    c.x = c.id % 2 ? 0 : WIDTH
    c.y = c.id % 3 ? 0 : HEIGHT
    separate([c])
    for (const p of spine(c)) assert.ok(p.x >= 0 && p.y >= 0 && p.x <= WIDTH && p.y <= HEIGHT)
  }
})

test('尾部与另一只的头部接触会分离，等量反向位移保持两者中点不变', () => {
  const [a,b] = createWorld().creatures
  a.x = 800
  a.y = 450
  a.angle = b.angle = 0
  const tip = spine(a).at(-1)!
  b.x = tip.x
  b.y = tip.y + 1
  const sumX = a.x + b.x, sumY = a.y + b.y
  assert.ok(a.x - b.x > 20)
  separate([a,b])
  assert.ok(b.y > tip.y + 1 && a.y < 450)
  assert.ok(Math.abs(sumX - a.x - b.x) + Math.abs(sumY - a.y - b.y) < 1e-10)
})

test('五分钟样本能重建已故祖先和变节子代，亲子交换试验可重复且不修改世界', () => {
  const w = createWorld(42)
  stepWorld(w, 9000)
  const json = serializeWorld(w)
  const { lives, motionSince } = w.history
  const shapes = [...inheritedBodies(w.seed, lives, motionSince)]
  assert.equal(shapes.length, w.births + 50)
  let jointCount = 0
  for (const { life, shape } of shapes) {
    jointCount += shape.links.length
    assert.equal(life.segments, shape.links.length + 1)
    assert.equal(life.length, bodyLength(shape, life.genome.size))
    assert.deepEqual(shape, archivedShape(w, life.id))
    if (life.died === null) assert.deepEqual(shape, w.creatures.find(c => c.id === life.id)?.shape)
  }
  const rows = [...csvRows(w, 'motion')]
  assert.equal(rows.length, jointCount + 1)
  assert.ok(rows.every(s => s.split(',').length === 11 + MOTOR_COUNT))
  const edits = timeline(w.history).filter(e => e.kind === 'morph')
  assert.ok(edits.some(e => e.id === 191 && e.value === 1))
  assert.ok(edits.some(e => e.value === -1))
  assert.equal(lives[191].parentId, 167)
  assert.equal(lives[191].died, null)
  const runs = swimTrials(w, 191, 60)
  assert.deepEqual(runs.map(t => t.tick), [68, 28, 182, 51, 240, 240])
  assert.deepEqual(runs, swimTrials(parseWorld(json), 191, 60))
  const past = swimTrials(w, 55, 135)
  assert.notEqual(lives[55].died, null)
  assert.deepEqual(past.map(t => t.reached), [true, false, false, true, false, false])
  assert.throws(() => swimTrials(w, 1, NaN))
  assert.throws(() => swimTrials(w, 99999))
  assert.ok(json === serializeWorld(w))
})

test('零变异子代准确复制形态、节律、两级网络，交换前后轨迹相同', () => {
  const w = createWorld(179)
  configure(w, {mutation: 0})
  stepWorld(w, 2200)
  assert.ok(w.births > 0)
  for (const l of Object.values(w.history.lives)) if (l.parentId) {
    assert.deepEqual(l.genome, w.history.lives[l.parentId].genome)
    assert.deepEqual(archivedShape(w, l.id), archivedShape(w, l.parentId))
    assert.deepEqual(archivedWeights(w, l.id), archivedWeights(w, l.parentId))
  }
  const [original, nerves, body, parent] = swimTrials(w, 51)
  for (const other of [nerves, body, parent]) assert.deepEqual(other.path, original.path)
})

test('V0.2 迁移保留中枢与历史，仅给存活者初始化身体，此后的子代正常遗传', () => {
  const original = createWorld(89)
  stepWorld(original, 3755)
  const old = JSON.parse(serializeWorld(original))
  old.version = 2
  delete old.world.history.motionSince
  delete old.world.history.socialSince
  old.world.history.events = old.world.history.events.filter(({kind}: {kind: string}) =>
    !['kill', 'bite', 'block'].includes(kind))
  for (const life of Object.values(old.world.history.lives) as Partial<Life>[]) {
    delete life.segments
    delete life.length
    delete life.combat
  }
  for (const sample of old.world.history.samples) {
    for (const key of ['meanSegments', 'meanLength', 'meanSwim', 'meanEffort']) delete sample[key]
  }
  for (const c of old.world.creatures) {
    c.speed = Math.min(c.speed, c.genome.speed)
    delete c.shape
    delete c.body
    delete c.social
  }
  const w = parseWorld(JSON.stringify(old))
  assert.equal(w.history.motionSince, w.tick)
  assert.equal(w.history.migrated, false)
  assert.ok(w.history.samples.every(s => s.meanSegments === null))
  const dead = Object.values(w.history.lives).find(l => l.died !== null)!
  assert.equal(archivedShape(w, dead.id), undefined)
  assert.throws(() => swimTrials(w, dead.id), /分节记录/)
  assert.throws(() => replayPlan(w), /旧运动模型/)
  assert.deepEqual(w.creatures.map(c => c.brain), original.creatures.map(c => c.brain))
  for (const c of w.creatures) assert.deepEqual(c.shape, shapeAtBirth(w.seed, c.id))
  const next = w.nextCreatureId
  stepWorld(w, 2400)
  assert.ok(w.nextCreatureId > next)
  const saved = serializeWorld(w)
  assert.ok(serializeWorld(parseWorld(saved)) === saved)
  assert.equal(swimTrials(w, next).length, 6)
})
