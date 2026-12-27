import { byId, elapsed, text } from './panels.ts'
import { FAMILIES } from './render/animals.ts'
import { currentSamples, timeline, type Entry } from './sim/records.ts'
import { founderIndex } from './sim/founders.ts'
import { beatHz } from './sim/body.ts'
import { TICKS_PER_SECOND, type World } from './sim/index.ts'

export function fitCanvas(canvas: HTMLCanvasElement) {
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  const dpr = Math.min(2, window.devicePixelRatio || 1)
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
  }
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, height)
  return { width, height, ctx }
}

type Metric = 'population' | 'founders' | 'food' | 'maxGeneration' | 'meanEnergy' | 'meanSize' | 'meanSpeed'
  | 'meanSense' | 'meanSegments' | 'meanLength' | 'meanSwim' | 'meanEffort'
const select = (id: string) => byId<HTMLSelectElement>(id)
const trend = byId<HTMLCanvasElement>('trend')
const founderList = byId('founder-list')
function plot(world: World, founders: ReturnType<typeof founderIndex>, cursor?: number) {
  const metric = select('metric').value as Metric
  const { width, height, ctx } = fitCanvas(trend)
  if (width < 100) return
  const seconds = Number(select('span').value)
  const all = currentSamples(world)
  const since = Math.max(0, world.tick - seconds * TICKS_PER_SECOND)
  const i = seconds ? Math.max(0, all.findIndex(s => s.tick >= since) - 1) : 0
  // Use exact extinction ticks even after a long run's trend is downsampled.
  const samples = metric === 'founders' && founders
    ? [all[i].tick, ...new Set(founders.ended.map(e => e.tick).filter(t => t > all[i].tick && t < world.tick)), world.tick]
      .map(tick => ({ tick, value: founders.countAt(tick) }))
    : all.slice(i).flatMap(s => {
      if (metric === 'founders') return []
      const value = s[metric]
      if (value === null || (metric === 'meanSpeed' && world.history.motionSince !== null && s.tick < world.history.motionSince)) return []
      return [{ tick: s.tick, value: metric === 'meanSpeed' && s.population ? beatHz(value) : value }]
    })
  if (!samples.length) return
  const first = samples[0].tick
  const duration = Math.max(1, world.tick - first)
  const values = samples.map(s => s.value)
  const precision = metric === 'meanSize' ? 3 : ['meanSegments','meanEffort','meanSpeed'].includes(metric) ? 2 : metric.startsWith('mean') ? 1 : 0
  const fmt = (n: number) => n.toFixed(precision)
  const low = Math.min(...values), high = Math.max(...values)
  const pad = Math.max(10 ** -precision, (high - low) * .15)
  const min = precision ? Math.max(0, low - pad) : Math.max(0, Math.floor(low - pad))
  const max = precision ? high + pad : min + 4 * Math.ceil((high + pad - min) / 4)
  const left = 49, right = width - 12, top = 13, bottom = height - 29
  const x = (tick: number) => left + (tick - first) / duration * (right - left)
  const y = (v: number) => bottom - (v - min) / (max - min) * (bottom - top)
  ctx.font = '12px "Segoe UI", sans-serif'
  ctx.fillStyle = '#9fb7c9'
  ctx.textAlign = 'right'
  for (let n = 0; n <= 4; n++) {
    const v = min + n / 4 * (max - min)
    ctx.fillText(fmt(v), left - 9, y(v) + 4)
    ctx.fillStyle = '#bedfff18'
    ctx.fillRect(left, y(v), right - left, 1)
    ctx.fillStyle = '#9fb7c9'
  }
  const labels = Math.min(Math.max(1, Math.floor((right - left) / 120)), Math.floor(duration / TICKS_PER_SECOND))
  for (let n = 0; n <= labels; n++) {
    const t = first + duration * n / Math.max(1, labels)
    ctx.textAlign = n === 0 ? 'left' : n === labels ? 'right' : 'center'
    ctx.fillText(elapsed(t), x(t), height - 6)
  }
  const fade = ctx.createLinearGradient(0, top, 0, bottom)
  fade.addColorStop(0, '#54e9c659')
  fade.addColorStop(1, '#54e9c600')
  ctx.beginPath()
  let focus = samples.at(-1)!
  let prior = samples[0].value
  for (const s of samples) {
    const px = x(s.tick)
    if (cursor !== undefined && Math.abs(cursor - px) < Math.abs(cursor - x(focus.tick))) focus = s
    if (metric === 'founders') ctx.lineTo(px, y(prior))
    ctx.lineTo(px, y(s.value))
    prior = s.value
  }
  ctx.strokeStyle = '#65edd0'
  ctx.lineWidth = 1.7
  ctx.stroke()
  ctx.lineTo(x(world.tick), bottom)
  ctx.lineTo(left, bottom)
  ctx.fillStyle = fade
  ctx.fill()
  founderList.hidden = metric !== 'founders'
  if (metric === 'founders' && founders) {
    const tick = cursor === undefined ? world.tick :
      Math.min(world.tick, first + Math.round(duration * Math.max(0, cursor - left) / (right - left)))
    const lines = founders.composition(tick)
    focus = { tick, value: lines.length }
    const top = lines.slice(0, 6)
    const key = top.map(l => l.root.id + '/' + l.count).join(',') + ':' + lines.length
    if (founderList.dataset.key !== key) {
      founderList.dataset.key = key
      founderList.innerHTML = (lines.length ? '此时各谱系存活数' : '此时已无存活谱系') +
        top.map(({ root, count }) => `<button data-id="${root.id}" style="--c:${FAMILIES[root.family].color}" title="查看创始个体 #${root.id} 的族谱"><b>#${root.id}</b>${count}</button>`).join('') +
        (lines.length > top.length ? `另 ${lines.length - top.length} 条` : '')
    }
  }
  const px = x(focus.tick)
  ctx.fillStyle = '#83ffde70'
  ctx.fillRect(px, top, 1, bottom - top)
  ctx.beginPath()
  ctx.arc(px, y(focus.value), 4.2, 0, Math.PI * 2)
  ctx.fillStyle = '#baffed'
  ctx.fill()
  text('plot-value', elapsed(focus.tick) + '　' + fmt(focus.value))
  trend.dataset.tick = String(focus.tick)
}

