import type { Creature, World } from './index.ts'
import { sine, cosine } from './angles.ts'
import { COOLDOWN, radialSpeed } from './social.ts'
import { MAX_ENERGY, TICKS_PER_SECOND } from './parameters.ts'
import { HEAD_LENGTH } from './morphology.ts'
import type { EventRecord } from './history.ts'

export const OPEN = .46, SHIELD = .52
export const jawReach = (jaw: number) => 10 + jaw * 4

/** A mouth is a small forward disc. Test it against the same head and
 * plate centres used for collision, never against the translucent fins. */
export function inReach(c: Creature, prey: Creature) {
  const hx = cosine(c.angle), hy = sine(c.angle)
  const reach = jawReach(c.social.genes.jaw) * c.genome.size
  const r = (4 + 2 * c.social.bite) * c.genome.size
  const size = prey.genome.size
  let x = prey.x - c.x, y = prey.y - c.y
  const hit = (radius: number) => {
    const dx = x - reach * hx, dy = y - reach * hy
    return x * hx + y * hy > 0 && dx * dx + dy * dy <= (r + radius * size) ** 2
  }
  if (hit(Math.max(HEAD_LENGTH / 2, prey.shape.crown))) return true
  let angle = prey.angle
  x -= HEAD_LENGTH * .5 * size * cosine(angle)
  y -= HEAD_LENGTH * .5 * size * sine(angle)
  for (let i = 0; i < prey.shape.links.length; i++) {
    const g = prey.shape.links[i]
    angle -= prey.body.joints[i].bend
    const dx = .5 * g.length * size * cosine(angle), dy = .5 * g.length * size * sine(angle)
    x -= dx
    y -= dy
    if (hit(Math.max(g.depth, .49 * g.length))) return true
    x -= dx
    y -= dy
  }
  return false
}

// Descriptive labels never influence sensing, decisions or reproduction.
// Require sustained directed swimming, not a single pulse of the tail.
function observe(c: Creature, other: Creature | undefined) {
  const s = c.social
  if (!other) s.trend = 0
  else {
    const dx = other.x - c.x, dy = other.y - c.y
    const projection = radialSpeed(c, dx, dy) / (Math.sqrt(dx * dx + dy * dy) || 1)
    const pressure = other.social.bite >= OPEN || s.pain > .1
    const motion = s.focus > .28 && projection > 10 && s.bite > .24 ? 1 :
      s.focus > .28 && pressure && projection < -10 ? -1 : 0
    if (motion && motion * s.trend >= 0) s.trend = Math.min(30, Math.max(-30, s.trend + motion))
    else s.trend -= Math.sign(s.trend)
  }
  s.behavior = s.cooldown > COOLDOWN - 5 ? 'bite' : s.trend >= 7 ? 'chase' :
    s.trend <= -7 ? 'flee' : s.guard >= SHIELD ? 'guard' : 'idle'
}

interface Strike { a: Creature; b: Creature; damage: number; blocked: boolean; event?: EventRecord }

/** Resolve decisions from the same pre-damage snapshot. Multiple hits share
 * the available energy proportionally. No dead attacker can be revived. */
export function encounters(w: World) {
  const all = new Map<number, Creature>()
  const hits: Strike[] = []
  const requested = new Map<number, number>()
  const strongest = new Map<number, Strike>()
  for (const c of w.creatures) {
    all.set(c.id, c)
    const s = c.social
    if (s.cooldown) s.cooldown--
    s.pain = Math.max(0, s.pain - 1 / 45)
    c.energy -= (.34 * s.genes.armor ** 2 + .17 * s.genes.jaw ** 2 +
      .76 * s.bite ** 2 + 1.4 * s.guard ** 2) / TICKS_PER_SECOND
  }
  for (const a of w.creatures) {
    const s = a.social, b = all.get(s.target ?? 0)
    if (!b || b === a || s.bite < OPEN || s.cooldown || a.energy <= .7 || b.energy <= 0 ||
        s.guard >= SHIELD && s.guard > s.bite || !inReach(a, b)) continue
    const z = b.social
    const attack = (.28 + .72 * s.genes.jaw) * (.6 + .4 * s.bite) * a.genome.size
    const resistance = z.guard * (.65 + z.genes.armor * .85) * b.genome.size
    const blocked = z.guard >= SHIELD && resistance >= attack * .78
    const damage = blocked ? 0 : 40 * attack * (1 - .46 * z.genes.armor) * (1 - .68 * z.guard)
    const strike = { a, b, damage, blocked }
    hits.push(strike)
    if (!blocked) {
      requested.set(b.id, (requested.get(b.id) ?? 0) + damage)
      const best = strongest.get(b.id)
      if (!best || damage > best.damage || (damage === best.damage && a.id < best.a.id)) strongest.set(b.id, strike)
    }
  }
  for (const {a} of hits) {
    a.energy -= .7
    a.social.cooldown = COOLDOWN
  }
  for (const strike of hits) {
    const { a, b, blocked, damage } = strike
    const cost = requested.get(b.id) ?? 0
    const kill = !blocked && cost >= b.energy && strongest.get(b.id) === strike
    const value = blocked ? 0 : damage * Math.min(1, b.energy / cost)
    const stats = w.history.lives[a.id].combat!, victim = w.history.lives[b.id].combat!
    if (blocked) victim.blocks++
    else {
      stats.bites++
      if (kill) { stats.kills++; victim.killer = a.id }
    }
    const kind = blocked ? 'block' : kill ? 'kill' : 'bite'
    strike.event = { tick: w.tick, kind, id: a.id, value, target: b.id, gain: 0 }
    w.history.events.push(strike.event)
  }
  for (const [id, cost] of requested) {
    const b = all.get(id)!
    b.energy = Math.max(0, b.energy - cost)
    b.social.pain = Math.min(1, b.social.pain + cost / 22)
  }
  for (const { a, event } of hits) {
    if (a.energy <= 0) continue
    event!.gain = Math.min(MAX_ENERGY - a.energy, event!.value * (.56 + .29 * a.social.genes.jaw))
    a.energy += event!.gain
  }
  for (const c of w.creatures) {
    const s = c.social, stats = w.history.lives[c.id].combat!
    observe(c, all.get(s.target ?? 0))
    if (s.behavior === 'chase') stats.chaseTicks++
    if (s.behavior === 'flee') stats.fleeTicks++
    if (s.behavior === 'guard') stats.guardTicks++
  }
}
