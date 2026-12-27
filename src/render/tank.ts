import { HEIGHT, WIDTH, TICKS_PER_SECOND, type Creature, type World } from '../sim/index.ts'
import { createHabitat } from './habitat.ts'
import { drawCreature, FAMILIES } from './animals.ts'
import { focusRadius, sightLabel, sightLine } from './encounters.ts'
import { spine } from '../sim/body.ts'
import { behaviorTarget } from '../sim/social.ts'

type Point = { x: number; y: number }

const limit = (n: number, max: number) => Math.max(0, Math.min(max, n))

/** Map the complete tank onto the display. On portrait screens rotate only the
 * simulation plane; the light source and UI stay upright. Units are CSS pixels. */
export class Camera {
  width = 0
  height = 0
  zoom = 1
  x = 0
  y = 0
  get vertical() { return this.height > this.width }
  get inset() { return this.width <= 700 && this.vertical ? Math.min(106, this.height * .2) : Math.min(54, this.height * .065) }
  get baseScale() { return Math.sqrt((this.height - 2 * this.inset) * this.width / (WIDTH * HEIGHT)) }
  get scale() { return this.baseScale * this.zoom }

  project({ x, y }: Point): Point {
    const u = this.vertical ? 1 - y / HEIGHT : x / WIDTH
    const v = this.vertical ? x / WIDTH : y / HEIGHT
    return {
      x: (12 + u * (this.width - 24)) * this.zoom - this.x,
      y: (this.inset + v * (this.height - 2 * this.inset)) * this.zoom - this.y,
    }
  }
  unproject({ x, y }: Point): Point {
    const u = ((x + this.x) / this.zoom - 12) / (this.width - 24)
    const v = ((y + this.y) / this.zoom - this.inset) / (this.height - 2 * this.inset)
    return { x: (this.vertical ? v : u) * WIDTH, y: (this.vertical ? 1 - u : v) * HEIGHT }
  }
  setOffset(x: number, y: number) {
    this.x = limit(x, this.width * (this.zoom - 1))
    this.y = limit(y, this.height * (this.zoom - 1))
  }
  magnify(value: number, x = this.width / 2, y = this.height / 2) {
    const zoom = Math.max(1, Math.min(4, value))
    const factor = zoom / this.zoom
    this.zoom = zoom
    this.setOffset((this.x + x) * factor - x, (this.y + y) * factor - y)
  }
  center(target: Point) {
    const { x, y } = this.project(target)
    this.setOffset(this.x + x - this.width / 2, this.y + y - this.height / 2)
  }
  angle(a: number) {
    const angle = this.vertical ? a + Math.PI / 2 : a
    const sx = (this.width - 24) / (this.vertical ? HEIGHT : WIDTH)
    const sy = (this.height - 2 * this.inset) / (this.vertical ? WIDTH : HEIGHT)
    return Math.atan2(Math.sin(angle) * sy, Math.cos(angle) * sx)
  }
}

function nutrient() {
  const img = document.createElement('canvas')
  img.width = img.height = 64
  const c = img.getContext('2d')!
  const g = c.createRadialGradient(32, 32, 0, 32, 32, 32)
  g.addColorStop(0, '#ffffda')
  g.addColorStop(.105, '#ffef9f')
  g.addColorStop(.16, '#ffdb62d9')
  g.addColorStop(.22, '#ffcf4466')
  g.addColorStop(.5, '#f6c3421e')
  g.addColorStop(1, '#f6b64500')
  c.fillStyle = g
  c.fillRect(0, 0, 64, 64)
  return img
}

