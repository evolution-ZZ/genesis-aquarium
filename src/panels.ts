import { BEHAVIOR_LABELS, behaviorTarget } from './sim/social.ts'
import { UNIT } from './sim/brain.ts'
import { MAX_ENERGY, TICKS_PER_SECOND, type Creature, type World } from './sim/index.ts'
import { drawPortrait, FAMILIES } from './render/animals.ts'
import { bodyLength } from './sim/morphology.ts'

export const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export function text(id: string, value: string | number) {
  const node = byId(id)
  if (node.textContent !== String(value)) node.textContent = String(value)
}

export function elapsed(tick: number) {
  const s = Math.floor(tick / TICKS_PER_SECOND)
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map(n => String(n).padStart(2, '0')).join(':')
}

const chart = byId<HTMLCanvasElement>('history').getContext('2d')!
const portrait = byId<HTMLCanvasElement>('portrait').getContext('2d')!
function plot(world: World) {
  const { cadence, samples: series } = world.history
  const samples = series.slice(-Math.max(2, 1 + Math.floor(180 * TICKS_PER_SECOND / cadence)))
    .map(s => ({ tick: s.tick, n: s.population }))
  if (samples.at(-1)!.tick !== world.tick) samples.push({ tick: world.tick, n: world.creatures.length })
  const { width: w, height: h } = chart.canvas
  const min = Math.max(0, Math.min(...samples.map(s => s.n)) - 5)
  const max = Math.max(...samples.map(s => s.n)) + 5
  const margin = 48
  const gradient = chart.createLinearGradient(0, 0, 0, h)
  gradient.addColorStop(0, '#5ff5d866')
  gradient.addColorStop(1, '#5ff5d800')
  chart.clearRect(0, 0, w, h)
  chart.fillStyle = '#b8e6ff24'
  for (let j = 0; j < 4; j++) chart.fillRect(margin, 12 + j * (h - 24) / 3, w - margin, 1)
  chart.fillStyle = '#a0b9c8'
  chart.font = '22px "Segoe UI", sans-serif'
  chart.fillText(String(max), 0, 21)
  chart.fillText(String(min), 0, h - 5)
  const start = samples[0].tick
  const span = Math.max(1, samples.at(-1)!.tick - start)
  chart.beginPath()
  for (const s of samples) {
    const x = w - (samples.at(-1)!.tick - s.tick) / span * (w - margin)
    const y = 12 + (max - s.n) / (max - min) * (h - 24)
    if (samples.length === 1) chart.moveTo(margin, y)
    chart.lineTo(x, y)
  }
  chart.strokeStyle = '#69fce2'
  chart.lineWidth = 3
  chart.stroke()
  chart.lineTo(w, h)
  chart.lineTo(margin, h)
  chart.fillStyle = gradient
  chart.fill()
  text('since', elapsed(start))
}

byId('families').innerHTML = FAMILIES.map((f, i) =>
  `<div class="row muted"><span>${f.name}</span><div class="bar"><div id="bar-${i}" style="background:${f.color}"></div></div><b id="count-${i}"></b></div>`
).join('')

function updateStats(world: World) {
  const population = world.creatures.length
  text('current', population)
  text('births', world.births)
  text('deaths', world.deaths)
  const total = world.creatures.reduce((sum, a) => sum + a.energy, 0)
  text('mean', population ? (total / population).toFixed(1) : '—')
  FAMILIES.forEach((_, i) => {
    const count = world.creatures.filter(a => a.family === i).length
    text('count-' + i, count)
    byId('bar-' + i).style.width = count * 100 / Math.max(1, population) + '%'
  })
  for (const [key, mode] of [['chasing','chase'], ['fleeing','flee'], ['guarding','guard']]) {
    text(key, world.creatures.filter(c => c.social.behavior === mode).length)
  }
  plot(world)
}

function updateInspector(a: Creature, world: World) {
  const s = a.social
  const id = behaviorTarget(world, a)
  const target = world.creatures.find(c => c.id === id)
  text('behavior', BEHAVIOR_LABELS[s.behavior])
  text('target', target ? '#' + target.id + '　' + Math.round(Math.hypot(a.x - target.x, a.y - target.y)) + ' 单位' :
    id ? '#' + id + ' 已死亡' : '无邻居')
  text('open-jaw', Math.round(s.bite * 100) + '%')
  text('shield', Math.round(s.guard * 100) + '%')
  text('kills', world.history.lives[a.id].combat!.kills)
  const p = FAMILIES[a.family]
  drawPortrait(portrait, a)
  text('identity', p.name + ' #' + a.id)
  byId('identity').style.color = p.color
  text('heritage', '第 ' + a.generation + ' 代')
  text('energy', a.energy.toFixed(1) + ' / ' + MAX_ENERGY)
  byId('energy-bar').style.width = a.energy / MAX_ENERGY * 100 + '%'
  const turn = a.brain.action[0] / UNIT
  const heading = Math.abs(turn) < .01 ? '直行' : (turn > 0 ? '右' : '左') + Math.round(Math.abs(turn) * 100) + '%'
  text('motor', heading + ' · ' + Math.round(50 + 50 * a.brain.action[1] / UNIT) + '%')
  text('age', elapsed(a.age))
  text('parent', a.parentId === null ? '初始个体' : '#' + a.parentId)
  text('size', (a.shape.links.length + 1) + ' 节 · ' + bodyLength(a.shape, a.genome.size).toFixed(1) + ' 单位')
  text('speed', a.speed.toFixed(1) + ' 单位/秒')
  text('radius', a.genome.sense.toFixed(1) + ' 单位')
}

export function updatePanels(world: World, paused: boolean, selected?: Creature) {
  const extinct = !world.creatures.length
  text('time', elapsed(world.tick))
  text('state', paused ? '已暂停' : extinct ? '已灭绝' : '演化中')
  byId('state').classList.toggle('idle', paused || extinct)
  text('population', world.creatures.length)
  text('food', world.food.length)
  text('generation', extinct ? '—' : Math.max(...world.creatures.map(c => c.generation)))
  if (!byId('stats').hidden) updateStats(world)
  if (selected) updateInspector(selected, world)
  const recent = world.history.events
  let label = '暂无交手', kind = ''
  for (let i = recent.length - 1; i >= 0 && i >= recent.length - 40; i--) {
    const e = recent[i]
    if (e.kind !== 'kill' && e.kind !== 'block' && e.kind !== 'bite') continue
    const verb = e.kind === 'block' ? '挡住' : e.kind === 'kill' ? '捕食' : '咬击'
    label = '#' + (e.kind === 'block' ? e.target : e.id) + ' ' + verb + ' #' + (e.kind === 'block' ? e.id : e.target)
    kind = e.kind
    break
  }
  if (byId('live-contact').dataset.kind !== kind) byId('live-contact').dataset.kind = kind
  text('last-contact', label)
}
