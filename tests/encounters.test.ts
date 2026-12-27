import assert from 'node:assert/strict'
import { test } from 'node:test'
import { bearing } from '../src/sim/angles.ts'
import { applyBatch, inferCPU, prepareBatch, UNIT } from '../src/sim/brain.ts'
import { encounters, inReach } from '../src/sim/encounters.ts'
import { createWorld, stepWorld } from '../src/sim/index.ts'
import { MAX_ENERGY } from '../src/sim/parameters.ts'
import {
  archivedSocial, behaviorTarget, COOLDOWN, inheritedSocial, SOCIAL_BOUND, SOCIAL_COUNT, SOCIAL_FAN,
  SOCIAL_SCALE, socialGenes,
} from '../src/sim/social.ts'

function pair() {
  const w = createWorld(42)
  w.food = []
  w.history.events = []
  const [a, b, c] = w.creatures
  w.creatures = [a, b]
  for (const creature of [a, b, c]) {
    creature.genome.size = 1
    creature.genome.sense = 100
    creature.x = 500
    creature.y = 400
    creature.energy = 60
    creature.angle = 0
    creature.social.genes.armor = 0
    creature.social.genes.jaw = 1
  }
  b.x += 15
  b.social.genes.jaw = 0
  b.angle = Math.PI
  a.social.target = b.id
  a.social.bite = 1
  const run = () => {
    const batch = prepareBatch(w.creatures, [])
    applyBatch(w.creatures, batch, inferCPU(batch))
  }
  return { w, a, b, c, run }
}

test('感知排除自己和远处个体，读取对方上一次动作、接近速度和自己的痛觉，关注有滞后', () => {
  const { w, a, b, c, run } = pair()
  b.social.bite = .5
  b.social.guard = .75
  a.body.forward = b.body.forward = 25
  a.social.pain = .25
  c.x += 14
  w.creatures.push(c)
  const batch = prepareBatch(w.creatures, [])
  assert.equal(batch.targets![0], b.id)
  assert.equal(a.social.inputs[8], 0)
  applyBatch(w.creatures, batch, inferCPU(batch))
  assert.deepEqual(a.social.inputs.slice(8, 12), [512, 768, 512, 256])
  a.social.trend = 12
  c.x -= 5
  run()
  assert.equal(a.social.target, c.id)
  assert.equal(a.social.trend, 0)
  c.x = b.x = 601
  run()
  assert.equal(a.social.target, null)
  assert.ok(a.social.inputs.every(n => n === 0))
  assert.deepEqual([a.social.focus, a.social.bite, a.social.guard], [0, 0, 0])
})

test('新生个体正后方的亲代始终给出 +π，微小舍入差不能翻转转向信号', () => {
  // Regression from seed 42, tick 490045, using the original relative pose.
  const x = -17.753211471765013, y = 21.256794662896844, heading = -.874970265120627
  for (const offset of [0, -1e-15, 1e-15]) {
    assert.equal(bearing(y, x, heading + offset), Math.PI)
  }
  assert.ok(bearing(y, x, heading - 1e-6) < 0)
  assert.ok(bearing(y, x, heading + 1e-6) > 0)
  for (let i = -1800; i <= 1800; i++) {
    const a = i * Math.PI / 1800
    const actual = bearing(Math.sin(a), Math.cos(a), 0)
    assert.ok(Math.abs(actual - (i === -1800 ? Math.PI : a)) < 1e-14)
  }
  const { a, b, run } = pair()
  a.angle = heading
  b.x = a.x + x
  b.y = a.y + y
  run()
  assert.equal(a.social.inputs[0], UNIT)
})

test('同一邻居可引起相反转向，切断邻居神经后中枢和肌肉不再收到转向信号', () => {
  const { a, b, run } = pair()
  b.x = a.x
  b.y += 60
  a.brain.weights.fill(0)
  const weights = a.social.genes.weights.fill(0)
  const motor = a.shape.links[0].motor.fill(0)
  motor[0] = SOCIAL_SCALE
  weights[3 * SOCIAL_FAN - 1] = SOCIAL_SCALE
  for (const direction of [1, -1, 0]) {
    weights[0] = direction * SOCIAL_SCALE
    run()
    assert.equal(a.brain.action[0], direction * UNIT / 2)
    assert.equal(a.body.joints[0].exciteL > 0, direction > 0)
  }
})

test('咬击需要正面接触头部或活动体节，命中消耗能量并有冷却期', () => {
  const { w, a, b } = pair()
  b.x = a.x + 90
  encounters(w)
  b.x = a.x - 14
  b.angle = 0
  encounters(w)
  assert.equal(w.history.events.length, 0)
  b.x = a.x + 30
  assert.ok(inReach(a, b)) // 头部在颚外，躯干在颚内
  b.angle = Math.PI
  assert.ok(!inReach(a, b))
  b.x = a.x + 15
  a.energy = 20
  encounters(w)
  const hit = w.history.events[0]
  assert.equal(hit.kind, 'bite')
  assert.equal(hit.value, 40)
  assert.equal(hit.gain, 34)
  assert.ok(a.energy < 20 + hit.gain! && a.energy > 20 && b.energy === 20)
  assert.equal(b.social.pain, 1)
  for (let i = 1; i < COOLDOWN; i++) encounters(w)
  assert.equal(w.history.events.length, 1)
  encounters(w)
  assert.equal(w.history.events[1].kind, 'kill')
  assert.equal(w.history.lives[b.id].combat!.killer, a.id)
  assert.equal(b.energy, 0)
})

