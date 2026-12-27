const paths = {
  radar: 'M21 12a9 9 0 1 1-9-9M17 12a5 5 0 1 1-5-5m0 5 8-8M13 12a1 1 0 1 1-2 0 1 1 0 0 1 2 0Z',
  spine: 'M4 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM12 16a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM23 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM3 8l5.5 6.5m3 .5 8-6M6 5l4 5.5 5-3.5M15 18l5-3',
  history: 'M3 10a9 9 0 1 1 1 7M3 5v5h5M12 7v5l3 2',
  tree: 'M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zM12 8v4M6 16v-4h12v4',
  network: 'M8 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm0 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM20 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0ZM8 7l8 4m0 2-8 4M6 8v8',
  chip: 'M5 5h14v14H5zM9 9h6v6H9zM9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6',
  down: 'm6 9 6 6 6-6',
  stats: 'M4 19V5M4 19h16M7.5 14.5l4-5 3.5 2 5-7',
  settings: 'M4 7h4m5 0h7M4 17h8m5 0h3M13 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Zm4 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0Z',
  full: 'M3 9V4a1 1 0 0 1 1-1h5m6 0h5a1 1 0 0 1 1 1v5m0 6v5a1 1 0 0 1-1 1h-5m-6 0H4a1 1 0 0 1-1-1v-5',
  exit: 'M3 9h6V3M15 3v6h6M21 15h-6v6M9 21v-6H3',
  waves: 'M2 6q2.5-3 5 0t5 0 5 0 5 0M2 12q2.5-3 5 0t5 0 5 0 5 0M2 18q2.5-3 5 0t5 0 5 0 5 0',
  fish: 'M6 12Q14 1 22 12 14 23 6 12ZM6 12 2 8v8Zm10-1 .1 0M9 9l1-4 5 2m-6 8 1 4 5-2',
  food: 'M12 3a3 3 0 1 0 .01 6A3 3 0 0 0 12 3ZM6 12a3 3 0 1 0 .01 6A3 3 0 0 0 6 12Zm11 1a3 3 0 1 0 .01 6 3 3 0 0 0-.01-6Z',
  dna: 'M6 2C6 11 18 13 18 22M18 2C18 11 6 13 6 22M6.5 4H17.5M9 8H15M9 16H15M6.5 20H17.5',
  pointer: 'M4 3.5 20.5 11l-7 2.5-3 7Z',
  feed: 'M3 11 13 3l4 5-10 8zM9 7l4 5m4-4 3 1m-5 6h.1m5-2h.1M9 20h.1m9-1h.1',
  minus: 'M5 12h14',
  plus: 'M5 12h14m-7-7v14',
  close: 'M6 6l12 12M6 18 18 6',
  eye: 'M2 12Q12-3 22 12 12 27 2 12ZM15.3 12a3.3 3.3 0 1 1-6.6 0 3.3 3.3 0 1 1 6.6 0Z',
  hidden: 'M3 3l18 18M9 5q7-2 13 7l-3 4M6 6l-4 6q6 9 15 6M10 10a3 3 0 0 0 4 4',
  target: 'M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0ZM12 1v5m0 12v5M1 12h5m12 0h5M11.5 12h1',
  save: 'M12 3v12m-5-5 5 5 5-5M4 15v4q0 1 1 1h14q1 0 1-1v-4',
  load: 'M12 16V4M7 9l5-5 5 5M4 15v4q0 1 1 1h14q1 0 1-1v-4',
  random: 'M4 4h16v16H4ZM8 8h.1m3.9 4h.1m3.9 4h.1',
  pause: 'M7 5h2v14H7zm8 0h2v14h-2z',
  play: 'M7 4v16l12-8z',
}

export function icon(name: keyof typeof paths) {
  const fill = ['pause', 'play', 'food'].includes(name) ? 'currentColor' : 'none'
  return `<svg viewBox="0 0 24 24" width="20" height="20" fill="${fill}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name]}"/></svg>`
}

export function installIcons() {
  document.querySelectorAll<HTMLElement>('[data-icon]').forEach(element => {
    element.innerHTML = icon(element.dataset.icon as keyof typeof paths)
  })
}
