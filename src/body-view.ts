import { fitCanvas } from './chronicle.ts'
import { byId, text } from './panels.ts'
import { drawCreature, poseOf, type Specimen } from './render/animals.ts'
import { beatHz } from './sim/body.ts'
import { archivedSocial, type SocialGenes } from './sim/social.ts'
import type { Life } from './sim/history.ts'
import { TICKS_PER_SECOND, type Creature, type World } from './sim/index.ts'
import { bodyLength, MOTOR_FAN, MOTOR_INPUTS, MOTOR_SCALE, type Morphology } from './sim/morphology.ts'
import { swimTrials, TRIAL_NAMES, TRIAL_SECONDS, type Trial, type Variant } from './sim/trials.ts'

const cyan = '#64f6d4', coral = '#ff918d'
const colors: Record<Variant, string> = {
  intact: cyan, parentNerves: '#ffbc67', parentBody: '#cd9bff',
  parent: '#5ccaff', locked: coral, silent: '#bacdda',
}
const percent = (v?: number) => v === undefined ? '—' : Math.round(v * 100) + '%'
const degrees = (v: number) => Math.round(v / Math.PI * 180) + '°'
const turn = Math.PI * 2
type Point = { x: number; y: number }

/** Follow the chord of the articulated spine in a co-moving frame. The same
 * projection maps pointer events and draws the exterior and skeleton. */
function skeleton(canvas: HTMLCanvasElement, a: Specimen, wire: boolean, selected: number) {
  const { width, height, ctx } = fitCanvas(canvas)
  const joints = poseOf(a), end = joints.at(-1)!
  const rotation = -Math.atan2(-end.endY, -end.endX)
  const sn = Math.sin(rotation), cs = Math.cos(rotation)
  const rotate = ({x, y}: Point) => ({ x: x * cs - y * sn, y: x * sn + y * cs })
  const spine = [...joints.map(rotate), rotate({ x: end.endX, y: end.endY })]
  // Project the antennae, fin tips and tail filaments too. A bent tail can
  // protrude vertically far beyond the strip occupied by the rigid links.
  const bounds = spine.slice()
  function include(p: Point, angle: number, x: number, y: number) {
    bounds.push({ x: p.x + Math.cos(angle) * x - Math.sin(angle) * y,
      y: p.y + Math.sin(angle) * x + Math.cos(angle) * y })
  }
  for (const side of [-1, 1]) {
    include({x: 0, y: 0}, rotation, 15.5, (a.shape!.crown * 1.15 + 3) * side)
    include({x: 0, y: 0}, rotation, -10, a.shape!.crown * 1.5 * side)
    joints.forEach((j, i) => {
      const g = a.shape!.links[i], angle = rotation + j.angle
      const tail = i === joints.length - 1
      const shift = Math.max(-2.2, Math.min(2.2, (a.body?.joints[i].rate ?? 0) * .17))
      const base = tail ? -.83 * g.length : 0
      const tip = tail ? -9 - g.fin * 1.08 : -.8 * g.length - g.fin * .85
      include(spine[i], angle, -.42 * g.length, side * g.depth)
      include(spine[i], angle, base + tip, side * (.7 * g.depth + (tail ? 1.28 : 1.2) * g.fin) + shift)
      if (tail) include(spine[i], angle, base + tip * 1.5, side * 5 + shift * 2.1)
    })
  }
  const xs = bounds.map(p => p.x), ys = bounds.map(p => p.y)
  const minX = Math.min(...xs), maxX = Math.max(...xs)
  const minY = Math.min(...ys), maxY = Math.max(...ys)
  const scale = Math.min((width - 32) / (maxX - minX), (height - 16) / Math.max(31, maxY - minY), 9)
  const x0 = width / 2 - scale * (maxX + minX) / 2
  const y0 = height / 2 - scale * (maxY + minY) / 2
  const points = spine.map(p => ({ x: x0 + p.x * scale, y: y0 + p.y * scale }))
  ctx.save()
  ctx.translate(x0, y0)
  ctx.rotate(rotation)
  if (wire) ctx.globalAlpha = .18
  drawCreature(ctx, a, 0, scale, wire ? -1 : selected)
  ctx.restore()
  ctx.save()
  if (wire) {
    ctx.lineCap = 'round'
    ctx.strokeStyle = '#a9daee'
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    for (const p of points) ctx.lineTo(p.x, p.y)
    ctx.stroke()
    for (let i = 0; i < joints.length; i++) {
      const p = points[i], q = points[i + 1]
      const a0 = rotation + (i ? joints[i - 1].angle : 0)
      const a1 = rotation + joints[i].angle
      const r = Math.min(18, Math.max(6, a.shape!.links[i].depth * scale * .78))
      const pre = Math.min(19, 2.8 * scale)
      for (const side of [-1, 1]) {
        const j = a.body?.joints[i]
        const v = (side < 0 ? j?.left : j?.right) ?? 0
        ctx.strokeStyle = side < 0 ? cyan : coral
        ctx.globalAlpha = .38 + .62 * v
        ctx.lineWidth = 1.8 + 4 * v
        ctx.beginPath()
        ctx.moveTo(p.x + pre * Math.cos(a0) - side * r * Math.sin(a0), p.y + pre * Math.sin(a0) + side * r * Math.cos(a0))
        ctx.lineTo(p.x * .34 + q.x * .66 - side * r * Math.sin(a1), p.y * .34 + q.y * .66 + side * r * Math.cos(a1))
        ctx.stroke()
      }
    }
    ctx.globalAlpha = 1
    for (let i = 0; i < joints.length; i++) {
      const p = points[i]
      ctx.beginPath()
      ctx.arc(p.x, p.y, i === selected ? 6 : 4.5, 0, turn)
      ctx.lineWidth = 2
      ctx.strokeStyle = '#fff'
      ctx.fillStyle = i === selected ? cyan : '#092840'
      ctx.fill()
      ctx.stroke()
    }
  }
  const focus = points[selected]
  const labelY = focus.y < height / 3 ? height - 17 : 17
  const dir = Math.sign(labelY - focus.y)
  ctx.strokeStyle = '#f1ffffc4'
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(focus.x, focus.y + dir * (wire ? 8 : scale * 2.8))
  ctx.lineTo(focus.x, labelY - dir * 11)
  ctx.stroke()
  ctx.fillStyle = '#08263a'
  ctx.fillRect(focus.x - 16, labelY - 10, 32, 20)
  ctx.fillStyle = '#ebfeff'
  ctx.textAlign = 'center'
  ctx.font = '600 13px "Segoe UI", sans-serif'
  ctx.fillText('J' + (selected + 1), focus.x, labelY + 4)
  ctx.restore()
  return points.slice(0, -1)
}

