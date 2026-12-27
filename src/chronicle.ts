import { byId, elapsed, text } from './panels.ts'
import { FAMILIES } from './render/animals.ts'
import { currentSamples, isEncounter, timelineReader, type Entry } from './sim/records.ts'
import type { Life } from './sim/history.ts'
import { icon } from './icons.ts'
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
  | 'meanSense' | 'meanSegments' | 'meanLength' | 'meanSwim' | 'meanEffort' | 'chasing' | 'fleeing' | 'guarding'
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
    case 'death': return ['死亡', '#' + life!.id + ' · 寿命 ' + elapsed(event.tick - life!.born) +
      (life!.combat?.killer ? ' · 被 #' + life!.combat.killer + ' 捕食' : ' · 记录摄食 ' + value + ' 次')]
    case 'kill': return ['捕食', '致死命中']
    case 'bite': return ['咬击', '命中']
    case 'block': return ['格挡', '挡住攻击']
  }
}

function row(event: Entry, w: World) {
  const [label, detail] = describe(event, w)
  const headline = `<time>${elapsed(event.tick)}</time><b class="kind-${event.kind}">${label}</b>`
  if (isEncounter(event)) {
    const who = (id: number, role: string) => `<button data-id="${id}" style="--c:${FAMILIES[w.history.lives[id].family].color}"
      title="查看${role} #${id} 的族谱">#${id}</button>`
    const replay = w.history.socialSince !== null ? '' :
      `<button class="recall" data-attacker="${event.id}" data-tick="${event.tick}" title="跟随攻击者，从交手前最多 3 秒开始回放">${icon('play')}回看</button>`
    return `<div class="encounter-row" title="第 ${event.tick} 步">${headline}
      <span class="opponents">${who(event.id, '攻击者')} → ${who(event.target, '防守方')}</span>
      <span class="transfer">损失 ${event.value.toFixed(1)}　回收 ${event.gain.toFixed(1)}</span>${replay}</div>`
  }
  const body = headline + '<span>' + detail + '</span>'
  return event.id ? `<button data-id="${event.id}" title="查看族谱 · 第 ${event.tick} 步">${body}<em>›</em></button>` :
    `<div title="第 ${event.tick} 步">${body}</div>`
}

const PAGE_SIZE = 15
export function installChronicle(current: () => World, pick: (id: number) => void, replay: (tick: number, life?: Life) => void) {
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
  let read = timelineReader()
  let focusId: number | undefined
  let lastStamp = ''
  let lastDraw = -Infinity
  const feed = byId('events')
  const filter = select('event-filter')
  const scope = document.createElement('div')
  scope.id = 'encounter-focus'
  scope.hidden = true
  feed.before(scope)

  function resetRows(id?: number) {
    focusId = id
    page = 0
    read = timelineReader()
    rows = []
    lastStamp = ''
    scope.hidden = id === undefined
    scope.innerHTML = id === undefined ? '' :
      `<span>仅看 <strong>#${id}</strong> 参与的遭遇</span><button>全部个体</button>`
  }

  function matches(e: Entry) {
    const mode = filter.value
    if (focusId !== undefined && (!isEncounter(e) || (focusId !== e.id && focusId !== e.target))) return false
    if (mode === 'encounter') return isEncounter(e)
    const intervention = ['feed', 'light', 'mutation'].includes(e.kind)
    if (mode === 'key') return !intervention && !isEncounter(e) && e.kind !== 'birth' && e.kind !== 'death'
    return mode === 'edit' ? intervention : mode === 'all' || mode === e.kind
  }
  function drawEvents(force = false) {
    const w = current()
    const stamp = [w.births, w.deaths, w.history.events.length, filter.value].join('/')
    if (!force && (lastStamp === stamp || page !== 0)) return
    if (stamp !== lastStamp && page === 0) {
      lastStamp = stamp
      const delta = read(w, founders)
      for (let i = delta.length - 1; i >= 0; i--) if (matches(delta[i])) rows.push(delta[i])
    }
    const pages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE))
    page = Math.max(0, Math.min(pages - 1, page))
    text('event-count', rows.length.toLocaleString() + ' 条')
    text('event-page', (page + 1) + ' / ' + pages)
    byId<HTMLButtonElement>('newer').disabled = !page
    byId<HTMLButtonElement>('older').disabled = page + 1 >= pages
    const end = rows.length - page * PAGE_SIZE
    const slice = rows.slice(Math.max(0, end - PAGE_SIZE), end).reverse()
    feed.innerHTML = slice.length ? slice.map(e => row(e, w)).join('') : '<p class="empty">此类事件尚未发生</p>'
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
  filter.onchange = () => {
    resetRows(['encounter', 'kill', 'bite', 'block'].includes(filter.value) ? focusId : undefined)
    draw(true)
  }
  scope.onclick = e => {
    if ((e.target as Element).closest('button')) { resetRows(); draw(true) }
  }
  byId('newer').onclick = () => { page--; draw(true) }
  byId('older').onclick = () => { page++; draw(true) }
  founderList.onclick = feed.onclick = e => {
    const recall = (e.target as Element).closest<HTMLButtonElement>('[data-attacker]')
    if (recall) {
      const life = current().history.lives[Number(recall.dataset.attacker)]
      replay(Math.max(life.born, Number(recall.dataset.tick) - 3 * TICKS_PER_SECOND), life)
      return
    }
    const item = (e.target as Element).closest<HTMLButtonElement>('[data-id]')
    if (item) pick(Number(item.dataset.id))
  }
  trend.onpointermove = trend.onpointerdown = e => { cursor = e.offsetX; redraw() }
  trend.onclick = e => {
    if (current().history.socialSince !== null) return
    cursor = e.offsetX
    redraw()
    replay(Number(trend.dataset.tick))
  }
  trend.parentElement!.onpointerleave = () => { cursor = undefined; redraw() }
  for (const id of ['span', 'metric']) select(id).onchange = () => { cursor = undefined; redraw() }
  return {
    draw,
    reset(encounters = false, id?: number) {
      resetRows(id)
      lineStamp = ''
      const legacy = current().history.migrated
      trend.title = current().history.socialSince !== null ? '演化趋势' : '点击曲线，从此刻开始回放'
      byId('founder-option').hidden = byId('end-option').hidden = legacy
      if (legacy && select('metric').value === 'founders') select('metric').value = 'population'
      cursor = undefined
      filter.value = encounters ? 'encounter' : 'all'
      byId('chronicle').scrollTop = 0
    },
  }
}
