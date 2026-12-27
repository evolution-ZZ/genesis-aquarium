import { addFood, createWorld, stepWorld, stepAccelerated, TICKS_PER_SECOND, type Creature, type World } from './sim/index.ts'
import { configure } from './sim/history.ts'
import { DEFAULT_SETTINGS, SETTING_MAX } from './sim/parameters.ts'
import { MAX_ARCHIVE_BYTES, MAX_ARCHIVE_MIB, parseWorld, serializeWorld } from './archive.ts'
import { createTank } from './render/tank.ts'
import { byId, text, updatePanels } from './panels.ts'
import { installIcons, icon } from './icons.ts'
import { installCompute } from './compute.ts'
import { installBackups } from './backups.ts'
import { setNetworkPage } from './social-view.ts'
import { installDesk } from './desk.ts'
import { download } from './download.ts'

installIcons()
byId('offline').hidden = !import.meta.env.PROD || !location.protocol.startsWith('http')
const input = (id: string) => byId<HTMLInputElement>(id)
const button = (id: string) => byId<HTMLButtonElement>(id)
const canvas = byId<HTMLCanvasElement>('ocean')
const tank = createTank(canvas)
const { camera } = tank
const toggles = document.querySelectorAll<HTMLButtonElement>('[data-open]')
const speedButtons = document.querySelectorAll<HTMLButtonElement>('[data-speed]')
let world = createWorld()
let selected: Creature | undefined
let panel: string | null = null
let following = false
let feeding = false
let paused = false
let multiplier = 1
let dirty = true
let messageTimer = 0
let lastFrame = 0
let accumulated = 0
let revision = 0
let waiting = false
function invalidate() { revision++; dirty = true }
const compute = installCompute(invalidate, notify)
const newSession = installBackups(() => world, w => replace(w, true), notify)

function notify(message: string) {
  clearTimeout(messageTimer)
  text('message', message)
  byId('message').hidden = false
  messageTimer = window.setTimeout(() => byId('message').hidden = true, 2600)
}

function follow(value: boolean) {
  following = value
  button('follow').setAttribute('aria-pressed', String(value))
  button('follow').querySelector('span')!.textContent = value ? '停止跟随' : '跟随个体'
  if (value) zoom(Math.max(2, camera.zoom))
}

function open(id: string | null, creature?: Creature) {
  if (panel) byId(panel).hidden = true
  panel = id
  selected = creature
  follow(false)
  // Keep the inspector away from the point that was just clicked.
  if (creature) byId('inspector').classList.toggle('left', camera.project(creature).x > camera.width / 2)
  if (id) byId(id).hidden = false
  toggles.forEach(b => b.setAttribute('aria-expanded', String(b.dataset.open === id)))
  dirty = true
}

function mode(feed: boolean) {
  feeding = feed
  button('inspect').setAttribute('aria-pressed', String(!feed))
  button('feed').setAttribute('aria-pressed', String(feed))
  if (feed) input('show-food').checked = true
  open(null)
}

toggles.forEach(b => b.onclick = () => open(b.dataset.open === panel ? null : b.dataset.open!))
document.querySelectorAll<HTMLButtonElement>('.close').forEach(b => b.onclick = () => open(null))
button('follow').onclick = () => follow(!following)
button('inspect').onclick = () => mode(false)
button('feed').onclick = () => mode(true)

function setPause(value: boolean) {
  invalidate()
  paused = value
  const b = button('pause')
  b.innerHTML = icon(paused ? 'play' : 'pause')
  b.setAttribute('aria-label', paused ? '继续' : '暂停')
  b.title = (paused ? '继续' : '暂停') + ' (空格)'
  lastFrame = 0
  dirty = true
}
button('pause').onclick = () => setPause(!paused)
speedButtons.forEach(b => b.onclick = () => {
  multiplier = Number(b.dataset.speed)
  speedButtons.forEach(other => other.setAttribute('aria-pressed', String(b === other)))
  dirty = true
})

function settings() {
  for (const key of ['light', 'mutation'] as const) {
    input(key).value = String(world.settings[key])
    text(key + '-value', world.settings[key].toFixed(2) + ' ×')
  }
  dirty = true
}
for (const key of ['light', 'mutation'] as const) {
  input(key).max = String(SETTING_MAX[key])
  input(key).oninput = () => {
    invalidate()
    configure(world, { [key]: input(key).valueAsNumber })
    settings()
  }
}
for (const id of ['sense', 'show-food']) input(id).onchange = () => dirty = true
button('defaults').onclick = () => {
  compute.reset()
  configure(world, DEFAULT_SETTINGS)
  input('sense').checked = input('show-food').checked = true
  settings()
}

function replace(next: World, pause = false) {
  world = next
  newSession()
  accumulated = 0
  mode(false)
  settings()
  setPause(pause)
  speedButtons[0].click()
  zoom(1)
  text('seed', world.seed)
  input('new-seed').value = String(world.seed)
  text('world-name', world.seed === 42 ? '初生海域' : '海域 #' + world.seed)
}

