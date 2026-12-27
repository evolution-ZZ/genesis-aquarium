import type { Creature } from './index.ts'
import { TICKS_PER_SECOND } from './parameters.ts'
import { sine, cosine } from './angles.ts'
import { HEAD_LENGTH, MAX_RATE, type Morphology } from './morphology.ts'

const DT = 1 / TICKS_PER_SECOND
const CYCLE = Math.PI * 2
export const MAX_SWIM = 168
export const MAX_YAW = 6.6
const clamp = (v: number, max: number) => Math.min(max, Math.max(-max, v))
export const beatHz = (gene: number) => .47 + .023 * gene

export interface Joint {
  bend: number
  rate: number
  left: number
  right: number
  exciteL: number
  exciteR: number
}

export interface Body {
  phase: number
  forward: number
  lateral: number
  yaw: number
  effort: number
  joints: Joint[]
}

export function newBody(shape: Morphology, id: number): Body {
  return {
    phase: (id * 2.399963229728653) % CYCLE,
    forward: 0, lateral: 0, yaw: 0, effort: 0,
    joints: shape.links.map(() => ({ bend: 0, rate: 0, left: 0, right: 0, exciteL: 0, exciteR: 0 })),
  }
}

/** Two first-order contractile elements oppose each other. Active tension
 * also stiffens a joint. Two semi-implicit substeps resolve elastic recoil. */
function contract(c: Creature, locked: boolean) {
  const { body, shape, genome } = c
  let cost = 0
  for (let i = 0; i < body.joints.length; i++) {
    const j = body.joints[i], g = shape.links[i]
    j.left += (j.exciteL - j.left) * (j.left < j.exciteL ? .51 : .37)
    j.right += (j.exciteR - j.right) * (j.right < j.exciteR ? .51 : .37)
    const inertia = (.63 + .37 * (g.length / 9) ** 2) * genome.size
    const drive = (j.right - j.left) * g.force * g.limit * 730
    const spring = 610 * g.stiffness + 95 * Math.min(j.left, j.right)
    const damping = 31 * Math.sqrt(inertia * g.stiffness)
    if (locked) j.bend = j.rate = 0
    for (let k = 0; k < 2 && !locked; k++) {
      j.rate = clamp(j.rate + (drive - spring * j.bend - damping * j.rate) / inertia * (DT / 2), MAX_RATE)
      const next = j.bend + j.rate * (DT / 2)
      j.bend = clamp(next, g.limit)
      if (next !== j.bend) j.rate = 0
    }
    cost += (j.right + j.left) * g.force * (.18 + .05 * Math.abs(j.rate)) * g.length / 9
  }
  body.effort = cost * genome.size
}

/** In the head frame a link centre at r has velocity
 * [u - y*omega, v + x*omega] + velocity due to joint flexion.
 * Sum tangential and normal drag plus angular drag over the chain, then
 * solve the symmetric 3x3 force/torque balance with implicit inertia. */
export function moveBody(c: Creature, locked = false) {
  const { body, shape, genome } = c
  const size = genome.size
  body.phase = (body.phase + DT * CYCLE * beatHz(genome.speed) * (.85 + .15 * c.brain.action[1] / 1024)) % CYCLE
  contract(c, locked)

  let x = -HEAD_LENGTH / 2 * size, y = 0, vx = 0, vy = 0
  let bend = 0, rate = 0
  // The head is at the origin. Its mass and local drag keep even very
  // short, nearly straight postures well-conditioned.
  const mass = 3.6 * size * size
  const moment = 1800 * (size * size * size)
  let a = mass + .48 * shape.crown / 6, b = 0, d = mass + 4.7 * shape.crown / 6
  let m = 0, n = 0, f = moment + 150 * size ** 2
  let p = mass * body.forward, q = mass * body.lateral, r = moment * body.yaw
  for (let i = 0; i < body.joints.length; i++) {
    const g = shape.links[i], joint = body.joints[i]
    bend += joint.bend
    rate += joint.rate
    const sn = sine(bend), cs = cosine(bend)
    const len = g.length * size
    const dx = -.5 * len * cs, dy = .5 * len * sn
    const cx = x + dx, cy = y + dy
    const ux = vx + dy * rate, uy = vy - dx * rate
    x = cx + dx
    y = cy + dy
    vx = ux + dy * rate
    vy = uy - dx * rate
    const tangent = len * (.016 + .0015 * g.depth + .0009 * g.fin)
    const normal = len * (.23 + .025 * g.depth + .021 * g.fin)
    const xx = tangent * cs * cs + normal * sn * sn
    const xy = (normal - tangent) * cs * sn
    const yy = tangent * sn * sn + normal * cs * cs
    const mx = -cy * xx + cx * xy
    const my = -cy * xy + cx * yy
    const spin = normal * len * len / 12
    a += xx
    b += xy
    d += yy
    m += mx
    n += my
    f += -cy * mx + cx * my + spin
    p -= xx * ux + xy * uy
    q -= xy * ux + yy * uy
    r += spin * rate - mx * ux - my * uy
  }
  const dd = d - b * b / a, nn = n - b * m / a, qq = q - b * p / a
  const yaw = (r - m * p / a - nn * qq / dd) / (f - m * m / a - nn * nn / dd)
  const lateral = (qq - nn * yaw) / dd
  const forward = (p - b * lateral - m * yaw) / a
  const speed = Math.sqrt(forward * forward + lateral * lateral)
  const cap = speed > MAX_SWIM ? MAX_SWIM / speed : 1
  body.forward = forward * cap
  body.lateral = lateral * cap
  body.yaw = clamp(yaw, MAX_YAW)
  c.speed = Math.min(speed, MAX_SWIM)
  const heading = c.angle + body.yaw * DT * .5
  const ux = cosine(heading), uy = sine(heading)
  c.x += DT * (body.forward * ux - body.lateral * uy)
  c.y += DT * (body.forward * uy + body.lateral * ux)
  c.angle += body.yaw * DT
  if (Math.abs(c.angle) > CYCLE) c.angle -= CYCLE * Math.round(c.angle / CYCLE)
}

export function metabolicRate(c: Creature) {
  const { size, sense } = c.genome
  return 1.15 * size + 0.48 * (sense / 100) ** 2 + c.body.effort + .28 * size * (c.speed / 48) ** 2
}

/** The same rigid links provide the contact, inspection and render poses. */
export function spine(c: Pick<Creature, 'x' | 'y' | 'angle' | 'genome' | 'shape' | 'body'>) {
  const { size } = c.genome
  let a = c.angle
  const head = HEAD_LENGTH * .5 * size
  let x = c.x - head * cosine(a), y = c.y - head * sine(a)
  const joints = [{ x, y }]
  for (let i = 0; i < c.shape.links.length; i++) {
    a -= c.body.joints[i].bend
    const length = c.shape.links[i].length * size
    x -= length * cosine(a)
    y -= length * sine(a)
    joints.push({ x, y })
  }
  return joints
}
