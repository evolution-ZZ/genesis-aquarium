import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import { createWorld, stepAccelerated, stepWorld, TICKS_PER_SECOND, type World } from '../src/sim/index.ts'
import { configure } from '../src/sim/history.ts'
import { inferCPU, IN_STRIDE, prepareBatch, SOCIAL_OUT, SOCIAL_START, UNIT, type InferenceEngine } from '../src/sim/brain.ts'
import { inheritedSocial, type SocialGenes } from '../src/sim/social.ts'

const [file, ...extra] = process.argv.slice(2)
if (!file || extra.length || file.startsWith('-') || existsSync(file)) {
  console.error('用法　npm run selection -- 新文件.csv　请指定一个尚不存在的文件。')
  process.exit(1)
}
const groups = ['default', 'zeroMutation', 'noSocial'] as const
type Group = typeof groups[number]

// Ablate the entire neighbour pathway, including biases and target identity,
// but leave inherited traits, their metabolic costs and ordinary physics intact.
const blind: InferenceEngine = {
  async predict(batch) {
    for (let i = 0; i < batch.count; i++) {
      batch.data.fill(0, i * IN_STRIDE + SOCIAL_START, (i + 1) * IN_STRIDE)
    }
    assert.ok(batch.targets)
    batch.targets.fill(0)
    return inferCPU(batch)
  },
}

async function advance(w: World, group: Group, ticks: number) {
  if (group === 'noSocial') {
    // Never silently fall back to intact perception if this engine fails.
    const done = await stepAccelerated(w, ticks, blind, undefined, error => { throw error })
    assert.equal(done, ticks)
  } else if (group === 'zeroMutation') {
    // Check real newborns, including those that die between samples.
    for (let tick = 0; tick < ticks; tick++) {
      const first = w.nextCreatureId
      stepWorld(w)
      if (first === w.nextCreatureId) continue
      const children = w.creatures.filter(c => c.id >= first)
      assert.equal(children.length, w.nextCreatureId - first)
      for (const child of children) {
        const parent = w.creatures.find(c => c.id === child.parentId)
        assert.ok(parent)
        assert.deepEqual(child.social.genes, parent.social.genes)
      }
    }
  } else stepWorld(w, ticks)
}

// Independent assay, never applied to the tank. Both animals are stationary,
// size 1, energy 50, no food or injury. An equal neighbour faces the subject
// at ±45° and half sensory range. Only the neighbour's jaw signal varies.
// Even noSocial is tested with intact weights to reveal latent responses.
function assay(w: World, jaw: 0 | 1) {
  let steer = 0, focus = 0, bite = 0, guard = 0
  const [a, b] = createWorld(42).creatures
  a.x = 800; a.y = 450; a.angle = 0; a.genome.sense = 96
  a.energy = b.energy = 50
  a.genome.size = b.genome.size = 1
  b.social.bite = jaw
  for (const side of [-1, 1]) {
    b.x = a.x + 48 / Math.SQRT2
    b.y = a.y + side * 48 / Math.SQRT2
    b.angle = Math.atan2(a.y - b.y, a.x - b.x)
    const batch = prepareBatch([a, b], [])
    assert.equal(batch.targets?.[0], b.id)
    for (const c of w.creatures) {
      batch.data.set(c.social.genes.weights, SOCIAL_START)
      const out = inferCPU(batch)
      const attention = out[SOCIAL_OUT + 2] / UNIT
      // Signed social contribution before motor mixing. Positive = towards.
      steer += side * attention * out[SOCIAL_OUT] / UNIT
      focus += attention
      bite += out[SOCIAL_OUT + 3] / UNIT
      guard += out[SOCIAL_OUT + 4] / UNIT
    }
  }
  const n = 2 * w.creatures.length
  return [steer, focus, bite, guard].map(v => n ? v / n : null)
}

function sample(w: World, group: Group) {
  const { events, lives, socialSince, peakGeneration } = w.history
  const genesById = new Map<number, SocialGenes>()
  let changedTraits = 0, changedWeights = 0, animalTicks = 0
  let bites = 0, kills = 0, blocks = 0, chase = 0, flee = 0, guard = 0
  // Cumulative totals include the dead. Changed counts compare each birth
  // with its own parent, not the founder or a population average.
  for (const { life, genes } of inheritedSocial(w.seed, lives, socialSince)) {
    if (life.parentId !== null) {
      const parent = genesById.get(life.parentId)
      assert.ok(parent)
      if (group === 'zeroMutation') assert.deepEqual(genes, parent)
      if (genes.jaw !== parent.jaw || genes.armor !== parent.armor) changedTraits++
      if (genes.weights.some((v, i) => v !== parent.weights[i])) changedWeights++
    }
    genesById.set(life.id, genes)
    animalTicks += (life.died ?? w.tick) - life.born
    const stats = life.combat!
    bites += stats.bites; kills += stats.kills; blocks += stats.blocks
    chase += stats.chaseTicks; flee += stats.fleeTicks; guard += stats.guardTicks
  }
  assert.equal(genesById.size, Object.keys(lives).length)
  for (const c of w.creatures) assert.deepEqual(c.social.genes, genesById.get(c.id))
  assert.equal(kills, events.filter(e => e.kind === 'kill').length)
  assert.equal(bites, events.filter(e => e.kind === 'bite').length + kills)
  assert.equal(blocks, events.filter(e => e.kind === 'block').length)
  if (group === 'noSocial') {
    assert.equal(bites + kills + blocks + chase + flee + guard, 0)
    assert.ok(w.creatures.every(c => c.social.target === null && !c.social.bite && !c.social.guard))
  }
  const population = w.creatures.length
  const mean = (key: 'jaw' | 'armor') => population
    ? w.creatures.reduce((sum, c) => sum + c.social.genes[key], 0) / population : null
  const [closedSteer, closedFocus, closedBite, closedGuard] = assay(w, 0)
  const [openSteer, openFocus, openBite, openGuard] = assay(w, 1)
  const seconds = (ticks: number) => ticks / TICKS_PER_SECOND
  return {
    seed: w.seed, group, minutes: seconds(w.tick) / 60, tick: w.tick, population,
    births: w.births, deaths: w.deaths, peakGeneration, changedTraits, changedWeights,
    meanJaw: mean('jaw'), meanArmor: mean('armor'),
    closedSteer, closedFocus, closedBite, closedGuard, openSteer, openFocus, openBite, openGuard,
    bites, kills, blocks, chaseSeconds: seconds(chase), fleeSeconds: seconds(flee),
    guardSeconds: seconds(guard), animalSeconds: seconds(animalTicks),
  }
}

const rows: string[] = []
for (const seed of [42, 17, 2026]) {
  for (const group of groups) {
    const w = createWorld(seed)
    if (group === 'zeroMutation') configure(w, { mutation: 0 })
    for (const minute of [0, 5, 10]) {
      if (minute) await advance(w, group, 5 * 60 * TICKS_PER_SECOND)
      assert.equal(w.tick, minute * 60 * TICKS_PER_SECOND)
      const row = sample(w, group)
      if (!rows.length) rows.push(Object.keys(row).join(','))
      rows.push(Object.values(row).map(v => typeof v === 'number' && !Number.isInteger(v) ? v.toFixed(6) : v).join(','))
    }
  }
}
writeFileSync(file, rows.join('\n') + '\n', { flag: 'wx' })
console.log(`已写入 ${rows.length - 1} 行观测数据至 ${file}`)