button('random').onclick = () => input('new-seed').value = String(crypto.getRandomValues(new Uint32Array(1))[0])
byId('create').onsubmit = e => {
  e.preventDefault()
  if (window.confirm('用所选种子重新开始？未导出的进度将丢失。')) {
    replace(createWorld(input('new-seed').valueAsNumber))
    notify('已创建新世界')
  }
}

button('save').onclick = () => {
  try {
    const name = `genesis-${world.seed}-t${world.tick}.json`
    download(name, serializeWorld(world), 'application/json')
    notify('已生成存档 ' + name)
  } catch (e) { notify(e instanceof Error ? e.message : '存档导出失败') }
}
button('load').onclick = () => input('file').click()
input('file').onchange = async () => {
  const file = input('file').files?.[0]
  if (!file) return
  input('file').value = ''
  try {
    if (file.size > MAX_ARCHIVE_BYTES) throw new Error(`请选择不超过 ${MAX_ARCHIVE_MIB} MiB 的存档。`)
    const next = parseWorld(await file.text())
    if (window.confirm(`读取种子 ${next.seed} 的存档？未导出的进度将丢失。`)) {
      replace(next, true)
      notify(next.history.socialSince !== null ? '旧档已迁移，升级时开始记录捕食与防御。' : '已恢复世界，按空格继续演化')
    }
  } catch (error) {
    notify(error instanceof Error ? error.message : '存档读取失败')
  }
}

function zoom(value: number, x?: number, y?: number) {
  camera.magnify(value, x, y)
  text('reset', Math.round(camera.zoom * 100) + '%')
  button('out').disabled = camera.zoom === 1
  button('in').disabled = camera.zoom === 4
  if (camera.zoom === 1 && following) follow(false)
  dirty = true
}
button('reset').onclick = () => zoom(1)
button('in').onclick = () => zoom(camera.zoom + .25)
button('out').onclick = () => zoom(camera.zoom - .25)
window.onresize = () => {
  tank.resize()
  zoom(following ? 2 : 1)
}
canvas.onwheel = e => {
  e.preventDefault()
  zoom(camera.zoom * Math.exp(-e.deltaY * .0013), e.clientX, e.clientY)
}

let pointer: { x: number; y: number } | null = null
let drag: { id: number; x: number; y: number; left: number; top: number; moved: boolean } | null = null
canvas.onpointerdown = e => {
  if (e.button !== 0 || drag) return
  canvas.setPointerCapture(e.pointerId)
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: camera.x, top: camera.y, moved: false }
}
canvas.onpointermove = e => {
  if (e.pointerType !== 'touch') pointer = { x: e.clientX, y: e.clientY }
  dirty = true
  if (!drag || drag.id !== e.pointerId) return
  const dx = e.clientX - drag.x
  const dy = e.clientY - drag.y
  if (Math.hypot(dx, dy) > 4) drag.moved = true
  if (drag.moved && camera.zoom > 1) {
    follow(false)
    camera.setOffset(drag.left - dx, drag.top - dy)
  }
}
canvas.onpointerleave = () => { pointer = null; dirty = true }
canvas.onlostpointercapture = e => { if (drag?.id === e.pointerId) drag = null }
canvas.onpointerup = e => {
  if (drag?.id !== e.pointerId) return
  const click = !drag.moved
  drag = null
  dirty = true
  if (!click || byId('hud').hidden) return
  const pos = { x: e.clientX, y: e.clientY }
  if (feeding) {
    const { x, y } = camera.unproject(pos)
    const before = world.food.length
    input('show-food').checked = true
    invalidate()
    addFood(world, x, y)
    if (before === world.food.length) notify('食物已达上限')
  } else {
    const creature = tank.pick(world, pos)
    open(creature ? 'inspector' : null, creature)
  }
}

