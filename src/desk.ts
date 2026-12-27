import { byId, elapsed, text } from './panels.ts'
import { installChronicle } from './chronicle.ts'
import { networkPlot } from './net-view.ts'
import { drawSocial } from './social-view.ts'
import { installBodyView } from './body-view.ts'
import { beatHz } from './sim/body.ts'
import { installAssay } from './assay-view.ts'
import { installGenePlot } from './gene-plot.ts'
import { installReplay } from './replay-view.ts'
import type { GPUInference } from './gpu.ts'
import { downloadReport } from './download.ts'
import { drawPortrait, FAMILIES } from './render/animals.ts'
import { ancestors, archivedShape, archivedWeights, inheritsBody, familyIndex, type Life } from './sim/history.ts'
import { MOTOR_COUNT, type Morphology } from './sim/morphology.ts'
import { csvRows, type Report } from './sim/records.ts'
import { TICKS_PER_SECOND, type Creature, type World } from './sim/index.ts'
import { archivedSocial, type SocialGenes } from './sim/social.ts'
import { icon } from './icons.ts'

type Page = 'history' | 'tree' | 'network' | 'body'
interface Actions {
  device(): GPUInference | undefined
  current(): World
  status(): { paused: boolean; multiplier: number; gpu?: string }
  pause(): void
  faster(): void
  locate(creature: Creature): void
}

const PAGE_SIZE = 10
const dialog = byId<HTMLDialogElement>('desk')
const pageButtons = dialog.querySelectorAll<HTMLButtonElement>('[data-page]')
const button = (id: string) => byId<HTMLButtonElement>(id)
const filter = byId<HTMLSelectElement>('status-filter')
const search = byId<HTMLInputElement>('find-id')
const avatar = byId<HTMLCanvasElement>('avatar').getContext('2d')!
const color = (life: Life) => FAMILIES[life.family].color
const status = (life: Life) => life.died === null ? '存活' : '已死亡'

function relative(x: number, prev: number | undefined, places = 2) {
  if (prev === undefined) return ''
  const delta = x - prev
  return Math.abs(delta) < .5 * 10 ** -places ? '<small>不变</small>' :
    `<small class="${delta > 0 ? 'up' : 'down'}">${delta > 0 ? '+' : ''}${delta.toFixed(places)}</small>`
}

