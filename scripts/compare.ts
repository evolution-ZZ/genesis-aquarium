import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { parseWorld } from '../src/archive.ts'
import { inheritedBodies, inheritedNetworks, inheritsBody } from '../src/sim/history.ts'
import type { Morphology } from '../src/sim/morphology.ts'
import { swimTrials } from '../src/sim/trials.ts'

// A paired experiment on a saved world. Keep the CSV outside the simulator:
// the result of a test must never affect survival or the next mutation.
const [input, file] = process.argv.slice(2)
if (!input || !file) {
  console.error('用法　npm run compare -- 世界.json 试游.csv')
  process.exit(1)
}
const w = parseWorld(readFileSync(input, 'utf8'))
const { lives, motionSince } = w.history
const parentWeights = new Map<number, number[]>()
const last = new Map<number, number>()
for (const l of Object.values(lives)) if (inheritsBody(l, motionSince)) last.set(l.parentId!, l.id)
let centralChanges = 0, motorChanges = 0, added = 0, lost = 0, pairs = 0
for (const { life, weights } of inheritedNetworks(w.seed, lives)) {
  if (inheritsBody(life, motionSince)) {
    const old = parentWeights.get(life.parentId!)!
    if (weights.some((v,i) => old[i] !== v)) centralChanges++
    if (life.mutation === 0) assert.deepEqual(weights, old)
    if (last.get(life.parentId!) === life.id) parentWeights.delete(life.parentId!)
  }
  if (last.has(life.id)) parentWeights.set(life.id, weights)
}
const parents = new Map<number, Morphology>()
const rows = ['child,parent,segments,parentSegments,bearing,selfTicks,parentNervesTicks,parentBodyTicks,parentTicks,lockedDistance,silentDistance']
const reached = [0,0,0,0]
let onlyMatched = 0, onlySwapped = 0
for (const { life, shape } of inheritedBodies(w.seed, lives, motionSince)) {
  if (last.has(life.id)) parents.set(life.id, shape)
  if (!inheritsBody(life, motionSince)) continue
  pairs++
  const id = life.parentId!
  const parent = parents.get(id)!
  if (last.get(id) === life.id) parents.delete(id)
  if (life.mutation === 0) {
    assert.deepEqual(life.genome, lives[id].genome)
    assert.deepEqual(shape, parent)
  }
  const delta = shape.links.length - parent.links.length
  if (delta || shape.links.some((g,k) => g.motor.some((v,i) => v !== parent.links[k].motor[i]))) motorChanges++
  if (!delta) continue
  if (delta > 0) added++
  else lost++
  for (const bearing of [-135, -60, 0, 60, 135]) {
    const runs = swimTrials(w, life.id, bearing)
    const [self, nerves, body, original, locked, silent] = runs
    assert.equal(locked.distance, 0)
    assert.equal(silent.distance, 0)
    if (self.reached && original.reached && !nerves.reached && !body.reached) onlyMatched++
    if (!self.reached && !original.reached && nerves.reached && body.reached) onlySwapped++
    const times = runs.slice(0, 4).map((t, i) => {
      if (!t.reached) return ''
      reached[i]++
      return t.tick
    })
    rows.push([life.id, id, life.segments, lives[id].segments, bearing, ...times, locked.distance, silent.distance].join(','))
  }
}
writeFileSync(file, rows.join('\n') + '\n', { flag: 'wx' })
console.log(JSON.stringify({ seed: w.seed, tick: w.tick, pairs, centralChanges, motorChanges, added, lost,
  conditions: rows.length - 1, reached, onlyMatched, onlySwapped }))
