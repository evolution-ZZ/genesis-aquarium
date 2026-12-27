import SeekWorker from './replay-worker.ts?worker&inline'
import type { Reply, Request } from './replay-worker.ts'
import { advanceReplay, beginReplay, replayPlan, verifyReplay, type ReplayPlan } from './sim/replay.ts'
import { TICKS_PER_SECOND, type World } from './sim/index.ts'
import type { Life } from './sim/history.ts'
import { UNIT } from './sim/brain.ts'
import { BEHAVIOR_LABELS, behaviorTarget } from './sim/social.ts'
import { download } from './download.ts'
import { serializeWorld } from './archive.ts'
import { createTank } from './render/tank.ts'
import { byId, elapsed, text } from './panels.ts'
import { icon } from './icons.ts'

interface Controls {
  current(): World
  status(): { paused: boolean }
  pause(): void
}

export function installReplay(actions: Controls) {
  const dialog = byId<HTMLDialogElement>('replay')
  const slider = byId<HTMLInputElement>('film-progress')
  const loading = byId('film-loading')
  const play = byId<HTMLButtonElement>('film-play')
  const save = byId<HTMLButtonElement>('film-save')
  const follow = byId<HTMLButtonElement>('film-follow')
  const canvas = byId<HTMLCanvasElement>('film')
  let tank: ReturnType<typeof createTank> | undefined
  let worker: Worker | undefined
  let source: World, plan: ReplayPlan
  let past: World | undefined, life: Life | undefined
  let revision = 0, start = 0, end = 0, destination = 0
  let frameId = 0, last = 0, fraction = 0, speed = 1
  let scrubbing = false
  let resume = false, playing = false, auto = false, tracking = false

  function setPlay(value: boolean) {
    playing = value
    play.innerHTML = icon(value ? 'pause' : 'play')
    play.title = value ? '暂停回放' : '播放'
    last = fraction = 0
    cancelAnimationFrame(frameId)
    if (value) frameId = requestAnimationFrame(frame)
  }

  function fail(error: unknown) {
    past = undefined
    setPlay(false)
    play.disabled = save.disabled = true
    loading.hidden = false
    text('film-loading', error instanceof Error ? error.message : String(error))
  }

  function draw() {
    if (!past || !tank || !dialog.open) return
    const c = life && past.creatures.find(c => c.id === life!.id)
    if (c && tracking) {
      tank.camera.magnify(3.1)
      tank.camera.center(c)
    } else if (!tracking) tank.camera.magnify(1)
    tank.render(past, c, null, true, true)
    slider.value = String(past.tick)
    text('film-time', elapsed(past.tick))
    text('film-stats', `第 ${past.tick.toLocaleString()} 步 · 生物 ${past.creatures.length} · 食物 ${past.food.length}`)
    let info = `光照 ${past.settings.light} ×　变异 ${past.settings.mutation} ×`
    if (c) {
      const turn = c.brain.action[0] / UNIT
      const command = turn === 0 ? '直行' : (turn > 0 ? '右转 ' : '左转 ') + Math.round(Math.abs(turn) * 100) + '%'
      const { behavior } = c.social, target = behaviorTarget(past, c)
      const action = behavior === 'idle' ? command : BEHAVIOR_LABELS[behavior] + (target ? ' · #' + target : '')
      const { meals, combat } = past.history.lives[c.id]
      info = `能量 ${c.energy.toFixed(1)}　摄食 ${meals}　捕食 ${combat!.kills}　${action}　游速 ${c.speed.toFixed(1)}`
    } else if (life) {
      const killer = life.combat?.killer
      const fate = killer ? '被 #' + killer + ' 捕食' : '能量耗尽'
      info = `#${life.id} ${fate} · 寿命 ${elapsed(past.tick - life.born)} · 摄食 ${life.meals} 次`
    }
    text('film-focus', info)
  }

  function frame(now: number) {
    if (!playing || !past || !dialog.open) return
    if (document.hidden) last = 0
    const dt = last ? Math.min(200, now - last) : 0
    last = now
    fraction += dt * speed * TICKS_PER_SECOND / 1000
    if (fraction >= 1) {
      try {
        advanceReplay(past, plan, Math.min(end, past.tick + Math.floor(fraction)))
        fraction %= 1
        if (past.tick === end) {
          verifyReplay(source, past)
          setPlay(false)
        }
        draw()
      } catch (error) { return fail(error) }
    }
    if (playing) frameId = requestAnimationFrame(frame)
  }

  function receive(data: Reply) {
    if (!dialog.open || data.id !== revision) return
    if (data.error) return fail(data.error)
    if (data.world) {
      try {
        verifyReplay(source, data.world)
        past = data.world
        loading.hidden = true
        play.disabled = start === end
        save.disabled = false
        draw()
        setPlay(auto && past.tick < end)
      } catch (error) { fail(error) }
    } else {
      const percent = Math.min(100, Math.floor(100 * (data.at ?? 0) / Math.max(1, destination)))
      text('film-loading', `正在重建 ${elapsed(destination)} 的世界　${percent}%`)
    }
  }

  // Keep the offline file usable even where blob workers are unavailable.
  function fallback(id: number) {
    if (id !== revision || !dialog.open) return
    const w = beginReplay(plan)
    function chunk() {
      if (id !== revision || !dialog.open) return
      try {
        const t = performance.now()
        while (w.tick < destination && performance.now() - t < 14) {
          advanceReplay(w, plan, Math.min(destination, w.tick + 100))
        }
        if (w.tick === destination) receive({ id, world: w })
        else {
          receive({ id, at: w.tick })
          setTimeout(chunk, 0)
        }
      } catch (error) { fail(error) }
    }
    chunk()
  }

  function seek(tick: number, run: boolean, first = false) {
    scrubbing = false
    setPlay(false)
    destination = tick
    auto = run
    const id = ++revision
    past = undefined
    slider.value = String(tick)
    text('film-time', elapsed(tick))
    text('film-stats', '从种子和干预记录回放')
    text('film-focus', '')
    play.disabled = save.disabled = true
    loading.hidden = false
    receive({ id, at: 0 })
    if (!worker) return fallback(id)
    const request: Request = { id, tick, plan: first ? plan : undefined }
    worker.postMessage(request)
  }

  function toggle() {
    if (!past || play.disabled) return
    if (past.tick === end) seek(start, true)
    else setPlay(!playing)
  }

  byId('film-close').onclick = () => dialog.close()
  byId('film-restart').onclick = () => seek(start, true)
  play.onclick = toggle
  dialog.onkeydown = e => {
    if (e.code === 'Space') {
      e.preventDefault()
      if (!e.repeat) toggle()
    }
  }
  slider.oninput = () => {
    setPlay(false)
    scrubbing = true
    revision++
    save.disabled = play.disabled = true
    text('film-time', elapsed(slider.valueAsNumber))
  }
  // Some browsers omit change when a drag finishes at its starting value.
  function commitSeek() {
    if (scrubbing && dialog.open) seek(slider.valueAsNumber, false)
  }
  slider.onchange = slider.onlostpointercapture = slider.onblur = commitSeek
  follow.onclick = () => {
    tracking = !tracking
    follow.setAttribute('aria-pressed', String(tracking))
    draw()
  }
  byId('film-speed').onclick = () => {
    speed = speed === 1 ? 2 : speed === 2 ? 5 : speed === 5 ? 10 : 1
    text('film-speed', speed + '×')
  }
  save.onclick = () => {
    if (!past) return
    try {
      verifyReplay(source, past)
      download(`genesis-${past.seed}-t${past.tick}-branch.json`, serializeWorld(past), 'application/json')
      text('film-tip', '已导出分支存档')
    } catch (error) { fail(error) }
  }
  new ResizeObserver(() => {
    if (tank && dialog.open) { tank.resize(); draw() }
  }).observe(canvas)

  dialog.onclose = () => {
    revision++
    setPlay(false)
    worker?.terminate()
    worker = undefined
    past = undefined
    if (resume && actions.current() === source && actions.status().paused) actions.pause()
  }
  return {
    get visible() { return dialog.open },
    open(tick: number, person?: Life) {
      source = actions.current()
      if (source.history.socialSince !== null) return
      resume = !actions.status().paused
      if (resume) actions.pause()
      plan = replayPlan(source)
      life = person
      end = life?.died ?? plan.end
      start = life?.born ?? 0
      speed = 1
      tracking = !!life
      follow.hidden = !life
      follow.setAttribute('aria-pressed', String(tracking))
      slider.min = String(start)
      slider.max = String(end)
      slider.disabled = start === end
      text('film-title', life ? `#${life.id} · 第 ${life.generation} 代` : '历史回放')
      text('film-tip', '原世界已暂停')
      text('film-speed', '1×')
      text('film-end', elapsed(end))
      dialog.showModal()
      tank ??= createTank(canvas)
      tank.resize()
      try {
        const session = worker = new SeekWorker()
        worker.onmessage = (e: MessageEvent<Reply>) => receive(e.data)
        worker.onerror = e => {
          e.preventDefault()
          if (session !== worker || !dialog.open) return
          worker?.terminate()
          worker = undefined
          fallback(revision)
        }
      } catch { worker = undefined }
      seek(tick, true, true)
    },
  }
}
