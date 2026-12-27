import { fitCanvas } from './chronicle.ts'
import { byId, text } from './panels.ts'
import { FAN_IN, HIDDEN, INPUT_NAMES, INPUTS, OUTPUTS, READOUT, UNIT, WEIGHT, type Brain } from './sim/brain.ts'

const plot = byId<HTMLCanvasElement>('brain-plot')
const cool = '#65f7d6'
const warm = '#ff9c98'
const signed = (n: number) => (n > 0 ? '+' : '') + n.toFixed(2)
const labels = [...INPUT_NAMES, ...Array.from({ length: HIDDEN }, (_, i) => 'H' + (i + 1)), '转向', '发力']
let focus = INPUTS
let points: { x: number; y: number }[] = []
let previousWeights: number[] | undefined
let previousFocus: number | undefined

plot.onpointerdown = e => {
  let best = 26
  for (let j = 0; j < points.length; j++) {
    const { x, y } = points[j]
    const d = Math.hypot(x - e.offsetX, y - e.offsetY)
    if (d < best) { focus = j; best = d }
  }
}

function describeWeights(weights: number[]) {
  if (previousWeights === weights && previousFocus === focus) return
  previousWeights = weights
  previousFocus = focus
  const chips: string[] = []
  function chip(label: string, w: number) {
    const value = w / WEIGHT
    const display = (w > 0 ? '+' : '') + value.toFixed(3)
    chips.push(`<span title="${label}　${value}">${label} <b style="color:${w >= 0 ? cool : warm}">${display}</b></span>`)
  }
  if (focus < INPUTS) {
    for (let h = 0; h < HIDDEN; h++) chip('→ H' + (h + 1), weights[h * FAN_IN + focus])
  } else if (focus < INPUTS + HIDDEN) {
    const row = (focus - INPUTS) * FAN_IN
    for (let j = 0; j < FAN_IN - 1; j++) chip((j < INPUTS ? '' : '上次 ') + labels[j], weights[row + j])
    chip('偏置', weights[row + FAN_IN - 1])
  } else {
    const row = READOUT + (focus - INPUTS - HIDDEN) * (HIDDEN + 1)
    for (let j = 0; j < HIDDEN; j++) chip('H' + (j + 1), weights[row + j])
    chip('偏置', weights[row + HIDDEN])
  }
  const direction = focus < INPUTS ? '输出权重' : '输入权重'
  byId('neuron').innerHTML = `<div class="section-head"><strong>${labels[focus]} · ${direction}</strong>
    <span>点击节点切换</span></div><div class="weight-list">${chips.join('')}</div>`
}

export function networkPlot(weights: number[], brain: Brain | undefined, gpu: string | undefined) {
  const { ctx, width, height } = fitCanvas(plot)
  if (width < 150) return
  const live = !!brain
  const values = brain ? [...brain.inputs, ...brain.memory, ...brain.action] : []
  text('net-backend', live ? (gpu ? 'WebGPU' : 'CPU') + ' · 10 Hz · 中枢 104 参数' : '历史权重 · 无实时信号')
  const tiny = width < 440
  const padding = tiny ? 80 : 125
  const xs = [padding, width * .5 + (tiny ? 0 : 9), width - (tiny ? 66 : 105)]
  const start = 44
  const end = height - 22
  points = []
  ctx.textBaseline = 'middle'
  ctx.font = (tiny ? '11px' : '13px') + ' "Segoe UI", "Microsoft YaHei", sans-serif'
  const numbers = [INPUTS, HIDDEN, OUTPUTS]
  const names = ['局部感知', '循环记忆', '运动输出']
  numbers.forEach((n, layer) => {
    ctx.textAlign = 'center'
    ctx.fillStyle = '#99b8cd'
    ctx.fillText(names[layer] + ' · ' + n, xs[layer], 12)
    for (let j = 0; j < n; j++) {
      const space = (end - start) / (n === 2 ? 2.2 : n === HIDDEN ? 6.2 : n - 1)
      points.push({ x: xs[layer], y: (start + end) / 2 + (j - (n - 1) / 2) * space })
    }
  })

  function edge(from: number, to: number, weight: number, recur = false) {
    if (weight === 0) return
    const a = points[from], b = points[to]
    const focused = from === focus || to === focus
    const strength = Math.min(1, Math.abs(weight / WEIGHT))
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.strokeStyle = weight > 0 ? cool : warm
    ctx.lineWidth = .55 + 1.75 * Math.sqrt(strength)
    ctx.globalAlpha = (focused ? .33 : .085) + Math.sqrt(strength) * (focused ? .65 : .48)
    if (recur) {
      if (from === to) {
        ctx.bezierCurveTo(a.x + 39, a.y - 21, a.x + 39, a.y + 21, b.x, b.y)
      } else {
        const bend = (from < to ? -1 : 1) * (18 + Math.abs(a.y - b.y) * .28)
        ctx.quadraticCurveTo(a.x + bend, (a.y + b.y) / 2, b.x, b.y)
      }
    } else {
      const mid = (a.x + b.x) * .5
      ctx.bezierCurveTo(mid, a.y, mid, b.y, b.x, b.y)
    }
    ctx.stroke()
  }
  for (let h = 0; h < HIDDEN; h++) {
    for (let j = 0; j < INPUTS + HIDDEN; j++) edge(j, INPUTS + h, weights[h * FAN_IN + j], j >= INPUTS)
    for (let a = 0; a < OUTPUTS; a++) edge(INPUTS + h, INPUTS + HIDDEN + a, weights[READOUT + a * (HIDDEN + 1) + h])
  }
  ctx.globalAlpha = 1
  points.forEach(({ x, y }, j) => {
    const value = values[j] / UNIT
    const input = j < INPUTS, output = j >= INPUTS + HIDDEN
    const color = !live ? '#658296' : value >= 0 ? cool : warm
    const r = input ? 6 : output ? 10 : 12
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 2 * Math.PI)
    ctx.fillStyle = '#092436'
    ctx.fill()
    ctx.fillStyle = color
    ctx.globalAlpha = live ? .1 + .65 * Math.abs(value) : .1
    ctx.fill()
    ctx.globalAlpha = 1
    ctx.strokeStyle = color
    ctx.lineWidth = 1.25
    ctx.stroke()
    if (j === focus) {
      ctx.beginPath()
      ctx.arc(x, y, r + 3.5, 0, Math.PI * 2)
      ctx.strokeStyle = '#e6f8ffbc'
      ctx.stroke()
    }
    ctx.fillStyle = '#ecfaff'
    if (input) {
      ctx.textAlign = 'right'
      ctx.fillText(labels[j], x - (tiny ? 13 : 56), y - (tiny ? 6 : 0))
      ctx.fillStyle = color
      if (live) ctx.fillText(signed(value), x - 14, y + (tiny ? 7 : 0))
    } else if (output) {
      ctx.textAlign = 'left'
      ctx.fillText(labels[j], x + 20, y - 10)
      ctx.fillStyle = color
      if (live) ctx.fillText(j === INPUTS + HIDDEN ? signed(value) : Math.round(50 + 50 * value) + '%', x + 20, y + 11)
    } else {
      ctx.textAlign = 'center'
      ctx.fillText(labels[j], x, y)
      if (live) {
        ctx.textAlign = 'right'
        ctx.fillStyle = '#071927e6'
        ctx.fillRect(x - 57, y - 9, 39, 17)
        ctx.fillStyle = color
        ctx.fillText(signed(value), x - 20, y)
      }
    }
  })
  describeWeights(weights)
}
