import type { Creature } from '../sim/index.ts'
import { HEAD_LENGTH } from '../sim/morphology.ts'
import { COOLDOWN } from '../sim/social.ts'
import { jawReach, OPEN, SHIELD } from '../sim/encounters.ts'

type Paint = CanvasRenderingContext2D
type Color = string | CanvasGradient
type Equipment = Pick<Creature['social'], 'genes'> &
  Partial<Pick<Creature['social'], 'bite' | 'guard' | 'pain' | 'cooldown'>>
export type Specimen = Pick<Creature, 'id' | 'family' | 'genome'> &
  Partial<Pick<Creature, 'shape' | 'body'>> & { social?: Equipment }

// Colour is a lineage tag. The widths, lengths, number of plates, actuated
// cables and all rotations come from the phenotype and the current joints.
export const FAMILIES = [
  { name: '冰蓝', color: '#42dcff', edge: '#ceffff', dark: '#1868ff' },
  { name: '琥珀', color: '#ffba56', edge: '#fff8c7', dark: '#f24c18' },
  { name: '紫藤', color: '#c094ff', edge: '#ffecff', dark: '#812cff' },
  { name: '薄荷', color: '#46ffd0', edge: '#dcfff5', dark: '#00ba85' },
  { name: '珊瑚', color: '#ff7295', edge: '#ffece9', dark: '#fb275b' },
]
type Ink = typeof FAMILIES[number]
const tau = Math.PI * 2

function oval(c: Paint, x: number, y: number, rx: number, ry: number, fill: Color) {
  c.fillStyle = fill
  c.beginPath()
  c.ellipse(x, y, rx, ry, 0, 0, tau)
  c.fill()
}
function stroke(c: Paint, ink: Color, width: number) {
  c.lineWidth = width
  c.strokeStyle = ink
  c.stroke()
}
function poly(c: Paint, ink: Color, ...points: number[]) {
  c.beginPath()
  for (let p = 0; p < points.length; p += 2) c.lineTo(points[p], points[p + 1])
  c.closePath()
  c.fillStyle = ink
  c.fill()
}
function trace(c: Paint, ink: Color, weight: number, ...points: number[]) {
  c.beginPath()
  for (let p = 0; p < points.length; p += 2) c.lineTo(points[p], points[p + 1])
  stroke(c, ink, weight)
}
function fill(c: Paint, x: number, y: number, x1: number, y1: number, ...colors: string[]) {
  const g = c.createLinearGradient(x, y, x1, y1)
  colors.forEach((v, i) => g.addColorStop(i / (colors.length - 1), v))
  return g
}

export interface Pose {
  x: number
  y: number
  angle: number
  endX: number
  endY: number
}

/** Head points along +X. Positive right-muscle flexion has the same sign
 * convention as the hydrodynamics and contact solver. */
export function poseOf(a: Specimen): Pose[] {
  const out: Pose[] = []
  if (!a.shape) return out
  let x = -HEAD_LENGTH / 2, y = 0, angle = 0
  for (let k = 0; k < a.shape.links.length; k++) {
    angle -= a.body?.joints[k].bend ?? 0
    const { length } = a.shape.links[k]
    const endX = x - length * Math.cos(angle)
    const endY = y - length * Math.sin(angle)
    out.push({ x, y, angle, endX, endY })
    x = endX
    y = endY
  }
  return out
}

function lens(c: Paint, p: Ink, x: number, y: number, r: number, pulse: number) {
  oval(c, x, y, r, r, '#001523')
  stroke(c, p.color, .48)
  const g = c.createRadialGradient(x, y, 0, x, y, r * 1.9)
  g.addColorStop(0, '#ffffff')
  g.addColorStop(.22 + pulse * .12, p.edge)
  g.addColorStop(.48, p.color + 'ce')
  g.addColorStop(1, p.color + '00')
  oval(c, x, y, r * 1.9, r * 1.9, g)
  oval(c, x, y, r * (.42 + .15 * pulse), r * (.42 + .15 * pulse), 'white')
}

