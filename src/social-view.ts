import { byId, text } from './panels.ts'
import { type Life } from './sim/history.ts'
import type { Creature, World } from './sim/index.ts'
import { IN_STRIDE, SOCIAL_OUT, SOCIAL_START, UNIT, inferCPU } from './sim/brain.ts'
import { cosine } from './sim/angles.ts'
import { archivedSocial, BEHAVIOR_LABELS, SOCIAL_COUNT, SOCIAL_INPUTS, SOCIAL_OUTPUTS,
  SOCIAL_FAN, SOCIAL_SCALE, type SocialGenes } from './sim/social.ts'

const pose = byId<HTMLSelectElement>('pose-choice')
const angle = byId<HTMLInputElement>('angle-choice')
const view = byId('social-view')
const decisions = byId('decisions')
const matrix = byId('synapses')
let selected = 3
let subject: Life | undefined, donor: Life | undefined
let genes: SocialGenes | undefined, parent: SocialGenes | undefined
let update = true
const pct = (x: number) => Math.round(x * 100) + '%'

export function setNetworkPage(social: boolean) {
  if (!byId('experiment-view').hidden) byId('experiment').click()
  byId('central-view').hidden = social
  view.hidden = !social
  byId('central-tab').setAttribute('aria-pressed', String(!social))
  byId('social-tab').setAttribute('aria-pressed', String(social))
  update = true
}
byId('central-tab').onclick = () => setNetworkPage(false)
byId('social-tab').onclick = () => setNetworkPage(true)
pose.onchange = angle.oninput = () => { update = true }
decisions.onclick = e => {
  const b = (e.target as Element).closest<HTMLElement>('[data-output]')
  if (!b) return
  selected = Number(b.dataset.output)
  update = true
}

// Replay identical synthetic sensory conditions through the actual inference
// kernel. No fictitious animal enters the world, even for a dead ancestor.
function probe(g: SocialGenes) {
  const data = new Int32Array(IN_STRIDE)
  data.set(g.weights, SOCIAL_START)
  const bearing = angle.valueAsNumber / 180
  const jaw = Number(pose.value === '1'), guard = Number(pose.value === '2')
  const signals = [bearing, bearing * jaw, 0, cosine(bearing * Math.PI), .5, 0, 0,
    pose.value === '0' ? -1 : 1, jaw, guard, 0, 0, .5, 0]
  data.set(signals.map(v => Math.round(v * UNIT)), SOCIAL_START + SOCIAL_COUNT)
  const out = inferCPU({ count: 1, data })
  return Array.from(out.slice(SOCIAL_OUT), x => x / UNIT)
}

function compare(life: Life, current: SocialGenes) {
  const offset = angle.valueAsNumber
  text('angle-value', offset === 0 ? '正前方' : (offset < 0 ? '左 ' : '右 ') + Math.abs(offset) + '°')
  const row = (id: number, g: SocialGenes) => '<b>#' + id + '</b>' +
    probe(g).map(n => '<span>' + pct(n) + '</span>').join('')
  byId('response-result').innerHTML = '<b>个体</b>' + SOCIAL_OUTPUTS.map(key => '<b>' + key + '</b>').join('') +
    row(life.id, current) + (parent && donor ? row(donor.id, parent) : '')
}

function details(life: Life, current: SocialGenes) {
  text('sense-hardware', '颚力 ' + pct(current.jaw) + '　护甲 ' + pct(current.armor))
  decisions.innerHTML = SOCIAL_OUTPUTS.map((key,i) =>
    `<button data-output="${i}" aria-pressed="${i === selected}">${key}<strong></strong><i></i></button>`).join('')
  text('synapse-title', SOCIAL_OUTPUTS[selected] + ' · 输入权重')
  text('sensor-note', '点击上方输出切换 · 信号 / 权重')
  matrix.innerHTML = [...SOCIAL_INPUTS, '偏置'].map((label,i) => {
    const v = current.weights[SOCIAL_FAN * selected + i] / SOCIAL_SCALE
    return `<div>${label}<small></small><b class="${v < 0 ? 'neg' : ''}" title="${v}">${v.toFixed(3)}</b></div>`
  }).join('')
  compare(life, current)
}

export function drawSocial(world: World, life: Life, live?: Creature) {
  if (view.hidden) return
  if (subject !== life) {
    subject = life
    genes = live?.social.genes ?? archivedSocial(world, life.id)
    donor = life.parentId !== null && (world.history.socialSince === null || life.born > world.history.socialSince)
      ? world.history.lives[life.parentId] : undefined
    parent = donor && archivedSocial(world, donor.id)
    byId('social-content').hidden = !genes
    byId('social-missing').hidden = !!genes
    update = true
  }
  if (!genes) return
  if (update) { details(life, genes); update = false }
  const s = live?.social
  text('sense-title', !s ? '历史个体 · 无实时信号' :
    s.target ? (s.behavior === 'bite' ? '关注 #' : BEHAVIOR_LABELS[s.behavior] + ' · 关注 #') + s.target : '感知范围内无邻居')
  const values = s && [s.turn, s.drive, s.focus, s.bite, s.guard]
  decisions.querySelectorAll('button').forEach((b,i) => {
    const value = values?.[i]
    const label = value === undefined ? '—' : pct(value)
    const number = b.querySelector('strong')!
    if (number.textContent !== label) {
      number.textContent = label
      b.querySelector('i')!.style.width = pct(Math.abs(value ?? 0))
    }
  })
  matrix.querySelectorAll('small').forEach((b,i) => {
    const label = !s?.target ? '—' : ((s.inputs[i] ?? UNIT) / UNIT).toFixed(2)
    if (b.textContent !== label) b.textContent = label
  })
}
