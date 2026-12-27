import assert from 'node:assert/strict'
import test from 'node:test'
import { MAX_SWIM } from '../src/sim/body.ts'
import {
  addFood, createWorld, stepWorld,
  HEIGHT, INITIAL_CREATURES, MAX_CREATURES, MAX_ENERGY, MAX_FOOD, TICKS_PER_SECOND, WIDTH,
  type World,
} from '../src/sim/index.ts'

function isolatedWorld(): World {
  const w = createWorld(42)
  w.creatures.length = 1
  w.food = []
  w.settings.light = 0
  Object.assign(w.creatures[0], {
    x: 800, y: 450, angle: 0, speed: 0, energy: 50,
    genome: { size: 1, speed: 56, sense: 100 },
  })
  return w
}

test('同种子可复现，跨 JSON 快照后按任意步数分批推进结果一致', () => {
  const w = createWorld(0)
  const control = createWorld(0)
  assert.notDeepEqual(w, createWorld(1))
  stepWorld(w, 403)
  const restored: World = JSON.parse(JSON.stringify(w))
  stepWorld(restored, 597)
  for (let i = 0; i < 1000; i++) stepWorld(control)
  assert.deepEqual(restored, control)
  assert.equal(w.tick, 403)
  assert.throws(() => stepWorld(w, Infinity), RangeError)
})

test('感知半径之外的食物不影响航向，范围内的食物引导转向和摄食', () => {
  const control = isolatedWorld()
  const far = isolatedWorld()
  const near = isolatedWorld()
  far.food.push({ id: 1, x: 800, y: 551 })
  near.food.push({ id: 1, x: 800, y: 530 })
  for (const w of [control, far, near]) stepWorld(w)
  assert.deepEqual(far.creatures, control.creatures)
  assert.ok(near.creatures[0].angle > control.creatures[0].angle)
  assert.ok(control.creatures[0].energy < 50)
  // Motion now requires a travelling wave and turn-in, so allow up to
  // ten seconds. Verify the actual feeding credit on the contact tick.
  let before = 0
  while (near.food.length && near.tick < TICKS_PER_SECOND * 10) {
    before = near.creatures[0].energy
    stepWorld(near)
  }
  assert.equal(near.food.length, 0)
  assert.ok(near.creatures[0].energy - before > 7.5)
})

test('两个个体接触同一颗食物，只能获得一次能量', () => {
  const w = isolatedWorld()
  const first = w.creatures[0]
  first.x = 793
  first.social.genes.weights.fill(0)
  w.creatures.push({ ...structuredClone(first), id: 2, x: 807, angle: Math.PI })
  w.food.push({ id: 1, x: 800, y: 450 })
  stepWorld(w)
  assert.equal(w.food.length, 0)
  assert.equal(w.history.lives[1].meals + w.history.lives[2].meals, 1)
  const total = w.creatures.reduce((sum, c) => sum + c.energy, 0)
  assert.ok(total > 107 && total < 108)
})

test('繁殖扣除代价，亲子平分剩余能量，变异开关可控', () => {
  for (const mutation of [0, 1]) {
    const w = isolatedWorld()
    w.settings.mutation = mutation
    const parent = w.creatures[0]
    parent.energy = MAX_ENERGY
    parent.age = TICKS_PER_SECOND * 10
    stepWorld(w)
    const child = w.creatures[1]
    assert.equal(w.births, 1)
    assert.equal(child.parentId, parent.id)
    assert.equal(child.generation, parent.generation + 1)
    assert.equal(child.family, parent.family)
    assert.equal(child.energy, parent.energy)
    assert.ok(child.energy > 44 && child.energy < 45)
    assert.notEqual(child.genome, parent.genome)
    if (mutation === 0) assert.deepEqual(child.genome, parent.genome)
    else assert.notDeepEqual(child.genome, parent.genome)
  }
})

test('没有食物和光照时耗尽能量，恢复光照不会凭空复活个体', () => {
  const w = isolatedWorld()
  stepWorld(w, 60 * TICKS_PER_SECOND)
  assert.equal(w.deaths, 1)
  assert.equal(w.food.length, 0)
  w.settings.light = 1
  stepWorld(w, TICKS_PER_SECOND)
  assert.ok(w.food.length > 0)
  assert.equal(w.creatures.length, 0)
})

test('手动投食有数量上限，点击边界不会使食物落在缸外', () => {
  const w = createWorld()
  addFood(w, 0, HEIGHT, 2 * MAX_FOOD)
  assert.equal(w.food.length, MAX_FOOD)
  assert.equal(new Set(w.food.map(f => f.id)).size, MAX_FOOD)
  for (const f of w.food) assert.ok(f.x >= 0 && f.x <= WIDTH && f.y >= 0 && f.y <= HEIGHT)
})

test('默认种子运行五分钟仍能繁衍，计数、位置、基因与能量满足约束', () => {
  const w = createWorld()
  for (let s = 0; s < 300; s++) {
    stepWorld(w, TICKS_PER_SECOND)
    assert.equal(w.creatures.length, INITIAL_CREATURES + w.births - w.deaths)
    assert.ok(w.creatures.length > 0 && w.creatures.length <= MAX_CREATURES)
    assert.ok(w.food.length <= MAX_FOOD)
    for (const c of w.creatures) {
      assert.ok(c.x >= 0 && c.x <= WIDTH && c.y >= 0 && c.y <= HEIGHT)
      assert.ok(c.energy > 0 && c.energy <= MAX_ENERGY)
      assert.ok(c.genome.size >= 0.8 && c.genome.size <= 1.25)
      assert.ok(c.genome.sense >= 65 && c.genome.sense <= 150)
      assert.ok(c.genome.speed >= 38 && c.genome.speed <= 78)
      assert.ok(c.speed >= 0 && c.speed <= MAX_SWIM)
    }
  }
  assert.ok(w.deaths > 0 && w.births > 0)
  assert.ok(w.creatures.some(c => c.generation >= 3))
})