test('被动护甲减伤，主动防御有额外代价，格挡不产生收益，回收不超能量上限', () => {
  const { w, a, b } = pair()
  b.social.genes.armor = 1
  b.social.guard = 1
  encounters(w)
  assert.equal(w.history.events[0].kind, 'block')
  assert.equal(w.history.events[0].gain, 0)
  assert.equal(w.history.lives[b.id].combat!.blocks, 1)
  const guardCost = 60 - b.energy
  assert.ok(guardCost > 0 && b.social.pain === 0 && a.energy < 60)
  a.social.cooldown = 0
  b.social.guard = 0
  a.energy = MAX_ENERGY
  const before = b.energy
  encounters(w)
  const damage = w.history.events[1].value
  assert.ok(damage > 0 && damage < 40)
  assert.ok(before - b.energy - damage < guardCost)
  assert.equal(a.energy, MAX_ENERGY)
})

test('围攻按伤害分配有限能量，最强者唯一记功，互相致死不能靠同帧收益复活', () => {
  for (const reversed of [true, false]) {
    const { w, a, b, c } = pair()
    b.energy = 12
    c.x += 30
    c.angle = Math.PI
    c.social.target = b.id
    c.social.bite = 1
    a.social.genes.jaw = .5
    w.creatures.push(c)
    if (reversed) w.creatures.reverse()
    encounters(w)
    const events = w.history.events
    assert.equal(events.length, 2)
    assert.ok(Math.abs(events[0].value + events[1].value - 12) < 1e-9)
    assert.ok(events[0].gain! + events[1].gain! < 12)
    assert.equal(events.filter(e => e.kind === 'kill').length, 1)
    assert.equal(w.history.lives[b.id].combat!.killer, c.id)
    assert.equal(w.history.lives[c.id].combat!.kills, 1)
    assert.equal(w.history.lives[a.id].combat!.kills, 0)
  }
  const { w, a, b } = pair()
  b.social.genes.jaw = 1
  b.social.bite = 1
  b.social.target = a.id
  b.energy = a.energy = 15
  encounters(w)
  assert.deepEqual([a.energy, b.energy], [0, 0])
  assert.deepEqual(w.history.events.map(e => [e.kind, e.gain]), [['kill', 0], ['kill', 0]])
})

test('咬击标记保持指向真实命中对象，即使下一次决策已切换邻居', () => {
  const { w, a, b, c } = pair()
  encounters(w)
  a.social.target = c.id
  w.tick += 3
  assert.equal(behaviorTarget(w, a), b.id)
  a.social.behavior = 'idle'
  assert.equal(behaviorTarget(w, a), c.id)
})

test('追逃统计要求持续的定向游动，逃逸还需威胁，格挡与防御时长分开记', () => {
  const { w, a, b } = pair()
  b.x += 60
  b.angle = 0
  b.social.target = a.id
  a.social.focus = b.social.focus = 1
  a.body.forward = b.body.forward = 20
  const chaser = w.history.lives[a.id].combat!, prey = w.history.lives[b.id].combat!
  for (let i = 0; i < 6; i++) encounters(w)
  assert.deepEqual([chaser.chaseTicks, prey.fleeTicks], [0, 0])
  encounters(w)
  assert.deepEqual([chaser.chaseTicks, prey.fleeTicks], [1, 1])
  a.social.bite = 0
  b.social.guard = 1
  encounters(w)
  assert.equal(prey.fleeTicks, 1)
  assert.equal(prey.guardTicks, 1)
  assert.equal(prey.blocks, 0)
})

test('颚力、护甲与社交参数独立遗传，变异有界，死亡后仍能由出生记录重建', () => {
  const parent = socialGenes(42, 1)
  const clone = socialGenes(42, 51, parent, 0)
  assert.deepEqual(clone, parent)
  assert.notEqual(clone.weights, parent.weights)
  let genes = parent
  for (let id = 51; id < 1051; id++) {
    genes = socialGenes(42, id, genes, 3)
    assert.ok(genes.armor >= 0 && genes.armor <= 1 && genes.jaw >= 0 && genes.jaw <= 1)
    assert.equal(genes.weights.length, SOCIAL_COUNT)
    assert.ok(genes.weights.every(n => Number.isInteger(n) && Math.abs(n) <= SOCIAL_BOUND))
  }
  assert.notDeepEqual(genes.weights, parent.weights)
  const w = createWorld(42)
  stepWorld(w, 2700)
  assert.ok(w.births > 0 && w.deaths > 0)
  const records = [...inheritedSocial(w.seed, w.history.lives, w.history.socialSince)]
  assert.equal(records.length, w.nextCreatureId - 1)
  for (const { life, genes } of records) {
    assert.deepEqual(archivedSocial(w, life.id), genes)
    if (life.died === null) assert.deepEqual(w.creatures.find(c => c.id === life.id)!.social.genes, genes)
    if (life.combat!.killer) {
      const kill = w.history.events.find(e => e.kind === 'kill' && e.target === life.id)
      assert.equal(kill?.tick, life.died)
      assert.equal(kill?.id, life.combat!.killer)
    }
  }
})