function trialPose(canvas: HTMLCanvasElement, trial: Trial, tick: number) {
  const { width, height, ctx } = fitCanvas(canvas)
  const frame = trial.path[Math.min(trial.tick, tick)]
  const a = { ...trial.specimen, body: frame.body }
  const tip = poseOf(a).at(-1)!
  const scale = Math.min(width - 12, height - 25) / (bodyLength(a.shape, 1) + 34)
  ctx.save()
  ctx.translate(width / 2, height / 2 + 9)
  ctx.rotate(frame.angle)
  ctx.translate((-tip.endX * .5 + 3) * scale, -tip.endY * .5 * scale)
  drawCreature(ctx, a, tick / TICKS_PER_SECOND, scale)
  ctx.restore()
  const state = tick >= trial.tick ? (trial.reached ? '已到达' : '未到达') : '试游中'
  text('course-label', TRIAL_NAMES[trial.variant] + ' · ' + state)
  byId('course-label').style.color = colors[trial.variant]
}

function courses(canvas: HTMLCanvasElement, trials: Trial[], highlight: number, tick: number) {
  const { width, height, ctx } = fitCanvas(canvas)
  const target = trials[0].target
  const points = [target, ...trials.flatMap(t => t.path)]
  const xs = points.map(p => p.x), ys = points.map(p => p.y)
  const left = Math.min(...xs), right = Math.max(...xs)
  const top = Math.min(...ys), bottom = Math.max(...ys)
  const zoom = Math.min((width - 68) / (right - left || 1), (height - 56) / (bottom - top || 1))
  const X = (x: number) => width / 2 + zoom * (x - (left + right) / 2)
  const Y = (y: number) => height / 2 + zoom * (y - (top + bottom) / 2)
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.setLineDash([4, 5])
  ctx.beginPath()
  ctx.moveTo(X(0), Y(0))
  ctx.lineTo(X(target.x), Y(target.y))
  ctx.strokeStyle = '#bad9e262'
  ctx.stroke()
  ctx.setLineDash([])
  ctx.font = '12px "Segoe UI", sans-serif'
  ctx.textAlign = 'center'
  for (const i of [...trials.keys()].sort((a,b) => Number(a === highlight) - Number(b === highlight))) {
    const t = trials[i], selected = i === highlight
    const p = t.path[Math.min(tick, t.tick)]
    ctx.globalAlpha = highlight === -1 || selected ? 1 : .33
    ctx.lineWidth = selected ? 3.2 : 1.8
    ctx.strokeStyle = ctx.fillStyle = colors[t.variant]
    ctx.beginPath()
    for (const pos of t.path) {
      if (pos.tick > tick) break
      ctx.lineTo(X(pos.x), Y(pos.y))
    }
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(X(p.x), Y(p.y), selected ? 5 : 3.5, 0, turn)
    ctx.fill()
    if (selected && t.distance === 0) {
      ctx.beginPath()
      ctx.arc(X(0), Y(0), 10, 0, turn)
      ctx.stroke()
    }
  }
  ctx.globalAlpha = 1
  ctx.beginPath()
  ctx.arc(X(target.x), Y(target.y), 6, 0, turn)
  ctx.shadowBlur = 13
  ctx.fillStyle = ctx.shadowColor = '#ffcf66'
  ctx.fill()
  ctx.shadowBlur = 0
  ctx.fillText('食物', X(target.x), Y(target.y) + (target.y > 0 ? 21 : -12))
  ctx.beginPath()
  ctx.arc(X(0), Y(0), 3, 0, turn)
  ctx.fillStyle = '#ebfaff'
  ctx.fill()
  ctx.fillText('起点 →', X(0), Y(0) + (target.y > 0 ? -12 : 21))
  ctx.restore()
}

