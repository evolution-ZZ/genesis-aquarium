import type { History, Life } from './history.ts'

/** A founder and its descendants form one continuous line. The last
 * member's death ends the line permanently in this single-parent model. */
interface Line {
  root: Life
  births: number[]
  deaths: number[]
}

function through(ticks: number[], tick: number): number {
  let lo = 0, hi = ticks.length
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (ticks[mid] <= tick) lo = mid + 1
    else hi = mid
  }
  return lo
}

/** Derived only when browsing or exporting. Keep the saved life ledger
 * authoritative. V0.1 omitted ancestors so its surviving lines are unknown. */
export function founderIndex(h: History) {
  if (h.migrated) return undefined
  const origin = new Map<number, number>()
  const lines = new Map<number, Line>()
  for (const life of Object.values(h.lives)) {
    const id = life.parentId === null ? life.id : origin.get(life.parentId)!
    origin.set(life.id, id)
    if (life.parentId === null) lines.set(id, { root: life, births: [], deaths: [] })
    const line = lines.get(id)!
    line.births.push(life.born)
    if (life.died !== null) line.deaths.push(life.died)
  }
  const ended: { id: number; tick: number; total: number }[] = []
  for (const [id, line] of lines) {
    line.deaths.sort((a, b) => a - b)
    if (line.births.length === line.deaths.length) {
      ended.push({ id, tick: line.deaths.at(-1)!, total: line.births.length })
    }
  }
  ended.sort((a, b) => a.tick - b.tick)
  const ends = ended.map(e => e.tick)
  return {
    origin, ended,
    countAt: (tick: number) => lines.size - through(ends, tick),
    composition(tick: number) {
      return Array.from(lines.values(), ({ root, births, deaths }) => ({
        root, count: through(births, tick) - through(deaths, tick),
      })).filter(l => l.count).sort((a, b) => b.count - a.count || a.root.id - b.root.id)
    },
  }
}