export function createTank(canvas: HTMLCanvasElement) {
  const camera = new Camera()
  const ctx = canvas.getContext('2d', { alpha: false })!
  const habitat = createHabitat()
  const particle = nutrient()
  let dpr = 1
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2)
    camera.width = canvas.clientWidth
    camera.height = canvas.clientHeight
    canvas.width = Math.round(camera.width * dpr)
    canvas.height = Math.round(camera.height * dpr)
    camera.magnify(1)
  }
  resize()

  function pick(world: World, pos: Point) {
    let chosen: Creature | undefined
    let nearest = Infinity
    for (const a of world.creatures) {
      let prev = camera.project(a)
      const scale = a.genome.size * camera.scale
      const d = Math.hypot(prev.x - pos.x, prev.y - pos.y)
      if (d > 170 * scale + 20) continue
      const points = spine(a)
      for (let i = 0; i < points.length; i++) {
        const next = camera.project(points[i])
        const dx = next.x - prev.x, dy = next.y - prev.y
        const t = Math.min(1, Math.max(0, ((pos.x - prev.x) * dx + (pos.y - prev.y) * dy) / (dx * dx + dy * dy)))
        const dist = Math.hypot(pos.x - prev.x - t * dx, pos.y - prev.y - t * dy)
        const g = a.shape.links[i - 1]
        const width = i === 0 ? 13 : g.depth + g.fin + (i === points.length - 1 ? 8 : 1)
        if (dist < nearest && dist < Math.max(12, width * scale)) {
          chosen = a
          nearest = dist
        }
        prev = next
      }
    }
    return chosen
  }

  function mark(a: Creature, selected: boolean, sense: boolean) {
    const { x, y } = camera.project(a)
    const color = FAMILIES[a.family].color
    const r = focusRadius(camera, a)
    ctx.save()
    if (sense && selected) {
      const { sense: radius } = a.genome
      const rx = (camera.width - 24) * camera.zoom / (camera.vertical ? HEIGHT : WIDTH)
      const ry = (camera.height - 2 * camera.inset) * camera.zoom / (camera.vertical ? WIDTH : HEIGHT)
      ctx.beginPath()
      ctx.ellipse(x, y, radius * rx, radius * ry, 0, 0, Math.PI * 2)
      ctx.fillStyle = color + '0e'
      ctx.fill()
      ctx.strokeStyle = color + '80'
      ctx.setLineDash([4, 6])
      ctx.stroke()
      ctx.setLineDash([])
    }
    ctx.beginPath()
    ctx.arc(x, y, r, 0, Math.PI * 2)
    ctx.lineWidth = selected ? 1.6 : 1
    ctx.strokeStyle = selected ? color : '#ffffff99'
    ctx.stroke()
    ctx.restore()
  }

  function render(world: World, selected: Creature | undefined, hover: number | null, sense: boolean, food: boolean) {
    const { width, height, zoom, scale } = camera
    const t = world.tick / TICKS_PER_SECOND
    ctx.setTransform(width * dpr * zoom / WIDTH, 0, 0, height * dpr * zoom / HEIGHT, -camera.x * dpr, -camera.y * dpr)
    habitat(ctx, t)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    if (world.settings.light !== 1) {
      const light = world.settings.light
      ctx.fillStyle = light < 1 ? `rgba(0,5,20,${(1 - light) * .65})` : `rgba(46,188,211,${(light - 1) * .13})`
      ctx.fillRect(0, 0, width, height)
    }
    if (food) {
      for (const f of world.food) {
        const { x, y } = camera.project(f)
        const r = Math.max(7, scale * (10 + (f.id % 8) * .94 + 1.2 * Math.sin(f.id + t * 2)))
        ctx.drawImage(particle, x - r, y - r, r * 2, r * 2)
      }
    }
    const targetId = selected && sense ? behaviorTarget(world, selected) : null
    const target = targetId ? world.creatures.find(c => c.id === targetId) : undefined
    if (selected) mark(selected, true, sense)
    if (selected && target) sightLine(ctx, camera, selected, target, t)
    for (const a of world.creatures) {
      const { x, y } = camera.project(a)
      const pad = 172 * scale
      if (x < -pad || x > width + pad || y < -pad || y > height + pad) continue
      if (a.id === hover && selected !== a) mark(a, false, false)
      ctx.save()
      ctx.translate(x, y)
      ctx.scale((width - 24) * zoom / (camera.vertical ? HEIGHT : WIDTH),
        (height - 2 * camera.inset) * zoom / (camera.vertical ? WIDTH : HEIGHT))
      ctx.rotate(a.angle + (camera.vertical ? Math.PI / 2 : 0))
      ctx.globalAlpha = .64 + Math.min(1, a.energy / 30) * .36
      drawCreature(ctx, a, t, a.genome.size)
      ctx.restore()
    }
    if (selected && target) sightLabel(ctx, camera, selected, target)
  }
  return { camera, resize, render, pick }
}
