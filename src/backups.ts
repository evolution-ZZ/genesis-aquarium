import { parseWorld, serializeWorld } from './archive.ts'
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
      item.textContent = (slot.version === 3 ? '' : '旧档 ') + '#' + slot.seed + ' · ' + elapsed(slot.tick)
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
          if (slot.version === 3) session = slot.key
          notify('已恢复本机进度，按空格继续')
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
      await write(db, { version: 3, key: session, saved: Date.now(), seed: w.seed, tick: w.tick }, serializeWorld(w))
      last = fingerprint
      await refresh()
      if (manual) notify('已保存到本机')
    } catch {
      autosave.checked = false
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
  }
}
