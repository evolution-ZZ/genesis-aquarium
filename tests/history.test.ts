import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseWorld, serializeWorld } from '../src/archive.ts'
import { addFood, createWorld, stepWorld, TICKS_PER_SECOND } from '../src/sim/index.ts'
import { ancestors, archivedWeights, configure, familyIndex, MAX_SAMPLES } from '../src/sim/history.ts'
import { csvText, currentSamples, isEncounter, timeline, timelineReader } from '../src/sim/records.ts'
import { archivedSocial, SOCIAL_COLUMNS, SOCIAL_SCALE } from '../src/sim/social.ts'
import { founderIndex } from '../src/sim/founders.ts'
import { WEIGHT, WEIGHTS } from '../src/sim/brain.ts'

test('可逆向追溯每一代，并在死亡、读档后精确重建遗传权重', () => {
  const world = createWorld()
  const originals = new Map<number, number[]>()
  for (let s = 0; s < 180; s++) {
    if (s === 45) configure(world, { mutation: 2.5 })
    if (s === 92) configure(world, { mutation: 0 })
    for (const c of world.creatures) originals.set(c.id, c.brain.weights.slice())
    stepWorld(world, TICKS_PER_SECOND)
  }
  const w = parseWorld(serializeWorld(world))
  const index = familyIndex(w.history)
  const [header, ...networks] = csvText(w, 'weights').trim().split('\r\n')
  assert.equal(header.split(',').length, 4 + WEIGHTS)
  assert.equal(new Set(header.split(',')).size, 4 + WEIGHTS)
  assert.equal(networks.length, index.lives.length)
  for (const row of networks) {
    const [id, , , , ...weights] = row.split(',').map(Number)
    assert.deepEqual(weights.map(v => v * WEIGHT), archivedWeights(w, id))
  }
  assert.equal(index.lives.length, 50 + w.births)
  assert.equal(index.lives.filter(l => l.died !== null).length, w.deaths)
  assert.ok(w.deaths > 0 && w.history.peakGeneration > 1)
  for (const l of index.lives) {
    const path = ancestors(w.history, l.id)
    assert.equal(path.length, l.generation - 1)
    assert.equal(path.at(-1)?.id ?? null, l.parentId)
    if (l.parentId) assert.ok(index.children.get(l.parentId)?.includes(l.id))
    if (originals.has(l.id)) assert.deepEqual(archivedWeights(w, l.id), originals.get(l.id))
    if (l.mutation === 0) {
      assert.deepEqual(archivedWeights(w, l.id), archivedWeights(w, l.parentId!))
      assert.deepEqual(l.genome, path.at(-1)!.genome)
    }
    const descendants = index.lives.filter(a => ancestors(w.history, a.id).some(parent => parent.id === l.id))
    assert.equal(index.descendants.get(l.id) ?? 0, descendants.length)
    assert.equal(index.survivors.get(l.id) ?? 0, descendants.filter(a => !a.died).length)
  }
})

test('V0.1 导入保留实际存活者和已知亲代，不虚构缺失祖先或迁移前事件', () => {
  const start = createWorld(42)
  stepWorld(start, 3700)
  const { history, creatures, ...data } = start
  const survivors = creatures.map(({ brain, shape, body, social, ...c }) => ({ ...c, speed: Math.min(c.speed, c.genome.speed) }))
  const json = JSON.stringify({ version: 1, format: 'genesis-world', world: { ...data, creatures: survivors } })
  const w = parseWorld(json)
  assert.equal(w.history.migrated, true)
  assert.equal(founderIndex(w.history), undefined)
  const [header, sample] = csvText(w, 'history').trim().split('\r\n')
  assert.equal(sample.split(',')[header.split(',').indexOf('founderLines')], '')
  assert.equal(w.history.start, data.tick)
  assert.equal(Object.keys(w.history.lives).length, survivors.length)
  assert.equal(timeline(w.history).length, 1)
  assert.ok(w.creatures.some(c => c.parentId && !w.history.lives[c.parentId]))
  assert.deepEqual(w.creatures.map(({ brain, shape, body, social, ...c }) => c), survivors)
  assert.ok(history.events.length > 1)
  stepWorld(w, 3000)
  const restored = parseWorld(serializeWorld(w))
  assert.deepEqual(restored, w)
  assert.ok(timeline(w.history).every(e => e.tick >= data.tick))
  for (const c of restored.creatures) assert.deepEqual(archivedWeights(restored, c.id), c.brain.weights)
})

test('干预、灭绝及每次生灭进入事件流，导出不修改世界', () => {
  const world = createWorld(111)
  configure(world, { mutation: .45, light: 0 })
  addFood(world, 200, 340, 9)
  stepWorld(world, 9000)
  assert.equal(world.creatures.length, 0)
  const events = timeline(world.history)
  assert.equal(events.filter(e => e.kind === 'birth').length, world.births)
  assert.equal(events.filter(e => e.kind === 'death').length, world.deaths)
  assert.equal(events.filter(e => e.kind === 'extinct').length, 1)
  assert.equal(events.filter(e => e.kind === 'lost').length, 5)
  assert.equal(events.filter(e => e.kind === 'lineage').length, 50)
  assert.ok(events.some(e => e.kind === 'light' && e.value === 0))
  assert.ok(events.some(e => e.kind === 'mutation' && e.value === .45))
  const before = serializeWorld(world)
  assert.equal(csvText(world, 'lineage').trim().split('\n').length, 51 + world.births)
  assert.match(csvText(world, 'events'), /0,feed,,9,200,340/)
  assert.equal(csvText(world, 'history').trim().split('\n').length, 302)
  assert.equal(serializeWorld(world) === before, true)
})

