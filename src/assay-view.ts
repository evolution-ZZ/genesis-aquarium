import { fitCanvas } from './chronicle.ts'
import { connectGPU, type GPUInference } from './gpu.ts'
import { byId, text } from './panels.ts'
import { assayCPU, COLS, ROWS, TRIALS } from './sim/assay.ts'
import { UNIT } from './sim/brain.ts'
import { archivedWeights, type Life } from './sim/history.ts'
import type { World } from './sim/index.ts'

interface Surface {
  data: Int32Array
  channel: number
  raster: HTMLCanvasElement
}

const output = byId<HTMLSelectElement>('trial-output')
const canvases = [byId<HTMLCanvasElement>('assay-a'), byId<HTMLCanvasElement>('assay-b')]
const left = 34, right = 19
const power = (raw: number) => Math.round(50 + 50 * raw / UNIT) + '%'
const action = (raw: number) => Math.abs(raw) < 5 ? '直行' : (raw > 0 ? '右转 ' : '左转 ') + Math.round(100 * Math.abs(raw) / UNIT) + '%'

function raster(data: Int32Array, channel: number): Surface {
  const canvas = document.createElement('canvas')
  canvas.width = COLS
  canvas.height = ROWS
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(COLS, ROWS)
  const base = [15, 36, 57], hot = [255, 145, 123], cold = [64, 231, 211]
  for (let i = 0; i < TRIALS; i++) {
    const v = data[i * 2 + channel] / UNIT
    const target = v > 0 ? cold : hot
    for (let k = 0; k < 3; k++) image.data[i * 4 + k] = base[k] + (target[k] - base[k]) * Math.abs(v)
    image.data[i * 4 + 3] = 255
  }
  ctx.putImageData(image, 0, 0)
  return { data, channel, raster: canvas }
}

export function installAssay(activeDevice: () => GPUInference | undefined) {
  let token = 0
  let enabled = false
  let current: Life | undefined
  let parent: Life | undefined
  let grids: Int32Array[] = []
  let plots: Surface[] = []
  let ownDevice: GPUInference | undefined
  let x = 210, y = 50
  let lastWidth = 0
  function paint() {
    if (!plots.length || !enabled) return
    lastWidth = canvases[0].clientWidth
    plots.forEach(({ data, channel, raster }, i) => {
      const { ctx, width, height } = fitCanvas(canvases[i])
      const w = width - left - right, h = height - 26
      ctx.drawImage(raster, left, 0, w, h)
      ctx.font = '11px "Segoe UI", sans-serif'
      ctx.fillStyle = '#b6cada'
      ctx.textAlign = 'right'
      ctx.textBaseline = 'middle'
      ctx.fillText('100', left - 7, 7)
      ctx.fillText('50', left - 7, h / 2)
      ctx.fillText('0', left - 7, h - 6)
      ctx.textAlign = 'center'
      for (let j = 0; j < 5; j++) {
        const px = left + j * w / 4
        ctx.fillText(String(j * 90 - 180) + '°', px, h + 14)
        ctx.fillStyle = '#f0f9ff40'
        ctx.fillRect(px, 0, 1, h)
        ctx.fillStyle = '#b6cada'
      }
      const cx = left + (x + .5) * w / COLS, cy = (y + .5) * h / ROWS
      ctx.fillStyle = '#ffffff99'
      ctx.fillRect(left, cy, w, 1)
      ctx.fillRect(cx, 0, 1, h)
      ctx.beginPath()
      ctx.arc(cx, cy, 4, 0, 2 * Math.PI)
      ctx.fillStyle = '#091f31'
      ctx.fill()
      ctx.strokeStyle = '#fff'
      ctx.stroke()
      const raw = data[(y * COLS + x) * 2 + channel]
      text(i ? 'trial-value-b' : 'trial-value-a', channel ? power(raw) : action(raw))
    })
    text('trial-summary', `食物方位 ${x - 180}°　能量 ${100 - y} / 100`)
  }

  function plot() {
    if (!current || !grids.length) return
    const channel = parent ? Number(output.value) : 0
    output.hidden = !parent
    plots = [raster(grids[0], channel), raster(grids[1] ?? grids[0], parent ? channel : 1)]
    const metric = channel ? '发力' : '转向'
    text('trial-a', `#${current.id} · ${metric}`)
    text('trial-b', parent ? `亲代 #${parent.id} · ${metric}` : `#${current.id} · 发力`)
    text('key-left', parent ? (channel ? '0% 发力' : '左转') : '左转 / 低发力')
    text('key-right', parent ? (channel ? '100% 发力' : '右转') : '右转 / 高发力')
    let summary = '没有可对照的亲代网络，显示同一个体的两种运动意图。'
    if (parent) {
      let difference = 0
      for (let i = channel; i < grids[0].length; i += 2) difference += Math.abs(grids[0][i] - grids[1][i])
      summary = `亲子${metric}输出的平均绝对差为满量程的 ${(difference / (TRIALS * 2 * UNIT) * 100).toFixed(2)}%。`
    }
    text('trial-note', summary + '横轴为食物方位，纵轴为能量。食物在感知半径一半处，游速为 58.5 单位/秒，边界与节律信号为零。每组从零记忆开始，保持输入 10 次，取最后一次输出。只测试中枢意图，实际位移可在身体结构中试游。')
    byId('trial-plots').hidden = false
    paint()
  }

  output.onchange = plot
  for (const c of canvases) c.onpointermove = c.onpointerdown = e => {
    x = Math.min(COLS - 1, Math.max(0, Math.floor((e.offsetX - left) / (c.clientWidth - left - right) * COLS)))
    y = Math.min(ROWS - 1, Math.max(0, Math.floor(e.offsetY / (c.clientHeight - 26) * ROWS)))
    paint()
  }

  async function run(w: World, life: Life, weights: number[]) {
    const rev = ++token
    current = life
    parent = life.parentId !== null && life.mutation !== null ? w.history.lives[life.parentId] : undefined
    const models = [weights]
    if (parent) models.push(archivedWeights(w, parent.id))
    byId('trial-plots').hidden = true
    text('net-backend', '正在并行计算…')
    text('trial-summary', '每个网络 36,461 组条件')
    plots = []
    grids = []
    try {
      let device = activeDevice() ?? ownDevice
      if (!device) {
        const temp = await connectGPU(() => { ownDevice = undefined })
        if (token !== rev) { temp.destroy(); return }
        device = ownDevice = temp
      }
      const computed = await Promise.all(models.map(model => device.assay(model)))
      if (token !== rev) return
      grids = computed
      text('net-backend', 'WebGPU · 36,461 组 / 网络')
    } catch {
      if (token !== rev) return
      grids = models.map(assayCPU)
      text('net-backend', 'GPU 不可用 · CPU 计算')
    }
    plot()
  }

  function set(value: boolean) {
    enabled = value
    text('net-title', value ? '感知实验' : '循环神经网络')
    text('experiment-label', value ? '返回网络' : 'GPU 感知实验')
    byId('connections').hidden = value
    byId('experiment-view').hidden = !value
    if (!value) {
      token++
      ownDevice?.destroy()
      ownDevice = undefined
      current = undefined
      grids = []
      plots = []
    }
  }
  byId('experiment').onclick = () => set(!enabled)
  return {
    draw(w: World, life: Life, weights: number[]) {
      if (!enabled) return false
      if (current !== life) void run(w, life, weights)
      else if (lastWidth !== canvases[0].clientWidth) paint()
      return true
    },
    close: () => set(false),
  }
}