// Translucent vanes project from the rigid plates. The tail fan moves with
// the final link. Its sweep comes from that joint's actual angular rate.
function vane(c: Paint, p: Ink, len: number, radius: number, fin: number, tail: boolean, rate: number, high: boolean) {
  const sweep = Math.min(2.2, Math.max(-2.2, rate * .17))
  c.save()
  if (tail) c.translate(-len * .83, 0)
  for (const s of [-1, 1]) {
    const span = radius * .7 + fin * (tail ? 1.28 : 1.2)
    const tipX = tail ? -(9 + fin * 1.08) : -(.8 * len + fin * .85)
    const tipY = s * span + sweep
    const pivot = s * radius * .46
    const foil = fill(c, .1, pivot, tipX, tipY, p.dark + 'de', p.color + '86', p.edge + '25')
    c.beginPath()
    c.moveTo(-.5, pivot)
    c.quadraticCurveTo(.18 * tipX, .98 * tipY, tipX, tipY)
    c.lineTo(tipX * .67, tipY * .61)
    c.lineTo(tipX * .78, tipY * .58)
    c.lineTo(tipX * .46, tipY * .27)
    c.lineTo(-2, 0)
    c.closePath()
    c.fillStyle = foil
    c.fill()
    stroke(c, p.color + 'cc', .46)
    trace(c, p.edge + 'e8', .48, -1, pivot, .39 * tipX, .78 * tipY, tipX, tipY)
    if (high) {
      poly(c, p.color + '66', -1.3, pivot, .48 * tipX, .76 * tipY, .62 * tipX, .7 * tipY)
      trace(c, p.edge + 'a8', .19, -2, pivot, tipX * .56, tipY * .52, tipX * .78, tipY * .58)
      trace(c, p.edge + 'ad', .22, tipX * .31, tipY * .68, tipX * .45, tipY * .68,
        tipX * .56, tipY * .79, tipX * .71, tipY * .8)
      oval(c, tipX * .71, tipY * .8, .3, .3, p.edge)
    }
    if (tail) {
      const fade = fill(c, -3, 0, tipX * 1.65, 0, p.edge, p.color + '8f', p.color + '00')
      c.beginPath()
      c.moveTo(-1, 0)
      c.bezierCurveTo(tipX * .45, s * 4, tipX, sweep * 2, tipX * 1.67, s * 5 + sweep * 2.1)
      stroke(c, fade, .62)
    }
  }
  c.restore()
}

function plate(c: Paint, p: Ink, length: number, depth: number, left: number, right: number, high: boolean) {
  const r = depth, x = -length
  const surface = fill(c, 0, -r, 0, r, p.edge, p.color, '#133149', '#051326', p.dark, p.color)
  poly(c, surface, .3, -r * .35, x * .35, -r, x * .81, -r * .83, x * 1.05, -r * .35,
    x * 1.05, r * .35, x * .81, r * .83, x * .35, r, .3, r * .35)
  stroke(c, p.edge + 'a8', .44)
  poly(c, '#071528db', 0, 0, .39 * x, -r * .7, x * .82, -.5 * r, x * .96, 0, .82 * x, r * .5, .39 * x, r * .7)
  for (const s of [-1, 1]) {
    const activation = s < 0 ? left : right
    const h = r * s
    // Brightening and contraction of the opposed bundles are independent.
    const cable = h * (.78 - .19 * activation)
    trace(c, p.dark, 1.12 + .28 * activation, -.2, h * .28, .36 * x, cable, .79 * x, cable * .84, x, h * .22)
    trace(c, activation > .48 ? p.edge : p.color, .47 + .5 * activation, -.2, h * .28,
      .36 * x, cable, .79 * x, cable * .84, x, h * .22)
    if (high) {
      trace(c, p.edge + 'b0', .19, x * .32, h * .92, x * .58, h * .9, x * .8, h * .76)
      for (let j = 0; j < 3; j++) {
        const px = (.41 + j * .1) * x
        trace(c, p.color, .25, px, h * .39, px - .47, h * .19)
      }
    }
  }
  trace(c, p.color + 'aa', .55, x, 0, 0, 0)
  oval(c, 0, 0, 1.65, 1.65, '#01111f')
  stroke(c, p.color, .62)
  oval(c, 0, 0, .78, .78, p.edge)
  if (high) {
    c.beginPath()
    c.arc(0, 0, 1.17, -.65, 2)
    stroke(c, p.edge, .26)
  }
}

// The collar and shield follow each plate in its own joint frame. Leave the
// centreline clear so contractions are still visible when the guard is up.
function scutes(c: Paint, p: Ink, length: number, depth: number, armor: number, guard: number, high: boolean) {
  const x = -length
  const rise = armor * 1.85 + guard * 1.6
  for (const s of [-1, 1]) {
    const h = depth * s, rim = (depth + rise) * s
    if (high || armor > .58) {
      poly(c, '#0b2138', 0, h * .38, x * .37, rim, x * .93, rim * .82, x * .82, h * .43)
      trace(c, p.color, .22 + .4 * armor, 0, h * .38, x * .37, rim, x * .93, rim * .82)
      if (high) trace(c, p.edge, .23, x * .43, rim * .9, x * .7, rim * .82)
    }
    if (guard > .08) {
      const y = rim + s * (1 + 2 * guard)
      c.save()
      c.globalAlpha *= guard
      poly(c, '#41c4ff38', x * .08, h * .42, x * .3, y, x * .87, y * .92, x, h * .43)
      trace(c, '#82e4ff', .25 + .95 * guard, x * .08, y * .75, x * .3, y, x * .87, y * .92)
      c.restore()
    }
  }
}

