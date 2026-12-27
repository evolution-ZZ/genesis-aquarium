import { addFood, createWorld, stepWorld, type World } from './index.ts'
import type { EventRecord } from './history.ts'
import type { CombatStats } from './social.ts'

export interface ReplayPlan {
  seed: number
  end: number
  edits: EventRecord[]
}

function usesLegacyModel(w: World) {
  return w.history.migrated || w.history.motionSince !== null || w.history.socialSince !== null
}

/** The input tape contains external interventions only. Births, deaths,
 * neural states and movement must all be reproduced by the simulator. */
export function replayPlan(source: World): ReplayPlan {
  if (usesLegacyModel(source)) {
    throw new Error('V0.1 至 V0.3 使用旧运动模型或缺少捕食记录，不能用 V0.4 从头回放。')
  }
  return {
    seed: source.seed, end: source.tick,
    edits: source.history.events.filter(e => e.kind === 'light' || e.kind === 'mutation' || e.kind === 'feed')
      .map(e => ({ ...e })),
  }
}

function applyEdit(w: World, e: EventRecord) {
  if (e.kind === 'feed') {
    const before = w.food.length
    addFood(w, e.x!, e.y!, e.value)
    if (w.food.length - before !== e.value) throw new Error('回放的投喂量与记录不同。')
  } else if (e.kind === 'light' || e.kind === 'mutation') {
    // A slider may have returned to its original value within one tick.
    // Preserve that log entry even though the setting is already correct.
    w.settings[e.kind] = e.value
    w.history.events.push({ ...e })
  }
}

export function beginReplay(plan: ReplayPlan) {
  const w = createWorld(plan.seed)
  for (const edit of plan.edits) {
    if (edit.tick !== 0) break
    applyEdit(w, edit)
  }
  return w
}

export function advanceReplay(w: World, plan: ReplayPlan, target: number) {
  if (w.seed !== plan.seed || !Number.isSafeInteger(target) || target < w.tick || target > plan.end) {
    throw new RangeError('回放时刻超出记录范围。')
  }
  let lo = 0, hi = plan.edits.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (plan.edits[mid].tick <= w.tick) lo = mid + 1
    else hi = mid
  }
  for (let i = lo; i < plan.edits.length && plan.edits[i].tick <= target; i++) {
    const e = plan.edits[i]
    stepWorld(w, e.tick - w.tick)
    applyEdit(w, e)
  }
  stepWorld(w, target - w.tick)
}

function comparableCombat(current: CombatStats | null, source: CombatStats | null, complete: boolean) {
  if (!current || !source || current.killer !== (complete ? source.killer : null)) return false
  for (const k of ['bites', 'kills', 'blocks', 'chaseTicks', 'fleeTicks', 'guardTicks'] as const) {
    if (complete ? current[k] !== source[k] : current[k] > source[k]) return false
  }
  return true
}

// A day of interactions can produce hundreds of thousands of events.
// Compare the prefix in place instead of materializing two large JSON strings.
function sameEvents(original: EventRecord[], actual: EventRecord[], tick: number) {
  for (let i = 0; i < actual.length; i++) {
    const a = original[i], b = actual[i]
    if (!a || a.tick > tick || a.tick !== b.tick || a.kind !== b.kind || a.value !== b.value ||
        a.id !== b.id || a.x !== b.x || a.y !== b.y || a.target !== b.target || a.gain !== b.gain) return false
  }
  return original.length === actual.length || original[actual.length].tick > tick
}

/** Reject inconsistent histories instead of presenting a plausible but
 * different trajectory. No actual state is copied from the later world. */
export function verifyReplay(source: World, replay: World) {
  const { tick, history } = replay
  const mismatch = () => { throw new Error('回放与原档记录不符，已停止。请检查模型版本及干预记录。') }
  if (usesLegacyModel(source) || usesLegacyModel(replay) || tick > source.tick || source.seed !== replay.seed) mismatch()
  const next = source.history.lives[replay.nextCreatureId]
  if (next && next.born <= tick) mismatch()
  for (const life of Object.values(history.lives)) {
    const reference = source.history.lives[life.id]
    const complete = life.died !== null || source.tick === tick
    if (!reference || life.born !== reference.born || life.parentId !== reference.parentId ||
        life.family !== reference.family || life.generation !== reference.generation ||
        life.genome.size !== reference.genome.size || life.genome.speed !== reference.genome.speed ||
        life.genome.sense !== reference.genome.sense || life.mutation !== reference.mutation ||
        life.segments !== reference.segments || life.length !== reference.length ||
        life.died !== (reference.died !== null && reference.died <= tick ? reference.died : null) ||
        (complete ? life.meals !== reference.meals : life.meals > reference.meals) ||
        !comparableCombat(life.combat, reference.combat, complete)) mismatch()
  }
  if (!sameEvents(source.history.events, history.events, tick)) mismatch()
  if (source.tick === tick) {
    const { history: original, ...a } = source
    const { history: restored, ...b } = replay
    if (JSON.stringify(a) !== JSON.stringify(b) || JSON.stringify(original.samples) !== JSON.stringify(restored.samples) ||
        Object.keys(original.lives).length !== Object.keys(restored.lives).length) mismatch()
  }
}