export function installDesk(actions: Actions) {
  const replay = installReplay(actions)
  const anatomy = installBodyView()
  const assay = installAssay(actions.device)
  const plotGenes = installGenePlot(id => { pick(id); draw(true) })
  dialog.onclose = assay.close
  let page: Page = 'history'
  let source: World | undefined
  let selected = 0
  let index: ReturnType<typeof familyIndex>
  let lastFamily = ''
  let lastIndex = ''
  let lastDraw = -Infinity
  let peoplePage = 0
  let chosenWeights: number[] | undefined
  let chosenShape: Morphology | undefined
  let chosenSocial: SocialGenes | undefined
  let allAncestors = false
  let notice = 0
  const chronicle = installChronicle(actions.current, id => { pick(id); switchPage('tree') }, (t, life) => replay.open(t, life))

  function flash(message: string) {
    clearTimeout(notice)
    text('desk-message', message)
    byId('desk-message').hidden = false
    notice = window.setTimeout(() => byId('desk-message').hidden = true, 2400)
  }
  function refreshIndex() {
    const w = actions.current()
    const stamp = [w.births, w.deaths].join('/')
    if (lastIndex === stamp) return
    index = familyIndex(w.history)
    const roots = index.lives.filter(l => l.parentId === null)
    text('root-option', w.history.migrated ? '已知初始个体' :
      '创始谱系 ' + roots.filter(r => lineSize(r)).length + ' / ' + roots.length)
    lastIndex = stamp
    renderPeople()
  }
  function lineSize(l: Life) {
    return (index.survivors.get(l.id) ?? 0) + Number(l.died === null)
  }
  function filtered() {
    if (filter.value === 'root') return index.lives.filter(l => l.parentId === null)
      .sort((a, b) => lineSize(b) - lineSize(a) || (index.descendants.get(b.id) ?? 0) - (index.descendants.get(a.id) ?? 0) || a.id - b.id)
    return index.lives.filter(l => {
      if (filter.value === 'all') return true
      return filter.value === 'living' ? l.died === null : l.died !== null
    }).reverse()
  }
  function renderPeople() {
    const lives = filtered()
    const pages = Math.max(1, Math.ceil(lives.length / PAGE_SIZE))
    peoplePage = Math.min(pages - 1, Math.max(0, peoplePage))
    const slice = lives.slice(peoplePage * PAGE_SIZE, (peoplePage + 1) * PAGE_SIZE)
    byId('people').innerHTML = slice.length ? slice.map(l => `
      <button data-id="${l.id}" aria-pressed="${l.id === selected}" title="${status(l)} · 第 ${l.generation} 代">
        <i class="dot ${l.died === null ? '' : 'gone'}" style="--c:${color(l)}"></i>
        <b>#${l.id}</b><span>${filter.value === 'root' ? lineSize(l) + ' 存活' : 'G' + l.generation}</span>
      </button>`).join('') : '<p class="empty">没有匹配个体</p>'
    text('people-page', (peoplePage + 1) + ' / ' + pages)
    button('people-prev').disabled = !peoplePage
    button('people-next').disabled = peoplePage + 1 >= pages
  }

  function pick(id: number) {
    const w = actions.current()
    if (!w.history.lives[id]) return flash('未找到该编号的个体')
    selected = id
    search.value = ''
    lastFamily = ''
    chosenWeights = undefined
    chosenShape = undefined
    chosenSocial = undefined
    allAncestors = false
    refreshIndex()
    let position = filtered().findIndex(l => l.id === id)
    if (position < 0) {
      filter.value = 'all'
      position = filtered().findIndex(l => l.id === id)
    }
    peoplePage = Math.floor(position / PAGE_SIZE)
    renderPeople()
    byId('detail').scrollTop = 0
    byId('people').scrollLeft = 0
    byId('people').querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    lastDraw = -Infinity
  }

  function updateCombat(life: Life) {
    const s = life.combat
    if (!s) return
    const duration = (ticks: number) => (ticks / TICKS_PER_SECOND).toFixed(ticks < TICKS_PER_SECOND ? 2 : 1) + ' s'
    text('life-kills', s.kills)
    text('life-bites', s.bites)
    text('life-blocks', s.blocks)
    text('life-chase', duration(s.chaseTicks))
    text('life-flee', duration(s.fleeTicks))
    text('life-guard', duration(s.guardTicks))
  }

  function renderTree(w: World, life: Life, weights: number[]) {
    const { lives } = w.history
    const stamp = [life.id, life.died, w.births, w.deaths, allAncestors].join('/')
    if (lastFamily === stamp) {
      text('meals', life.meals)
      updateCombat(life)
      return
    }
    lastFamily = stamp
    const path = ancestors(w.history, life.id)
    const donor = plotGenes(w, [...path, life])
    const parent = path.at(-1)
    const childIds = index.children.get(life.id) ?? []
    const root = path[0] ?? life
    const branch = (l: Life) => `<button class="branch" data-id="${l.id}" title="第 ${l.generation} 代 · ${status(l)}">
      <i class="dot ${l.died === null ? '' : 'gone'}" style="--c:${color(l)}"></i>#${l.id}</button>`
    const more = path.length > 5 ? `<button id="more-ancestors">${allAncestors ? '收起' : '另 ' + (path.length - 4) + ' 代'}</button>` : ''
    const links = path.length > 5 && !allAncestors ?
      branch(path[0]) + more + path.slice(-3).map(branch).join('') : path.map(branch).join('') + more
    const missing = root.parentId !== null ? `<small>上溯至 #${root.parentId} 时缺少旧记录</small>` : ''
    const children = childIds.map(id => branch(lives[id])).join('')
    const killer = life.combat?.killer
    const outcome = killer ? `被 <button data-id="${killer}">#${killer}</button> 捕食` :
      life.died === null ? '' : life.combat ? '能量耗尽' : '旧档无遭遇数据'
    const combat = life.combat ? `
      <div class="life-encounters">
        <div class="life-combat-head">
          <strong>遭遇记录</strong>
          <span>${outcome}</span>
          <button id="see-encounters">查看遭遇 ${icon('history')}</button>
        </div>
        <div class="life-stats" title="追逐、逃逸、防御按每一步的主要行为计时。同一时刻只计入一种。">
          <span>捕食<b id="life-kills"></b></span>
          <span title="包括致死命中">命中<b id="life-bites"></b></span>
          <span>格挡<b id="life-blocks"></b></span>
          <span>追逐<b id="life-chase"></b></span>
          <span>逃逸<b id="life-flee"></b></span>
          <span>防御<b id="life-guard"></b></span>
        </div>
      </div>` : ''
    byId('lineage').innerHTML = `
      <div class="family-numbers">
        <span>直接子代<b>${childIds.length}</b></span>
        <span>全部后代<b>${index.descendants.get(life.id) ?? 0}</b></span>
        <span>在世后代<b>${index.survivors.get(life.id) ?? 0}</b></span>
        <span>记录摄食<b id="meals">${life.meals}</b></span>
      </div>
      ${combat}
      <div class="tree-diagram" style="--c:${color(life)}">
        <div class="relatives ancestors">${links || (life.parentId ? '' : '<small>初始个体</small>')}${missing}</div>
        <div class="focus-life">#${life.id}<small>第 ${life.generation} 代</small></div>
        <div class="relatives children">${children || '<small>暂无直接子代</small>'}</div>
      </div>
      <div class="tree-caption"><span>上方为祖先，下方为直接子代</span><span>● 存活　○ 已死亡</span></div>`
    updateCombat(life)
    const inherited = parent && life.mutation !== null
    const changed = inherited ? archivedWeights(w, parent.id).filter((v, i) => v !== weights[i]).length : null
    const g = life.genome, p = parent?.genome
    const kin = parent && inheritsBody(life, w.history.motionSince) ? parent : undefined
    const prev = kin && archivedShape(w, kin.id)
    const motor = chosenShape?.links.flatMap(l => l.motor)
    const oldMotor = prev?.links.flatMap(l => l.motor)
    const common = Math.min(oldMotor?.length ?? 0, motor?.length ?? 0)
    const mutations = oldMotor?.slice(0, common).filter((v, i) => motor?.[i] !== v).length
    const delta = ((chosenShape?.links.length ?? 0) - (prev?.links.length ?? 0)) * MOTOR_COUNT
    const structure = !prev ? '' : delta === 0 ? '节数不变' : delta > 0 ? '新增 14 个参数' : '减少 14 个参数'
    const rhythm = life.segments === null ? '—' : beatHz(g.speed).toFixed(2)
    const socialChanges = donor?.weights.filter((weight, i) => chosenSocial?.weights[i] !== weight).length
    const social = chosenSocial ? `
        <div>颚力<b>${chosenSocial.jaw.toFixed(3)}</b>${relative(chosenSocial.jaw, donor?.jaw, 3)}</div>
        <div>护甲<b>${chosenSocial.armor.toFixed(3)}</b>${relative(chosenSocial.armor, donor?.armor, 3)}</div>
        <div class="social-changes">社交参数变化<b>${socialChanges === undefined ? '—' : socialChanges + ' / ' + chosenSocial.weights.length}</b>
          <small>${donor ? '相对亲代' : '初始网络'}</small></div>` : ''
    byId('traits').innerHTML = `
      <div class="section-head"><h3>遗传性状</h3><span>${parent ? '相对亲代 #' + parent.id : '无亲代可对照'}</span></div>
      <div class="gene-table">
        <div>体节数<b>${life.segments ?? '—'}</b>${relative(life.segments ?? 0, kin?.segments ?? undefined, 0)}</div>
        <div>体长<b>${life.length?.toFixed(2) ?? '—'}</b>${relative(life.length ?? 0, kin?.length ?? undefined)}</div>
        <div>体型<b>${g.size.toFixed(3)}</b>${relative(g.size, p?.size, 3)}</div>
        <div>感知半径<b>${g.sense.toFixed(2)}</b>${relative(g.sense, p?.sense)}</div>
        <div>基础频率 Hz<b>${rhythm}</b>${relative(beatHz(g.speed), kin && beatHz(kin.genome.speed))}</div>
        <div>中枢参数变化<b>${changed === null ? '—' : changed + ' / ' + weights.length}</b><small>${life.mutation === null ? '初始权重' : '变异 ' + life.mutation + ' ×'}</small></div>
        <div>运动参数变化<b>${common ? mutations + ' / ' + common : '—'}</b><small>${common ? '共有的关节' : ''}</small></div>
        <div>运动参数总数<b>${motor?.length ?? '—'}</b><small>${structure}</small></div>
        ${social}
      </div>`
  }

  function drawPerson(force: boolean) {
    const world = actions.current()
    const life = world.history.lives[selected]
    byId('empty-person').hidden = !!life
    byId('detail').hidden = !life
    if (!life) return
    const live = world.creatures.find(c => c.id === selected)
    if (!chosenWeights) {
      chosenWeights = live?.brain.weights ?? archivedWeights(world, selected)
      chosenShape = live?.shape ?? archivedShape(world, selected)
      chosenSocial = live?.social.genes ?? archivedSocial(world, selected)
    }
    if (force || performance.now() - lastDraw >= 350) {
      lastDraw = performance.now()
      refreshIndex()
      text('specimen-title', FAMILIES[life.family].name + ' #' + life.id + ' · 第 ' + life.generation + ' 代')
      byId('specimen-title').style.color = color(life)
      const info = life.died === null ? '存活 · 年龄 ' + elapsed(world.tick - life.born) : elapsed(life.died) + ' 死亡'
      text('specimen-info', elapsed(life.born) + ' 出生　' + info)
      button('locate').hidden = !live
      button('replay-life').hidden = world.history.socialSince !== null
      if (page === 'tree') renderTree(world, life, chosenWeights)
    }
    drawPortrait(avatar, live ?? { ...life, shape: chosenShape, social: chosenSocial && { genes: chosenSocial } })
    if (page === 'body') anatomy.draw(world, life, chosenShape, live)
    if (page === 'network' && !assay.draw(world, life, chosenWeights)) {
      networkPlot(chosenWeights, live?.brain, actions.status().gpu)
      drawSocial(world, life, live)
    }
  }

  function draw(force = false) {
    const world = actions.current()
    const { paused, multiplier } = actions.status()
    text('desk-clock', elapsed(world.tick))
    text('desk-speed', multiplier + '×')
    const pause = button('desk-pause')
    if (pause.dataset.paused !== String(paused)) {
      pause.dataset.paused = String(paused)
      pause.innerHTML = icon(paused ? 'play' : 'pause')
      pause.title = paused ? '继续' : '暂停'
    }
    if (page === 'history') chronicle.draw(force)
    else drawPerson(force)
  }

  function switchPage(next: Page) {
    if (next !== 'network') assay.close()
    if (next !== 'body') anatomy.pause()
    page = next
    byId('chronicle').hidden = page !== 'history'
    byId('individual').hidden = page === 'history'
    byId('tree-view').hidden = page !== 'tree'
    byId('body-view').hidden = page !== 'body'
    byId('network-view').hidden = page !== 'network'
    pageButtons.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.page === page)))
    byId('detail').scrollTop = 0
    if (page !== 'history') refreshIndex()
    if (page !== 'history') byId('people').querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    draw(true)
  }

  function exportsOpen(open: boolean) {
    byId('exports').hidden = !open
    button('report').setAttribute('aria-expanded', String(open))
  }
  function revealEvents() {
    byId('event-filter').parentElement!.scrollIntoView({ block: 'start' })
  }
  byId('report').onclick = () => exportsOpen(!!byId('exports').hidden)
  dialog.onclick = event => {
    const target = event.target as HTMLElement
    if (!target.closest('#report')) exportsOpen(false)
    const report = target.closest<HTMLElement>('[data-report]')?.dataset.report as Report | undefined
    if (report) {
      const w = actions.current()
      try { downloadReport(`genesis-${w.seed}-${w.tick}-${report}.csv`, csvRows(w, report)) }
      catch { flash('导出失败，请使用命令行从 JSON 存档导出。') }
    }
    const node = target.closest<HTMLElement>('#individual [data-id]')
    if (node) { pick(Number(node.dataset.id)); draw(true) }
    if (target.closest('#see-encounters')) {
      chronicle.reset(true, selected)
      switchPage('history')
      revealEvents()
    }
    if (target.closest('#more-ancestors')) { allAncestors = !allAncestors; draw(true) }
  }
  pageButtons.forEach(b => b.onclick = () => switchPage(b.dataset.page as Page))
  byId('desk-pause').onclick = actions.pause
  byId('desk-speed').onclick = actions.faster
  byId('desk-close').onclick = () => dialog.close()
  filter.onchange = () => { peoplePage = 0; renderPeople() }
  byId('people-prev').onclick = () => { peoplePage--; renderPeople() }
  byId('people-next').onclick = () => { peoplePage++; renderPeople() }
  byId('lookup').onsubmit = e => {
    e.preventDefault()
    const id = search.value.trim().replace(/^#/, '')
    if (!/^\d+$/.test(id)) return flash('请输入个体编号')
    if (!actions.current().history.lives[Number(id)]) return flash('未找到该编号的个体')
    search.blur()
    pick(Number(id))
    draw(true)
  }
  button('locate').onclick = () => {
    const c = actions.current().creatures.find(a => a.id === selected)
    if (!c) return flash('该个体已死亡，可在族谱中查看后代')
    dialog.close()
    actions.locate(c)
  }
  button('replay-world').onclick = () => replay.open(0)
  button('replay-life').onclick = () => {
    const life = actions.current().history.lives[selected]
    if (life) replay.open(life.born, life)
  }
  return {
    get visible() { return dialog.open },
    get replaying() { return replay.visible },
    showEncounters(id?: number) { this.show('history', id, true) },
    show(next: Page, id?: number, encounters = false) {
      const world = actions.current()
      const changed = source !== world
      if (changed) {
        source = world
        lastIndex = ''
        filter.value = 'all'
        search.value = ''
        selected = 0
      }
      const h = world.history
      button('replay-world').hidden = h.socialSince !== null
      byId('legacy').hidden = h.socialSince === null
      if (h.socialSince !== null) text('legacy', '旧档迁移 · 捕食与遭遇记录始于 ' + elapsed(h.socialSince) +
        (h.migrated ? '，早期祖系可能缺失' : '，保留原有族谱与中枢网络') + '。旧模型无法从头回放。')
      text('desk-seed', '种子 ' + world.seed)
      byId('desk-message').hidden = true
      exportsOpen(false)
      anatomy.reset()
      dialog.showModal()
      const first = id ?? (selected || world.creatures.at(-1)?.id || world.nextCreatureId - 1)
      if (h.lives[first]) pick(first)
      chronicle.reset(encounters, encounters ? id : undefined)
      switchPage(next)
      if (encounters) revealEvents()
    },
    hide() { dialog.close() },
    draw,
  }
}