test('按历史时刻追溯创始谱系，计入出生当步并扣除死亡当步，匹配直接观测', () => {
  const w = createWorld(42)
  const observed = new Map<number, [number, number][]>()
  for (let second = 0; second <= 180; second++) {
    const counts = new Map<number, number>()
    for (const c of w.creatures) {
      const id = ancestors(w.history, c.id)[0]?.id ?? c.id
      counts.set(id, (counts.get(id) ?? 0) + 1)
    }
    observed.set(w.tick, [...counts].sort(([a], [b]) => a - b))
    stepWorld(w, TICKS_PER_SECOND)
  }
  const f = founderIndex(parseWorld(serializeWorld(w)).history)!
  for (const [tick, rows] of observed) {
    assert.deepEqual(f.composition(tick).map(l => [l.root.id, l.count]).sort(([a], [b]) => a - b), rows)
    assert.equal(f.countAt(tick), rows.length)
  }
  assert.ok(f.ended.length > 0)
  for (const e of f.ended) {
    assert.equal(f.composition(e.tick - 1).some(l => l.root.id === e.id), true)
    assert.equal(f.composition(e.tick).some(l => l.root.id === e.id), false)
    assert.equal(e.total, [...f.origin.values()].filter(root => root === e.id).length)
  }
  const csv = csvText(w, 'history').trim().split('\n')
  const lines = csv[0].split(',').indexOf('founderLines')
  assert.equal(csv.at(-1)?.split(',')[lines], String(f.countAt(w.tick)))
})

test('增量编年史覆盖快进间的生灭、同一步的投喂和遭遇，不重复登记', () => {
  const w = createWorld()
  const read = timelineReader()
  const ledger = read(w)
  for (const steps of [0, 31, 420, 1291, 720, 890]) {
    addFood(w, 121, 322, 4)
    stepWorld(w, steps)
    ledger.push(...read(w))
    assert.equal(read(w).length, 0)
  }
  const keys = (rows: typeof ledger) => rows.map(row => JSON.stringify(row)).sort()
  assert.ok(ledger.some(isEncounter))
  assert.deepEqual(keys(ledger), keys(timeline(w.history)))
})

test('行为参数可重建，导出逐个体统计与双方遭遇流水相符，保留致死归属', () => {
  const w = createWorld()
  stepWorld(w, 3000)
  const before = serializeWorld(w)
  const [header, ...rows] = csvText(w, 'social').trim().split('\r\n')
  const columns = header.split(',')
  assert.equal(columns.length, new Set(columns).size)
  assert.deepEqual(columns.slice(-SOCIAL_COLUMNS.length), SOCIAL_COLUMNS)
  assert.equal(rows.length, Object.keys(w.history.lives).length)
  const encounters = w.history.events.filter(isEncounter)
  assert.ok(encounters.length > 0)
  const history = csvText(w, 'events').trim().split('\r\n')
  assert.equal(history.filter(line => /,(bite|kill|block),/.test(line)).length, encounters.length)
  for (const row of rows) {
    const values = row.split(',')
    const id = Number(values[0])
    const n = (key: string) => Number(values[columns.indexOf(key)])
    const genes = archivedSocial(w, id)!
    assert.equal(values.length, columns.length)
    assert.equal(n('jaw'), genes.jaw)
    assert.equal(n('armor'), genes.armor)
    assert.deepEqual(values.slice(-SOCIAL_COLUMNS.length).map(x => Number(x) * SOCIAL_SCALE), genes.weights)
    const attacks = encounters.filter(e => e.id === id)
    const defenses = encounters.filter(e => e.target === id)
    assert.equal(n('bites'), attacks.filter(e => e.kind !== 'block').length)
    assert.equal(n('kills'), attacks.filter(e => e.kind === 'kill').length)
    assert.equal(n('blocks'), defenses.filter(e => e.kind === 'block').length)
    assert.equal(n('killerId'), defenses.find(e => e.kind === 'kill')?.id ?? 0)
    assert.equal(n('energyGained'), attacks.reduce((total, e) => total + e.gain, 0))
    assert.equal(n('energyLost'), defenses.reduce((total, e) => total + e.value, 0))
  }
  assert.ok(before === serializeWorld(w))
})

test('超过趋势上限时保留起点、最新末态、全部族谱和事件', () => {
  const world = createWorld(2)
  configure(world, { light: 0 })
  stepWorld(world, TICKS_PER_SECOND * 600)
  const events = timeline(world.history)
  const lives = Object.keys(world.history.lives)
  stepWorld(world, TICKS_PER_SECOND * MAX_SAMPLES * 2 + 13)
  const restored = parseWorld(serializeWorld(world))
  const samples = currentSamples(restored)
  assert.ok(restored.history.samples.length <= MAX_SAMPLES)
  assert.equal(restored.history.cadence, TICKS_PER_SECOND * 4)
  assert.equal(samples[0].tick, 0)
  assert.equal(samples.at(-1)?.tick, world.tick)
  assert.deepEqual(timeline(restored.history), events)
  assert.deepEqual(Object.keys(restored.history.lives), lives)
})
