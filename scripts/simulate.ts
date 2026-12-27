import { closeSync, existsSync, openSync, readFileSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { MAX_ARCHIVE_BYTES, MAX_ARCHIVE_MIB, parseWorld, serializeWorld } from '../src/archive.ts'
import { createWorld, stepWorld, TICKS_PER_SECOND, type World } from '../src/sim/index.ts'
import { SETTING_MAX } from '../src/sim/parameters.ts'
import { configure, summarize } from '../src/sim/history.ts'
import { csvRows, REPORTS } from '../src/sim/records.ts'
import { advanceReplay, beginReplay, replayPlan, verifyReplay } from '../src/sim/replay.ts'

function parameter(name: string, value: string, max: number, whole = false): number {
  const n = Number(value)
  if (!value.trim() || !Number.isFinite(n) || n < 0 || n > max || (whole && !Number.isInteger(n))) {
    throw new Error(`--${name} 必须是 0 到 ${max} 之间的${whole ? '整数' : '数值'}。`)
  }
  return n
}

function load(path: string): World {
  const info = statSync(path)
  if (!info.isFile() || info.size > MAX_ARCHIVE_BYTES) throw new Error(`请选择不超过 ${MAX_ARCHIVE_MIB} MiB 的世界存档。`)
  return parseWorld(readFileSync(path, 'utf8'))
}

function sample(w: World) {
  const { population, maxGeneration, meanEnergy, meanSize, meanSpeed, meanSense, meanSegments,
    meanLength, meanSwim, meanEffort, chasing, fleeing, guarding } = summarize(w)
  return {
    seed: w.seed, tick: w.tick, ...w.settings, population, food: w.food.length,
    births: w.births, deaths: w.deaths,
    maxGeneration, meanEnergy, meanSize, meanRateGene: meanSpeed, meanSense,
    meanSegments, meanLength, meanSwim, meanEffort, peakGeneration: w.history.peakGeneration, chasing, fleeing, guarding,
  }
}

function main(): void {
  const string = { type: 'string' } as const
  const { values } = parseArgs({
    options: {
      seed: string, load: string, steps: string, light: string, mutation: string, 'at-tick': string,
      save: string, csv: string, lineage: string, events: string, history: string, weights: string, motion: string, social: string,
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    console.log(`npm run simulate -- [--seed N | --load FILE] [--steps N] [--light N] [--mutation N] [--save FILE] [--csv FILE]
[--lineage FILE] [--events FILE] [--history FILE] [--weights FILE] [--motion FILE] [--social FILE] [--at-tick N]
--weights 导出 104 个中枢网络参数，--motion 按关节导出形态参数和 14 个运动神经参数。
--social 按个体导出颚力、护甲、追逃与防御步数、命中与捕食记录、遭遇能量收支和社交网络权重。
--at-tick 从 --load 指定的 V0.4 原生记录回放到该步，之后可替换参数并继续，默认额外推进 0 步。
--lineage 导出族谱，--events 导出生灭、遭遇及干预事件，--history 导出存档内的演化趋势。
默认种子为 42，向前推进 1800 步，每秒 ${TICKS_PER_SECOND} 步。光照范围为 0–2，变异强度范围为 0–3。
可读取浏览器导出的 JSON 存档。输出文件必须为新文件。CSV 包含起点、每个模拟秒和终点的数据。`)
    return
  }
  if (values.seed !== undefined && values.load !== undefined) throw new Error('--seed 与 --load 不能同时使用。')
  const at = values['at-tick']
  if (at !== undefined && values.load === undefined) throw new Error('--at-tick 需要指定 --load 存档。')
  let w = values.load !== undefined
    ? load(values.load)
    : createWorld(parameter('seed', values.seed ?? '42', 0xffff_ffff, true))
  if (at !== undefined) {
    const plan = replayPlan(w)
    const branch = beginReplay(plan)
    advanceReplay(branch, plan, parameter('at-tick', at, plan.end, true))
    verifyReplay(w, branch)
    w = branch
  }
  const steps = parameter('steps', values.steps ?? (at !== undefined ? '0' : '1800'), Number.MAX_SAFE_INTEGER - w.tick, true)
  if (values.light !== undefined) configure(w, { light: parameter('light', values.light, SETTING_MAX.light) })
  if (values.mutation !== undefined) configure(w, { mutation: parameter('mutation', values.mutation, SETTING_MAX.mutation) })

  const outputs = new Set<string>()
  for (const path of [values.save, values.csv, ...REPORTS.map(key => values[key])]) {
    if (path === undefined) continue
    const key = process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
    if (!path.trim() || existsSync(path) || outputs.has(key)) {
      throw new Error(`请为每个输出选择不同的新文件，无法写入「${path}」。`)
    }
    outputs.add(key)
  }

  // Stream per-second CSV independently of the compacted archive trend.
  const fd = values.csv ? openSync(values.csv, 'wx') : undefined
  try {
    if (fd === undefined) {
      stepWorld(w, steps)
    } else {
      writeSync(fd, Object.keys(sample(w)).join(',') + '\n')
      const end = w.tick + steps
      for (;;) {
        writeSync(fd, Object.values(sample(w)).join(',') + '\n')
        if (w.tick === end) break
        stepWorld(w, Math.min(TICKS_PER_SECOND, end - w.tick))
      }
    }
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
  if (values.save) writeFileSync(values.save, serializeWorld(w), { flag: 'wx' })
  for (const report of REPORTS) {
    const path = values[report]
    if (!path) continue
    const file = openSync(path, 'wx')
    try {
      for (const line of csvRows(w, report)) writeSync(file, line + '\n')
    } finally { closeSync(file) }
  }
  console.log(JSON.stringify(sample(w)))
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
