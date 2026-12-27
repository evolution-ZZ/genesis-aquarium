import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { MAX_ARCHIVE_BYTES, parseWorld, serializeWorld } from '../src/archive.ts'
import { csvRows } from '../src/sim/records.ts'
import { addFood, createWorld, MAX_FOOD, stepWorld, TICKS_PER_SECOND, type World } from '../src/sim/index.ts'

test('a checkpoint preserves settings, random state, ordering and exact continuation', () => {
  const world = createWorld(0xffff_ffff)
  world.settings = { light: 1.25, mutation: 2.5 }
  stepWorld(world, 1801)
  addFood(world, 100, 200)
  const serialized = serializeWorld(world)
  const restored = parseWorld(serialized)
  assert.equal(serializeWorld(restored), serialized)
  stepWorld(world, 173)
  stepWorld(restored, 173)
  assert.deepEqual(restored, world)
})

test('an empty population and a full food supply can be restored', () => {
  const world = createWorld(0)
  world.settings.light = 0
  stepWorld(world, 6000)
  assert.equal(world.creatures.length, 0)
  addFood(world, 0, 0, MAX_FOOD)
  assert.deepEqual(parseWorld(serializeWorld(world)), world)
})

test('invalid archives fail before the simulator receives state', () => {
  assert.throws(() => parseWorld('{'), /JSON/)
  assert.throws(() => parseWorld(' '.repeat(MAX_ARCHIVE_BYTES + 1)), /MiB/)
  assert.throws(() => parseWorld('{"format":"genesis-world","version":4}'), /版本/)
  const invalid: ((w: World) => void)[] = [
    w => { w.tick = -1 },
    w => { w.rng = 2 ** 32 },
    w => { w.settings.mutation = 3.1 },
    w => { w.lightCarry = 1 },
    w => { w.births++ },
    w => { w.creatures[0].genome.size = 0 },
    w => { w.creatures[0].genome.sense = Infinity },
    w => { w.creatures[0].parentId = 1 },
    w => { w.creatures[0].brain.memory[0] = 1025 },
    w => { w.creatures[0].brain.weights.pop() },
    w => { w.creatures[0].brain.weights[0]-- },
    w => { w.creatures[0].brain.action[0] = NaN },
    w => { w.creatures[0].body.joints[0].left = -1 },
    w => { w.creatures[1].body.joints.pop() },
    w => { w.creatures[2].body.joints[0].bend = 3.1 },
    w => { w.creatures[1].shape.links[0].motor[0]++ },
    w => { w.creatures[1].shape.links[0].stiffness = 0 },
    w => { w.history.lives[2].segments = 9 },
    w => { w.history.lives[1].parentId = 1 },
    w => { w.history.lives[1].died = -1 },
    w => { delete w.history.lives[5] },
    w => { w.history.samples[0].population++ },
    w => { w.history.events[0].tick++ },
    w => { w.creatures[1].id = w.creatures[0].id },
    w => { w.food[0].x = -1 },
    w => { w.food.length = MAX_FOOD + 1 },
  ]
  for (const corrupt of invalid) {
    const world = createWorld()
    corrupt(world)
    assert.throws(() => parseWorld(serializeWorld(world)), /存档/)
  }
})

