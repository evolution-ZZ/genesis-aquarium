
import { applyBatch, BRAIN_PERIOD, inferCPU, IN_STRIDE, newBrain, OUT_STRIDE, prepareBatch } from './brain.ts'
import { metabolicRate, moveBody, newBody, type Body } from './body.ts'
import { archivedShape, archivedWeights, inheritsBody, type Life } from './history.ts'
import type { Creature, World } from './index.ts'
import { cloneShape, type Morphology } from './morphology.ts'
import { HEIGHT, TICKS_PER_SECOND, WIDTH } from './parameters.ts'
import { cosine, sine } from './angles.ts'
import { newSocial, socialGenes } from './social.ts'
import { separate } from './spatial.ts'

export const TRIAL_SECONDS = 8
export const DISTANCE = 60
export const TRIAL_NAMES = {
  intact: '自身组合', parentNerves: '换亲代神经', parentBody: '换亲代身体',
  parent: '亲代组合', locked: '锁定关节', silent: '断开肌肉',
}
export type Variant = keyof typeof TRIAL_NAMES
export interface PathPoint { x: number; y: number; tick: number; angle: number; body: Body }
export interface Trial {
  variant: Variant
  specimen: Pick<Creature, 'id' | 'family' | 'genome' | 'shape'>
  target: { x: number; y: number }
  path: PathPoint[]
  reached: boolean
  tick: number
  used: number
  nearest: number
  distance: number
  work: number
}

interface Model { life: Life; shape: Morphology; weights: number[] }
function model(w: World, life: Life): Model {
  const shape = archivedShape(w, life.id)
  if (!shape) throw new Error('旧档中没有该个体的分节身体。')
  return { life, shape, weights: archivedWeights(w, life.id) }
}

/** Transfer a complete controller, including local motor neurons and the
 * rhythm gene. In unequal chains match positions from neck to tail. */
function specimen(anatomy: Model, controller: Model) {
  const shape = cloneShape(anatomy.shape)
  const donor = controller.shape.links
  shape.links.forEach((link, i) => {
    const j = Math.round(i * (donor.length - 1) / (shape.links.length - 1))
    link.motor = donor[j].motor.slice()
  })
  const body = newBody(shape, 0)
  const c: Creature = {
    id: anatomy.life.id, angle: 0, speed: 0, x: WIDTH / 2, y: HEIGHT / 2,
    energy: 65, age: 0, generation: anatomy.life.generation,
    family: anatomy.life.family, parentId: anatomy.life.parentId,
    genome: { ...anatomy.life.genome, speed: controller.life.genome.speed },
    brain: newBrain(controller.weights.slice()), shape, body, social: newSocial(socialGenes(0, 0)),
  }
  return c
}

function run(variant: Variant, anatomy: Model, control: Model, bearing: number): Trial {
  const c = specimen(anatomy, control), animals = [c]
  const x = c.x, y = c.y
  const target = { x: DISTANCE * cosine(bearing), y: DISTANCE * sine(bearing) }
  const food = [{ id: 1, x: x + target.x, y: y + target.y }]
  // Each trace stores its own actual contractions and poses for scrubbing.
  // Nothing is added to the surrounding world's history or save file.
  const capture = (): PathPoint => ({
    x: c.x - x, y: c.y - y, tick: c.age, angle: c.angle,
    body: { ...c.body, joints: c.body.joints.map(j => ({ ...j })) },
  })
  const path = [capture()]
  const input = new Int32Array(IN_STRIDE), output = new Int32Array(OUT_STRIDE)
  let reached = false, nearest = DISTANCE, distance = 0, work = 0
  while (c.age < TICKS_PER_SECOND * TRIAL_SECONDS && c.energy > 0 && !reached) {
    if (c.age % BRAIN_PERIOD === 0) {
      const batch = prepareBatch(animals, food, input)
      applyBatch(animals, batch, inferCPU(batch, output))
      if (variant === 'silent') for (const j of c.body.joints) j.exciteL = j.exciteR = 0
    }
    const px = c.x, py = c.y
    c.age++
    moveBody(c, variant === 'locked')
    separate(animals)
    work += c.body.effort / TICKS_PER_SECOND
    c.energy -= metabolicRate(c) / TICKS_PER_SECOND
    distance += Math.hypot(c.x - px, c.y - py)
    nearest = Math.min(nearest, Math.hypot(c.x - food[0].x, c.y - food[0].y))
    reached = nearest <= 13 * c.genome.size
    path.push(capture())
  }
  const { id, family, genome, shape } = c
  return { variant, specimen: { id, family, genome, shape }, target, path, reached, tick: c.age, used: 65 - c.energy, nearest, distance, work }
}

export function swimTrials(world: World, id: number, degrees = 60) {
  if (!Number.isFinite(degrees) || Math.abs(degrees) > 180) throw new RangeError('目标方位超出范围。')
  const life = world.history.lives[id]
  if (!life?.segments) throw new Error('没有此个体的分节记录。')
  const child = model(world, life)
  const angle = degrees / 180 * Math.PI
  const trials = [run('intact', child, child, angle)]
  if (inheritsBody(life, world.history.motionSince)) {
    const parent = model(world, world.history.lives[life.parentId!])
    trials.push(run('parentNerves', child, parent, angle), run('parentBody', parent, child, angle),
      run('parent', parent, parent, angle))
  }
  trials.push(run('locked', child, child, angle), run('silent', child, child, angle))
  return trials
}