function describe(event: Entry, world: World): [string, string] {
  const value = event.value
  const life = event.id ? world.history.lives[event.id] : undefined
  switch (event.kind) {
    case 'start': return ['创生', '初始种群 · ' + value + ' 个体']
    case 'upgrade': return ['迁移', '从 V0.1 载入 ' + value + ' 个体，开始记录']
    case 'generation': return ['新世代', '首次观察到第 ' + value + ' 代 · #' + event.id]
    case 'lost': return ['消失', FAMILIES[value].name + ' 群体已无存活个体']
    case 'lineage': return ['谱系', '创始个体 #' + event.id + ' 的谱系消失 · 历代共 ' + value + ' 个体']
    case 'morph': return [value > 0 ? '增节' : '减节',
      `#${life!.parentId} → #${life!.id} · ${life!.segments! - value} 节 → ${life!.segments} 节`]
    case 'extinct': return ['灭绝', '全部个体死亡']
    case 'light': return ['环境', '光照调至 ' + value + ' ×']
    case 'mutation': return ['环境', '变异幅度调至 ' + value + ' ×']
    case 'feed': return ['投喂', '投放 ' + value + ' 颗食物']
    case 'birth': return ['出生', '#' + life!.parentId + ' 繁殖出 #' + life!.id + ' · 第 ' + life!.generation + ' 代']
    case 'death': return ['死亡', '#' + life!.id + ' · 寿命 ' + elapsed(event.tick - life!.born) + ' · 记录摄食 ' + value + ' 次']
  }
}

