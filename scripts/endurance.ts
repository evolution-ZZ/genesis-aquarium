import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { createWorld, stepWorld, TICKS_PER_SECOND } from '../src/sim/index.ts'
import { archivedWeights, familyIndex } from '../src/sim/history.ts'
import { parseWorld, serializeWorld } from '../src/archive.ts'
import { founderIndex } from '../src/sim/founders.ts'

const hours = Number(process.argv[2] ?? 24)
const seed = Number(process.argv[3] ?? 42)
const save = process.argv[4]
if (save && existsSync(save)) throw new Error('请提供新的存档路径。')
assert.ok(Number.isSafeInteger(hours) && hours > 0)
assert.ok(Number.isInteger(seed) && seed >= 0 && seed <= 0xffff_ffff)
const world = createWorld(seed)
const started = performance.now()
for (let h = 1; h <= hours; h++) {
  stepWorld(world, TICKS_PER_SECOND * 3600)
  const checkpoint = serializeWorld(world)
  const resumed = parseWorld(checkpoint)
  assert.equal(serializeWorld(resumed) === checkpoint, true, 'checkpoint round trip mismatch')
  const { lives, descendants, survivors } = familyIndex(world.history)
  const founders = lives.filter(l => l.parentId === null)
  assert.equal(lives.length, 50 + world.births)
  assert.equal(founders.reduce((n, f) => n + (descendants.get(f.id) || 0), 0), world.births)
  assert.equal(founders.reduce((n, f) => n + (survivors.get(f.id) || 0) + Number(f.died === null), 0), world.creatures.length)
  const c = world.creatures.at(-1)
  if (c) assert.deepEqual(archivedWeights(resumed, c.id), c.brain.weights)
  const activeLineages = founders.filter(f => f.died === null || survivors.get(f.id))
  const lines = founderIndex(resumed.history)!
  assert.equal(lines.countAt(world.tick), activeLineages.length)
  assert.equal(lines.composition(world.tick).reduce((n, l) => n + l.count, 0), world.creatures.length)
  console.log(JSON.stringify({
    seed, hours: h, living: world.creatures.length, births: world.births, deaths: world.deaths,
    peakGeneration: world.history.peakGeneration, founderLines: activeLineages.length,
    sampleCount: world.history.samples.length, sampleSeconds: world.history.cadence / TICKS_PER_SECOND,
    bytes: Buffer.byteLength(checkpoint), runtimeSeconds: Math.round((performance.now() - started) / 1000),
  }))
  if (h === hours) {
    stepWorld(world, 1000)
    stepWorld(resumed, 1000)
    assert.equal(serializeWorld(world) === serializeWorld(resumed), true, 'resumed world diverged')
    if (save) writeFileSync(save, checkpoint, { flag: 'wx' })
    console.log('Exact continuation after 1,000 more ticks.')
  }
}