export function installBodyView() {
  const canvas = byId<HTMLCanvasElement>('skeleton')
  const pool = byId<HTMLCanvasElement>('courses')
  const preview = byId<HTMLCanvasElement>('course-pose')
  const time = byId<HTMLInputElement>('course-time')
  const limit = TICKS_PER_SECOND * TRIAL_SECONDS
  time.max = String(limit)
  const bearing = byId<HTMLSelectElement>('bearing')
  const list = byId('joint-list'), rows = byId('trial-rows')
  let subject: Life | undefined, joint = 0
  let genes: SocialGenes | undefined
  let wire = false, lab = false, highlight = -1, details = -1
  let centers: Point[] = [], trials: Trial[] = []
  let size = ''
  let playing = false, moment = limit, last = 0

  function playback(value: boolean) {
    playing = value
    last = performance.now()
    text('course-toggle', value ? '暂停试游' : '播放试游')
  }
  byId('course-toggle').onclick = () => {
    if (moment >= limit) moment = 0
    playback(!playing)
  }
  time.oninput = () => {
    playback(false)
    moment = time.valueAsNumber
  }

  function choose(index: number) {
    joint = index
    for (const b of list.querySelectorAll('button')) {
      b.setAttribute('aria-pressed', String(Number(b.dataset.joint) === joint))
    }
  }
  canvas.onclick = e => {
    let min = Infinity
    centers.forEach((p, i) => {
      const d = Math.hypot(e.offsetX - p.x, e.offsetY - p.y)
      if (d < min) { min = d; choose(i) }
    })
  }
  list.onclick = e => {
    const b = (e.target as Element).closest<HTMLElement>('[data-joint]')
    if (b) choose(Number(b.dataset.joint))
  }
  byId('layer').onclick = () => {
    wire = !wire
    byId('layer').setAttribute('aria-pressed', String(wire))
  }
  byId('trial').onclick = () => {
    lab = !lab
    playback(false)
    byId('layer').hidden = lab
    byId('anatomy').hidden = lab
    byId('swim-lab').hidden = !lab
    text('trial-label', lab ? '返回身体' : '对照试游')
    size = ''
  }
  bearing.onchange = () => { trials = [] }
  rows.onclick = e => {
    const b = (e.target as Element).closest<HTMLElement>('[data-run]')
    if (!b) return
    const id = Number(b.dataset.run)
    highlight = id === highlight ? -1 : id
    for (const row of rows.querySelectorAll('button')) {
      row.setAttribute('aria-pressed', String(Number(row.dataset.run) === highlight))
    }
    size = ''
  }
  function compare(w: World, life: Life) {
    if (!trials.length) {
      trials = swimTrials(w, life.id, Number(bearing.value))
      playback(false)
      moment = limit
      highlight = -1
      size = ''
      rows.innerHTML = '<div><span>组合</span><span>到达时间</span><span>路程</span><span>最近距离</span><span>耗能</span></div>' +
        trials.map((t, i) => `<button data-run="${i}" aria-pressed="false" style="--tone:${colors[t.variant]}">
          <span>${TRIAL_NAMES[t.variant]}</span><span>${t.reached ? (t.tick / TICKS_PER_SECOND).toFixed(2) + ' s' : '未到达'}</span>
          <span>${t.distance.toFixed(1)}</span><span>${t.nearest.toFixed(1)}</span><span>${t.used.toFixed(2)}</span></button>`).join('')
      text('trial-caveat', '点击行切换试游组合。各组从静止、零记忆出发，接触食物即停。' +
        (trials.length > 3 ? `亲代为 #${life.parentId}。交换神经时连同节律一起替换，按头尾相对位置匹配关节。` :
          '无可对照的亲代身体。') + '试游在独立副本中进行。')
    }
    if (playing) {
      const now = performance.now()
      moment = Math.min(limit, moment + Math.min(now - last, 120) * TICKS_PER_SECOND / 1000)
      last = now
      if (moment >= limit) playback(false)
    }
    const tick = Math.floor(moment)
    const key = [pool.clientWidth, pool.clientHeight, devicePixelRatio, tick].join('/')
    if (size !== key) {
      courses(pool, trials, highlight, tick)
      trialPose(preview, trials[Math.max(0, highlight)], tick)
      time.value = String(tick)
      text('course-value', (tick / TICKS_PER_SECOND).toFixed(2) + ' s')
      size = key
    }
  }

  function draw(world: World, life: Life, shape: Morphology | undefined, live?: Creature) {
    byId('body-missing').hidden = !!shape
    byId('body-content').hidden = !shape
    if (!shape) return
    if (life !== subject) {
      subject = life
      genes = live?.social.genes ?? archivedSocial(world, life.id)
      trials = []
      details = -1
      text('body-label', life.segments + ' 节 · ' + shape.links.length + ' 对肌肉')
      text('body-meta', '体长 ' + life.length!.toFixed(1) + '　' + beatHz(life.genome.speed).toFixed(2) + ' Hz')
      list.innerHTML = shape.links.map((_, i) => `<button data-joint="${i}">J${i + 1}</button>`).join('')
      choose(0)
    }
    if (lab) { compare(world, life); return }
    centers = skeleton(canvas, live ?? { ...life, shape, social: genes && { genes } }, wire, joint)
    const link = shape.links[joint], j = live?.body.joints[joint]
    if (details !== joint) {
      details = joint
      const scale = life.genome.size
      byId('properties').innerHTML = [
        ['节长', (link.length * scale).toFixed(2)], ['半宽', (link.depth * scale).toFixed(2)],
        ['鳍长', (link.fin * scale).toFixed(2)], ['肌力', link.force.toFixed(2)],
        ['刚度', link.stiffness.toFixed(2)], ['限位', '±' + degrees(link.limit)],
      ].map(([label, v]) => `<div>${label}<b>${v}</b></div>`).join('')
      const weights = (side: number) => link.motor.slice(side * MOTOR_FAN, (side + 1) * MOTOR_FAN).map(v => {
        const value = v / MOTOR_SCALE
        const places = Math.abs(value) < .005 && v !== 0 ? 3 : 2
        return `<span title="${value}" style="color:${v > 0 ? cyan : v < 0 ? coral : '#acc0d0'}">${value.toFixed(places)}</span>`
      }).join('')
      byId('motor-grid').innerHTML = '<b>权重</b>' + MOTOR_INPUTS.map(key => '<b>' + key + '</b>').join('') +
        '<b>左</b>' + weights(0) + '<b>右</b>' + weights(1)
    }
    text('joint-name', `J${joint + 1}  ·  ${j ? degrees(j.bend) : '静态'}`)
    text('motor-state', j ? `神经激励　左 ${percent(j.exciteL)}　右 ${percent(j.exciteR)}` : '历史结构 · 无实时信号')
    for (const side of ['left', 'right'] as const) {
      text(side + '-level', percent(j?.[side]))
      byId(side + '-fill').style.width = percent(j?.[side] ?? 0)
    }
  }
  return { draw, pause: () => playback(false), reset() { if (lab) byId('trial').click() } }
}