button('full').onclick = async () => {
  try {
    if (document.fullscreenElement) await document.exitFullscreen()
    else await document.documentElement.requestFullscreen()
  } catch { notify('浏览器未允许全屏，请尝试 F11') }
}
document.onfullscreenchange = () => {
  const full = Boolean(document.fullscreenElement)
  button('full').innerHTML = icon(full ? 'exit' : 'full')
  button('full').title = full ? '退出全屏 (F)' : '全屏 (F)'
  button('full').setAttribute('aria-label', full ? '退出全屏' : '全屏')
}
function immersive(enabled: boolean) {
  byId('hud').hidden = enabled
  button('restore').hidden = !enabled
  byId('message').hidden = true
  mode(false)
}
button('hide').onclick = () => immersive(true)
button('restore').onclick = () => immersive(false)
const desk = installDesk({
  device: () => compute.active,
  current: () => world,
  status: () => ({ paused, multiplier, gpu: compute.active?.adapter }),
  pause: () => setPause(!paused),
  faster: () => {
    const choices = Array.from(speedButtons)
    choices[(choices.findIndex(b => Number(b.dataset.speed) === multiplier) + 1) % choices.length].click()
  },
  locate: creature => {
    mode(false)
    open('inspector', creature)
    follow(true)
  },
})
button('records').onclick = () => desk.show('history', selected?.id)
button('stats-history').onclick = () => desk.show('history')
button('see-network').onclick = () => { setNetworkPage(false); desk.show('network', selected?.id) }
button('see-social').onclick = () => { setNetworkPage(true); desk.show('network', selected?.id) }
button('live-contact').onclick = button('stats-encounters').onclick = () => desk.showEncounters()
button('see-tree').onclick = () => desk.show('tree', selected?.id)
button('see-body').onclick = () => desk.show('body', selected?.id)
// Run the real simulation in short slices. Both the portable HTML and Pages
// can demonstrate an evolved individual with no network or second seed file.
button('sample').onclick = async () => {
  if (!window.confirm('用种子 42 的五分钟演化样本替换当前世界？请先导出想保留的进度。')) return
  const original = world, example = createWorld(42)
  const length = 300 * TICKS_PER_SECOND
  const sample = button('sample')
  sample.disabled = true
  try {
    while (example.tick < length) {
      text('sample-label', '正在演化 ' + Math.floor(example.tick / length * 100) + '%')
      await new Promise(requestAnimationFrame)
      if (world !== original || panel !== 'archive' || desk.visible) return
      const start = performance.now()
      do {
        stepWorld(example, Math.min(60, length - example.tick))
      } while (example.tick < length && performance.now() - start < 25)
    }
    replace(example, true)
    desk.showEncounters()
    const filter = byId<HTMLSelectElement>('event-filter')
    filter.value = 'kill'
    filter.dispatchEvent(new Event('change'))
  } finally {
    sample.disabled = false
    text('sample-label', '体验 5 分钟演化样本')
  }
}
document.onkeydown = e => {
  if (e.altKey || e.metaKey || e.ctrlKey || e.repeat) return
  if (desk.replaying) return
  if (desk.visible) {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return
    if (e.code === 'Space') { e.preventDefault(); setPause(!paused) }
    if (e.code === 'KeyE') desk.hide()
    return
  }
  if (e.code === 'Escape') {
    if (byId('hud').hidden) immersive(false)
    else if (panel) open(null)
    else mode(false)
    return
  }
  if (e.target instanceof HTMLInputElement) return
  if (e.code === 'Space') {
    e.preventDefault()
    setPause(!paused)
  }
  if (e.code === 'KeyF') button('full').click()
  if (e.code === 'KeyH') immersive(!byId('hud').hidden)
  if (e.code === 'KeyE' && !byId('hud').hidden) desk.show('history', selected?.id)
  if (e.code === 'Digit0') zoom(1)
  if (!byId('hud').hidden && ['Digit1', 'Digit2'].includes(e.code)) mode(e.code === 'Digit2')
}

// Display at most 30 frames/s. Only whole fixed ticks touch the world; clamp
// catch-up after a stall and never simulate time spent in a hidden tab.
function frame(now: number) {
  requestAnimationFrame(frame)
  if (document.hidden) return
  const dt = lastFrame ? now - lastFrame : 0
  if (lastFrame && dt < 1000 / 30 - .8) return
  lastFrame = now
  if (!paused) accumulated += Math.min(dt, 250) * TICKS_PER_SECOND * multiplier / 1000
  accumulated = Math.min(accumulated, TICKS_PER_SECOND * multiplier / 4)
  const steps = paused || waiting ? 0 : Math.floor(accumulated)
  if (steps) {
    accumulated -= steps
    const engine = compute.active
    if (engine) {
      const token = revision
      waiting = true
      void stepAccelerated(world, steps, engine, () => revision === token, compute.failed)
        .finally(() => { waiting = false; dirty = true })
    } else {
      stepWorld(world, steps)
      dirty = true
    }
  }
  compute.refresh()
  if (desk.visible && !desk.replaying) desk.draw()
  if (!dirty) return
  if (selected && !world.creatures.includes(selected)) {
    notify('个体 #' + selected.id + ' 已死亡')
    open(null)
  }
  if (following && selected) camera.center(selected)
  const hover = pointer && !feeding && !byId('hud').hidden ? tank.pick(world, pointer) : undefined
  canvas.style.cursor = drag?.moved ? 'grabbing' : feeding ? 'crosshair' : hover ? 'pointer' : camera.zoom > 1 ? 'grab' : 'default'
  tank.render(world, selected, hover?.id ?? null, input('sense').checked, input('show-food').checked)
  updatePanels(world, paused, selected)
  dirty = false
}
document.onvisibilitychange = () => { lastFrame = 0; invalidate() }
replace(world)
requestAnimationFrame(frame)