const PAGE_SIZE = 15
export function installChronicle(current: () => World, pick: (id: number) => void, replay: (tick: number) => void) {
  let page = 0
  let cursor: number | undefined
  let founders: ReturnType<typeof founderIndex>
  let lineStamp = ''
  function redraw() {
    const w = current()
    const stamp = w.births + '/' + w.deaths
    if (stamp !== lineStamp) {
      founders = founderIndex(w.history)
      lineStamp = stamp
    }
    plot(w, founders, cursor)
  }
  let rows: Entry[] = []
  let lastStamp = ''
  let lastDraw = -Infinity
  const feed = byId('events')
  const filter = select('event-filter')
  function drawEvents(force = false) {
    const w = current()
    const stamp = [w.births, w.deaths, w.history.events.length, filter.value].join('/')
    if (!force && (lastStamp === stamp || page !== 0)) return
    if (stamp !== lastStamp && page === 0) {
      lastStamp = stamp
      const mode = filter.value
      rows = timeline(w.history, founders).filter(e => {
        const intervention = ['feed', 'light', 'mutation'].includes(e.kind)
        if (mode === 'key') return !intervention && e.kind !== 'birth' && e.kind !== 'death'
        return mode === 'edit' ? intervention : mode === 'all' || mode === e.kind
      })
    }
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
    page = Math.max(0, Math.min(pages - 1, page))
    text('event-count', rows.length.toLocaleString() + ' 条')
    text('event-page', (page + 1) + ' / ' + pages)
    byId<HTMLButtonElement>('newer').disabled = !page
    byId<HTMLButtonElement>('older').disabled = page + 1 >= pages
    const slice = rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE)
    feed.innerHTML = slice.length ? slice.map(e => {
      const [label, detail] = describe(e, w)
      const body = `<time>${elapsed(e.tick)}</time><b class="kind-${e.kind}">${label}</b><span>${detail}</span>`
      return e.id ? `<button data-id="${e.id}" title="查看族谱 · 第 ${e.tick} 步">${body}<em>›</em></button>` :
        `<div title="第 ${e.tick} 步">${body}</div>`
    }).join('') : '<p class="empty">此类事件尚未发生</p>'
  }

  function draw(force = false) {
    if (!force && performance.now() - lastDraw < 300) return
    lastDraw = performance.now()
    const w = current()
    text('desk-living', w.creatures.length)
    text('desk-births', w.births.toLocaleString())
    text('desk-deaths', w.deaths.toLocaleString())
    text('desk-generation', w.history.peakGeneration || '—')
    redraw()
    drawEvents(force)
  }
  filter.onchange = () => { page = 0; drawEvents(true) }
  byId('newer').onclick = () => { page--; drawEvents(true) }
  byId('older').onclick = () => { page++; drawEvents(true) }
  founderList.onclick = feed.onclick = e => {
    const item = (e.target as Element).closest<HTMLButtonElement>('[data-id]')
    if (item) pick(Number(item.dataset.id))
  }
  trend.onpointermove = trend.onpointerdown = e => { cursor = e.offsetX; redraw() }
  trend.onclick = e => {
    if (current().history.motionSince !== null) return
    cursor = e.offsetX
    redraw()
    replay(Number(trend.dataset.tick))
  }
  trend.parentElement!.onpointerleave = () => { cursor = undefined; redraw() }
  for (const id of ['span', 'metric']) select(id).onchange = () => { cursor = undefined; redraw() }
  return {
    draw,
    reset() {
      page = 0
      lastStamp = ''
      lineStamp = ''
      const legacy = current().history.migrated
      trend.title = current().history.motionSince !== null ? '演化趋势' : '点击曲线，从此刻开始回放'
      byId('founder-option').hidden = byId('end-option').hidden = legacy
      if (legacy && select('metric').value === 'founders') select('metric').value = 'population'
      cursor = undefined
      filter.value = 'all'
      byId('chronicle').scrollTop = 0
    },
  }
}