function mandibles(c: Paint, p: Ink, r: number, social: Equipment, high: boolean) {
  const jaw = social.genes.jaw
  const drive = social.bite ?? 0
  const recovery = (social.cooldown ?? 0) / COOLDOWN
  const open = Math.max(0, 1 - recovery * 1.7) * drive
  const edge = drive >= OPEN || recovery > .34 ? '#ff9871' : p.edge
  const reach = jawReach(jaw)
  // Two tapered ceramic pincers pivot about the cheek bearings. Their tips
  // close during cooldown, even when the network keeps requesting a bite.
  for (const side of [-1, 1]) {
    const base = r * .57 * side
    const tip = .52 * side
    const blade = (1.3 + 1.45 * jaw) * side
    const mid = reach - 2.4
    c.save()
    c.translate(4.6, base)
    c.rotate(side * open * .43)
    c.translate(-4.6, -base)
    poly(c, '#0c2038', 4.6, base, mid, blade, reach, tip, mid - .5, blade * .48, 5, base * .52)
    trace(c, edge, .44 + jaw * .48, 4.6, base, mid, blade, reach, tip)
    if (high) {
      trace(c, p.color, .43, 5.3, base * .8, mid - .5, blade * .6, reach - .35, tip)
      oval(c, 4.6, base, .93, .93, '#071828')
      stroke(c, edge, .32)
      oval(c, 4.6, base, .36, .36, p.edge)
    }
    c.restore()
  }
  if (recovery > .58) {
    trace(c, '#ff653e', 1.7, reach - 1, 0, reach + .95, 0)
    oval(c, reach, 0, .7, .7, '#fffadb')
    // Brief contact sparks. Drive alone never produces a hit effect.
    const age = 1 - recovery
    c.save()
    c.globalAlpha *= 1 - age * 2.3
    for (const side of [-1, 1]) {
      trace(c, '#ffb178', 1.05, reach + age * 4, side * (2 + 13 * age),
        reach + 1 + age * 4, side * (4 + 17 * age))
      if (high) trace(c, '#ffe0bf', .6, reach + 2 + age * 10, side * (1 + age * 4),
        reach + 4 + age * 12, side * (1.7 + age * 5))
    }
    c.restore()
  }
}

function head(c: Paint, p: Ink, r: number, pulse: number, high: boolean, social?: Equipment) {
  const armor = social?.genes.armor ?? 0
  const guard = social?.guard ?? 0
  const shell = fill(c, 0, -r, 0, r, p.edge, p.color, p.dark, '#0b1930', p.dark, p.edge)
  for (const s of [-1, 1]) {
    const h = s * r
    const collar = h * (social ? 1.16 + armor * .34 : 1.46)
    poly(c, p.color + '84', 4, h * .34, 0, h * 1.08, -9.7, collar, -6.5, h * .43)
    trace(c, p.edge, .46 + armor * .3, 3.5, h * .43, 0, h * 1.08, -9.7, collar)
    const sensor = h * (social ? 1.12 : .89)
    trace(c, p.color, .53, 4, .48 * h, 8.5, .79 * sensor, 11.5, sensor)
    oval(c, 11.5, sensor, .59, .59, p.edge)
  }
  poly(c, shell, 9.4, 0, 5.5, -.74 * r, .1, -1.05 * r, -6.7, -.83 * r,
    -8, -.38 * r, -6, 0, -8, .38 * r, -6.7, .83 * r, .1, 1.05 * r, 5.5, .74 * r)
  stroke(c, p.edge, .62)
  poly(c, '#06172c', 8.7, 0, 3, -.54 * r, -.4, -.8 * r, -6, -.47 * r,
    -6.5, 0, -6, .47 * r, -.4, .8 * r, 3, .54 * r)
  for (const s of [-1, 1]) {
    const h = s * r
    poly(c, p.color + 'd3', 7.7, .18 * h, 4.8, .69 * h, -.5, .81 * h, 1.2, .62 * h)
    trace(c, p.edge, .64, 6.6, .21 * h, 2.1, .63 * h, -.6, .69 * h)
    trace(c, p.color, .44, -5.9, .23 * h, -3.8, .48 * h, -3.2, .48 * h)
    if (high) {
      trace(c, p.edge + 'be', .23, -5.8, .8 * h, -3.9, .76 * h, -3, .87 * h, -.2, .95 * h)
      oval(c, -4.2, .3 * h, .45, .45, p.edge)
      for (let k = 0; k < 4; k++) trace(c, '#001c35', .32, -7 + k * 1.1, h * 1.3, -6 + k * 1.1, h * 1.02)
    }
  }
  lens(c, p, .1, 0, Math.min(3.5, r * .5), pulse)
  trace(c, p.edge, .62, 4.1, 0, 7.3, 0)
  if (high) {
    c.beginPath()
    c.arc(.1, 0, Math.min(3.5, r * .5) + .75, pulse * 2, pulse * 2 + 3.9)
    stroke(c, p.edge + 'c9', .22)
  }
  if (social) mandibles(c, p, r, social, high)
  if (guard >= SHIELD) {
    c.save()
    c.globalAlpha *= guard
    for (const offset of [-1.25, -.41, .43]) {
      c.beginPath()
      c.ellipse(-1, 0, 14.4 + guard, r * 1.22 + 3.5, 0, offset, offset + .8)
      stroke(c, '#3cafff66', 2.9)
      stroke(c, '#b2f6ff', 1.1)
    }
    c.restore()
  }
}

