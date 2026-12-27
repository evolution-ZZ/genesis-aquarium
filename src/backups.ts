import { ARCHIVE_VERSION, ArchiveSizeError, MAX_ARCHIVE_BYTES, MAX_ARCHIVE_MIB, parseWorld, serializeWorld } from './archive.ts'
import { byId, elapsed, text } from './panels.ts'
import type { World } from './sim/index.ts'

interface Slot {
  version?: number
  key: string
  seed: number
  tick: number
  saved: number
}

function connect(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('genesis-aquarium-v2', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('meta', { keyPath: 'key' })
      request.result.createObjectStore('content')
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('存储被占用'))
  })
}

function read<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

// Atomically update the snapshot and its small directory entry. Reading the
// directory never needs to materialize all three (potentially large) worlds.
function write(db: IDBDatabase, slot: Slot, json: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(['meta', 'content'], 'readwrite')
    const directory = tx.objectStore('meta')
    const content = tx.objectStore('content')
    directory.put(slot)
    content.put(json, slot.key)
    const items = directory.getAll()
    items.onsuccess = () => {
      const all: Slot[] = items.result
      for (const old of all.filter(s => s.version === slot.version).sort((a, b) => b.saved - a.saved).slice(3)) {
        content.delete(old.key)
        directory.delete(old.key)
      }
    }
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
  })
}

export function installBackups(current: () => World, restore: (w: World) => void, notify: (s: string) => void) {
  const autosave = byId<HTMLInputElement>('autosave')
  const button = byId<HTMLButtonElement>('checkpoint')
  const list = byId('backups')
  const preference = 'genesis-v2-auto'
  let session = ''
  let last = ''
  let db: IDBDatabase | undefined
  let busy = false
  let warned = false
  const usualNote = byId('backup-note').textContent
  try { autosave.checked = localStorage.getItem(preference) !== 'off' } catch { /* IDB may still work */ }
  autosave.onchange = () => {
    try { localStorage.setItem(preference, autosave.checked ? 'on' : 'off') } catch { /* current page only */ }
  }

  async function refresh() {
    if (!db) return
    const slots: Slot[] = await read(db.transaction('meta').objectStore('meta').getAll())
    list.replaceChildren()
    for (const slot of slots.sort((a, b) => b.saved - a.saved)) {
      const item = document.createElement('button')
      const when = new Date(slot.saved).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
      item.textContent = (slot.version === ARCHIVE_VERSION ? '' : '旧档 ') + '#' + slot.seed + ' · ' + elapsed(slot.tick)
      const date = document.createElement('small')
      date.textContent = when
      item.title = '读取此本机存档'
      item.append(date)
      item.onclick = async () => {
        if (!db || !window.confirm('恢复这份本机存档？当前未保存的进度会丢失。')) return
        try {
          const json = await read(db.transaction('content').objectStore('content').get(slot.key))
          if (typeof json !== 'string') throw new Error('存档已被替换')
          restore(parseWorld(json))
          // Keep the source backup readable by the previous version.
          if (slot.version === ARCHIVE_VERSION) session = slot.key
          notify(slot.version === ARCHIVE_VERSION ? '已恢复本机进度，按空格继续' : '已迁移旧档，接下来会另存为新世界')
        } catch { notify('无法读取这份本机存档'); void refresh() }
      }
      list.append(item)
    }
  }

  async function save(manual = false) {
    if (!db || busy || (!manual && !autosave.checked)) return
    const w = current()
    const fingerprint = [session, w.tick, w.nextFoodId, w.settings.light, w.settings.mutation, w.history.events.length].join('/')
    if (!manual && (last === fingerprint || w.tick === 0)) return
    busy = true
    button.disabled = true
    try {
      const json = serializeWorld(w)
      await write(db, { version: ARCHIVE_VERSION, key: session, saved: Date.now(), seed: w.seed, tick: w.tick }, json)
      if (w !== current()) return
      last = fingerprint
      await refresh()
      if (json.length > MAX_ARCHIVE_BYTES * .8) {
        const note = `存档已达 ${Math.floor(json.length / 1048576)} MiB，上限 ${MAX_ARCHIVE_MIB} MiB，请及时导出 JSON 留存。`
        text('backup-note', note)
        if (manual || !warned) notify(note)
        warned = true
      } else if (manual) notify('已保存到本机')
    } catch (error) {
      if (w !== current()) return
      autosave.checked = false
      if (error instanceof ArchiveSizeError) {
        notify(error.message)
        text('backup-note', error.message)
        return
      }
      notify('本机保存失败，请手动导出 JSON 存档')
      text('backup-note', '请检查浏览器存储权限和剩余空间。')
    } finally {
      busy = false
      button.disabled = false
    }
  }
  button.disabled = true
  button.onclick = () => void save(true)
  void connect().then(async database => {
    db = database
    button.disabled = false
    await refresh()
    window.setInterval(() => void save(), 60000)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void save()
    })
  }).catch(() => {
    autosave.checked = false
    button.disabled = autosave.disabled = true
    text('backup-note', '此浏览器未提供本机存储，请使用 JSON 导出和读档。')
  })

  return () => {
    session = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
    last = ''
    warned = false
    if (!autosave.disabled) text('backup-note', usualNote)
  }
}
