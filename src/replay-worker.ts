import { advanceReplay, beginReplay, type ReplayPlan } from './sim/replay.ts'
import type { World } from './sim/index.ts'

export interface Request {
  id: number
  tick: number
  plan?: ReplayPlan
}
export interface Reply {
  id: number
  at?: number
  world?: World
  error?: string
}

// A worker lives only for the open replay. Bound its optional seek cache
// independently of the user's world. No cache ever goes into a save file.
let plan: ReplayPlan
let world: World
let active = 0
let interval = 1
let bytes = 0
const cache = new Map<number, string>()
function remember(w: World) {
  if (cache.has(w.tick)) return
  const copy = JSON.stringify(w)
  const cost = copy.length * 2
  if (cost > 24 * 1024 ** 2) return
  while (bytes + cost > 24 * 1024 ** 2) {
    const oldest = cache.keys().next().value!
    bytes -= cache.get(oldest)!.length * 2
    cache.delete(oldest)
  }
  cache.set(w.tick, copy)
  bytes += cost
}

function send(reply: Reply) { self.postMessage(reply) }
function advance(id: number, target: number) {
  if (id !== active) return
  try {
    const start = performance.now()
    while (world.tick < target) {
      const boundary = (Math.floor(world.tick / interval) + 1) * interval
      advanceReplay(world, plan, Math.min(target, boundary, world.tick + 240))
      if (world.tick === boundary) remember(world)
      if (performance.now() - start >= 90 && world.tick < target) {
        send({ id, at: world.tick })
        setTimeout(() => advance(id, target), 0)
        return
      }
    }
    send({ id, world })
  } catch (e) {
    send({ id, error: e instanceof Error ? e.message : '无法重建回放。' })
  }
}

self.onmessage = ({ data }: MessageEvent<Request>) => {
  const { id, tick } = data
  active = id
  if (data.plan) {
    plan = data.plan
    cache.clear()
    bytes = 0
    interval = Math.max(1800, Math.ceil(plan.end / 10))
    world = beginReplay(plan)
  }
  let best = world.tick <= tick ? world.tick : -1
  for (const t of cache.keys()) if (t <= tick && t > best) best = t
  if (best < 0) world = beginReplay(plan)
  else if (best !== world.tick) world = JSON.parse(cache.get(best)!)
  advance(id, tick)
}