test('CLI writes compatible snapshots, samples partial intervals and protects files', t => {
  const dir = mkdtempSync(join(tmpdir(), 'genesis-'))
  const save = join(dir, '世界存档.json')
  const csv = join(dir, '样本.csv')
  t.after(() => {
    for (const path of [save, csv]) rmSync(path, { force: true })
    rmdirSync(dir)
  })
  const script = fileURLToPath(new URL('../scripts/simulate.ts', import.meta.url))
  const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  const result = run('--steps', String(TICKS_PER_SECOND + 2), '--seed', '17', '--save', save, '--csv', csv)
  assert.equal(result.status, 0, result.stderr)
  const data = readFileSync(save, 'utf8')
  const snapshot = parseWorld(data)
  assert.equal(snapshot.seed, 17)
  assert.equal(snapshot.tick, TICKS_PER_SECOND + 2)
  const [header, ...rows] = readFileSync(csv, 'utf8').trim().split('\n')
  const column = header.split(',').indexOf('tick')
  assert.deepEqual(rows.map(row => Number(row.split(',')[column])), [0, TICKS_PER_SECOND, TICKS_PER_SECOND + 2])

  const resumed = run('--load', save, '--steps', '13', '--light', '0', '--mutation', '0.5')
  assert.equal(resumed.status, 0, resumed.stderr)
  const summary = JSON.parse(resumed.stdout)
  assert.equal(summary.tick, snapshot.tick + 13)
  assert.equal(summary.light, 0)
  assert.equal(summary.mutation, 0.5)
  assert.equal(run('--save', save).status, 1)
  assert.equal(readFileSync(save, 'utf8'), data)
  assert.equal(run('--steps', '1.5').status, 1)
  assert.equal(run('--seed', '1', '--load', save).status, 1)
})

test('命令行五种 CSV 报告与同一时刻浏览器导出一致，同名输出不会覆盖文件', t => {
  const dir = mkdtempSync(join(tmpdir(), 'genesis-csv-'))
  const snapshot = join(dir, '共同起点.json')
  const reports = ['events', 'lineage', 'history', 'weights', 'motion'] as const
  const filename = (name: string) => join(dir, name + '.csv')
  t.after(() => {
    for (const file of [snapshot, ...reports.map(filename)]) rmSync(file, { force: true })
    rmdirSync(dir)
  })
  const script = fileURLToPath(new URL('../scripts/simulate.ts', import.meta.url))
  const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' })
  const result = run('--steps', '3601', '--light', '0.75', '--save', snapshot,
    ...reports.flatMap(name => ['--' + name, filename(name)]))
  assert.equal(result.status, 0, result.stderr)
  const w = parseWorld(readFileSync(snapshot, 'utf8'))
  assert.ok(w.births > 0 && w.deaths > 0)
  const back = run('--load', snapshot, '--at-tick', '415')
  assert.equal(back.status, 0, back.stderr)
  assert.equal(JSON.parse(back.stdout).tick, 415)
  assert.equal(run('--load', snapshot, '--at-tick', '3602').status, 1)
  assert.equal(run('--at-tick', '100').status, 1)
  for (const name of reports) {
    const original = readFileSync(filename(name), 'utf8')
    assert.deepEqual(original.trim().split('\n'), Array.from(csvRows(w, name)))
    assert.equal(run('--load', snapshot, '--' + name, filename(name)).status, 1)
    assert.equal(readFileSync(filename(name), 'utf8'), original)
  }
  assert.equal(run('--events', filename('x'), '--lineage', filename('x')).status, 1)
})

test('亲子试游批量导出只选择增减节后代，五个方位分别记录到达步数和阴性对照', t => {
  const dir = mkdtempSync(join(tmpdir(), 'genesis-'))
  const save = join(dir, 'sample.json'), csv = join(dir, 'paired.csv')
  t.after(() => {
    for (const file of [save, csv]) rmSync(file, { force: true })
    rmdirSync(dir)
  })
  const build = fileURLToPath(new URL('../scripts/simulate.ts', import.meta.url))
  const compare = fileURLToPath(new URL('../scripts/compare.ts', import.meta.url))
  const run = (...args: string[]) => spawnSync(process.execPath, [...args], { encoding: 'utf8' })
  assert.equal(run(build, '--steps', '9000', '--save', save).status, 0)
  const result = run(compare, save, csv)
  assert.equal(result.status, 0, result.stderr)
  const summary = JSON.parse(result.stdout)
  assert.equal(summary.pairs, 146)
  assert.equal(summary.conditions, 45)
  const rows = readFileSync(csv, 'utf8').trim().split('\n').slice(1)
  assert.equal(rows.length, summary.conditions)
  assert.ok(rows.every(r => r.endsWith(',0,0')))
  assert.ok(rows.includes('191,185,6,5,60,69,33,169,47,0,0'))
  assert.ok(rows.includes('55,14,5,4,135,79,,,114,0,0'))
  assert.equal(run(compare, save, csv).status, 1)
})
