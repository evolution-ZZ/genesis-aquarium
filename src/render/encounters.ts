import type { Creature } from '../sim/index.ts'
import { spine } from '../sim/body.ts'
import { BEHAVIOR_LABELS, type Behavior } from '../sim/social.ts'
import type { Camera } from './tank.ts'

const inks: Record<Behavior, string> = {
  idle: '#bddfeb', chase: '#ffcc73', flee: '#75f9dc', guard: '#83d9ff', bite: '#ff9377',
}
type Paint = CanvasRenderingContext2D
export const focusRadius = (camera: Camera, subject: Creature) => Math.max(14, 16 * subject.genome.size * camera.scale)
const contactRadius = (camera: Camera, subject: Creature) => Math.max(11, 15 * subject.genome.size * camera.scale)

/** Only the selected animal gets a sight line. All marks use screen units
 * so they retain the same weight during zoom, following and replay. */
export function sightLine(ctx: Paint, camera: Camera, observer: Creature, target: Creature, seconds: number) {
  const from = camera.project(observer), to = camera.project(target)
  const { behavior } = observer.social
  const dx = to.x - from.x, dy = to.y - from.y
  const d = Math.hypot(dx, dy)
  const r = contactRadius(camera, target)
  const start = focusRadius(camera, observer)
  const hue = inks[behavior]
  ctx.save()
  ctx.strokeStyle = ctx.fillStyle = hue
  ctx.lineWidth = 1.45
  ctx.lineCap = 'round'
  if (d > start + r + 3) {
    const direction = behavior === 'flee' ? -1 : behavior === 'chase' || behavior === 'bite' ? 1 : 0
    ctx.save()
    ctx.translate(from.x, from.y)
    ctx.rotate(Math.atan2(dy, dx))
    ctx.setLineDash([4, 5])
    ctx.lineDashOffset = -direction * (seconds * 27 % 9)
    ctx.beginPath()
    ctx.moveTo(start, 0)
    ctx.lineTo(d - r, 0)
    ctx.stroke()
    if (direction && d > start + r + 16) {
      const mid = (start + d - r) * .5
      ctx.beginPath()
      ctx.moveTo(mid - direction * 4, -4.5)
      ctx.lineTo(mid + direction * 5, 0)
      ctx.lineTo(mid - direction * 4, 4.5)
      ctx.closePath()
      ctx.fill()
    }
    ctx.restore()
  }
  // Four brackets leave the centre clear even at the instant of contact.
  for (let i = 0; i < 4; i++) {
    const angle = Math.PI * .5 * i
    ctx.beginPath()
    ctx.arc(to.x, to.y, r, angle - .38, angle + .38)
    ctx.stroke()
  }
  ctx.restore()
}

export function sightLabel(ctx: Paint, camera: Camera, observer: Creature, target: Creature) {
  const to = camera.project(target)
  const { width, height } = camera
  const { behavior } = observer.social
  const r = contactRadius(camera, target)
  if (to.x < -r || to.x > width + r || to.y < -r || to.y > height + r) return
  const label = (behavior === 'idle' ? '感知' : BEHAVIOR_LABELS[behavior]) + '  #' + target.id
  ctx.save()
  ctx.font = '600 12px "Segoe UI", "Microsoft YaHei UI", sans-serif'
  const w = Math.ceil(ctx.measureText(label).width) + 20
  // A tail can curl across a label even when both heads are clear. Fit
  // around both articulated spines and reserve space for the display bars.
  const margin = Math.min(height * .19, camera.inset + 22)
  const points = [observer, target, ...spine(observer), ...spine(target)].map(p => camera.project(p))
  let x = 0, y = 0, best = Infinity
  const dx = w / 2 + r + 9, dy = r + 19
  for (const [ox, oy] of [[0, -dy], [0, dy], [dx, 0], [-dx, 0]]) {
    const cx = Math.max(w / 2 + 4, Math.min(width - w / 2 - 4, to.x + ox))
    const cy = Math.max(margin, Math.min(height - margin, to.y + oy))
    let penalty = Math.hypot(cx - to.x - ox, cy - to.y - oy)
    for (const [i, p] of points.entries()) {
      const h = Math.max(0, Math.abs(p.x - cx) - w / 2)
      const v = Math.max(0, Math.abs(p.y - cy) - 11)
      const overlap = Math.max(0, (i < 2 ? r : r * .55) - Math.hypot(h, v))
      penalty += overlap * (i < 2 ? 8 : 1)
    }
    if (penalty < best) { best = penalty; x = cx; y = cy }
    if (best === 0) break
  }
  ctx.beginPath()
  if (ctx.roundRect) ctx.roundRect(x - w / 2, y - 11, w, 22, 8)
  else ctx.rect(x - w / 2, y - 11, w, 22)
  ctx.fillStyle = '#041729ed'
  ctx.fill()
  ctx.strokeStyle = inks[behavior] + '9e'
  ctx.lineWidth = 1
  ctx.stroke()
  ctx.fillStyle = inks[behavior]
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(label, x, y)
  ctx.restore()
}
