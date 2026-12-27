import { inheritedBodies, inheritedNetworks, inheritsBody, summarize, type EventRecord, type History, type Sample } from './history.ts'
import { HIDDEN, WEIGHT } from './brain.ts'
import { beatHz } from './body.ts'
import { MOTOR_SCALE } from './morphology.ts'
import { founderIndex } from './founders.ts'
import type { World } from './index.ts'

export type Entry = EventRecord | { kind: 'birth' | 'death' | 'lineage' | 'morph'; tick: number; id: number; value: number }

/** Reuse life records as the birth/death ledger. Legacy births before the
 * migration boundary are intentionally absent from the event stream. */
export function timeline(h: History, founders = founderIndex(h)): Entry[] {
  const rows: Entry[] = [...h.events]
  for (const { id, tick, total } of founders?.ended ?? []) {
    rows.push({ kind: 'lineage', id, tick, value: total })
  }
  for (const life of Object.values(h.lives)) {
    if (life.born > h.start) rows.push({ tick: life.born, kind: 'birth', id: life.id, value: life.generation })
    if (inheritsBody(life, h.motionSince)) {
      const delta = life.segments! - h.lives[life.parentId!].segments!
      if (delta) rows.push({ tick: life.born, kind: 'morph', id: life.id, value: delta })
    }
    if (life.died !== null) rows.push({ tick: life.died, kind: 'death', id: life.id, value: life.meals })
  }
  return rows.sort((a, b) => b.tick - a.tick)
}

export type Report = 'lineage' | 'events' | 'history' | 'weights' | 'motion'

function weightColumns() {
  const sensors = ['foodBearing', 'foodForward', 'foodProximity', 'wallBearing', 'wallProximity', 'energy', 'speed', 'rhythm']
  const neurons = Array.from({ length: HIDDEN }, (_, i) => 'h' + (i + 1))
  const inputs = [...sensors, ...neurons.map(id => 'prev_' + id), 'bias']
  const channels = ['turn', 'thrust']
  return [
    ...neurons.flatMap(id => inputs.map(key => id + '_' + key)),
    ...channels.flatMap(id => [...neurons, 'bias'].map(key => id + '_' + key)),
  ]
}

export function currentSamples(w: World): Sample[] {
  const { samples } = w.history
  const end = samples.at(-1)!.tick === w.tick ? -1 : samples.length
  return [...samples.slice(0, end), summarize(w)]
}

// The only string field is an enumerated event kind. All other data is numeric.
export function* csvRows(w: World, report: Report): Generator<string> {
  if (report === 'motion') {
    const inputs = ['turn', 'drive', 'sin', 'cos', 'bend', 'rate', 'bias']
    const channels = ['left', 'right'].flatMap(side => inputs.map(name => side + '_' + name))
    yield ['id', 'segmentCount', 'headRadius', 'beatHz', 'joint', 'linkLength', 'halfWidth', 'fin',
      'strength', 'stiffness', 'limitRad', ...channels].join(',')
    for (const { life, shape } of inheritedBodies(w.seed, w.history.lives, w.history.motionSince)) {
      for (const [j, link] of shape.links.entries()) {
        const size = life.genome.size
        yield [life.id, life.segments, shape.crown * size, beatHz(life.genome.speed), j + 1,
          link.length * size, link.depth * size, link.fin * size, link.force, link.stiffness,
          link.limit, ...link.motor.map(v => v / MOTOR_SCALE)].join(',')
      }
    }
    return
  }
  if (report === 'weights') {
    yield ['id', 'parentId', 'generation', 'mutationAtBirth', ...weightColumns()].join(',')
    for (const { life, weights } of inheritedNetworks(w.seed, w.history.lives)) {
      yield [life.id, life.parentId, life.generation, life.mutation, ...weights.map(v => v / WEIGHT)].join(',')
    }
    return
  }
  const founders = founderIndex(w.history)
  if (report === 'lineage') {
    yield 'id,parentId,generation,family,bornTick,diedTick,mealsSinceLogStart,size,rateGene,sense,mutationAtBirth,founderId,segments,bodyLength'
    for (const life of Object.values(w.history.lives)) {
      const { id, parentId, generation, family, born, died, meals, genome, mutation } = life
      yield [id, parentId, generation, family, born, died, meals, genome.size, genome.speed, genome.sense, mutation,
        founders?.origin.get(id), life.segments, life.length].join(',')
    }
  } else if (report === 'events') {
    yield 'tick,kind,creatureId,value,x,y'
    for (const event of timeline(w.history, founders).reverse()) {
      yield [event.tick, event.kind, event.id, event.value, 'x' in event ? event.x : '', 'y' in event ? event.y : ''].join(',')
    }
  } else {
    yield 'tick,population,food,births,deaths,maxGeneration,meanEnergy,meanSize,meanRateGene,meanSense,family0,family1,family2,family3,family4,meanSegments,meanLength,meanSwim,meanEffort,founderLines'
    for (const s of currentSamples(w)) {
      yield [s.tick, s.population, s.food, s.births, s.deaths, s.maxGeneration, s.meanEnergy,
        s.meanSize, s.meanSpeed, s.meanSense, ...s.families, s.meanSegments, s.meanLength,
        s.meanSwim, s.meanEffort, founders?.countAt(s.tick)].join(',')
    }
  }
}

export function csvText(w: World, report: Report) {
  return Array.from(csvRows(w, report)).join('\r\n') + '\r\n'
}