export function drawCreature(c: Paint, a: Specimen, _seconds: number, scale: number, selected = -1) {
  const p = FAMILIES[a.family], shape = a.shape
  c.save()
  c.scale(scale, scale)
  c.lineCap = 'round'
  c.lineJoin = 'round'
  const high = scale >= 1.65 || Math.abs(c.getTransform().a) > 1.6 || Math.abs(c.getTransform().b) > 1.6
  const pulse = .5 + .5 * Math.sin(a.body?.phase ?? 0)
  const halo = c.createRadialGradient(-5, 0, 2, -5, 0, 32)
  halo.addColorStop(0, p.color + '6a')
  halo.addColorStop(.46, p.color + '27')
  halo.addColorStop(1, p.color + '00')
  oval(c, -5, 0, 32, 32, halo)
  if (!shape) {
    lens(c, p, 0, 0, 6, .7)
    c.restore()
    return
  }
  const pose = poseOf(a)
  const armor = a.social?.genes.armor ?? 0
  const guard = a.social?.guard ?? 0
  for (let i = pose.length - 1; i >= 0; i--) {
    const { x, y, angle } = pose[i]
    const link = shape.links[i]
    const joint = a.body?.joints[i]
    c.save()
    c.translate(x, y)
    c.rotate(angle)
    const tail = i === pose.length - 1
    if (tail || link.fin >= 1.9) vane(c, p, link.length, link.depth, link.fin, tail, joint?.rate ?? 0, high)
    if (armor > .24 || guard > .08) scutes(c, p, link.length, link.depth, armor, guard, high)
    plate(c, p, link.length, link.depth, joint?.left ?? 0, joint?.right ?? 0, high)
    c.restore()
  }
  head(c, p, shape.crown, pulse, high, a.social)
  const pain = a.social?.pain ?? 0
  if (pain > .02) {
    c.save()
    c.globalAlpha *= Math.sqrt(pain)
    for (const s of [-1, 1]) {
      const r = s * shape.crown
      trace(c, '#ff344f', 1.8, -7.5, r * 1.25, -3.4, r * .58, -2.1, r * .75, 1, r * .28)
      trace(c, '#fff3e9', .56, -6.9, r * 1.12, -3.4, r * .58, -2.1, r * .75, 1, r * .28)
    }
    c.restore()
  }
  if (pose[selected]) {
    const j = pose[selected]
    c.beginPath()
    c.arc(j.x, j.y, 2.8, 0, tau)
    stroke(c, '#ffffff', .5)
  }
  c.restore()
}

export function drawPortrait(c: Paint, animal: Specimen) {
  const { width, height } = c.canvas
  c.clearRect(0, 0, width, height)
  const pose = poseOf(animal)
  const xs = [0, ...pose.map(j => j.endX)], ys = [0, ...pose.map(j => j.endY)]
  const left = Math.min(...xs) - 17, right = Math.max(...xs) + 17
  const top = Math.min(...ys) - 15, bottom = Math.max(...ys) + 15
  const zoom = Math.min(width / (right - left), height / (bottom - top), 3.6)
  c.save()
  c.translate(width / 2 - (left + right) * zoom / 2, height / 2 - (top + bottom) * zoom / 2)
  drawCreature(c, animal, 0, zoom)
  c.restore()
}
