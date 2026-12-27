// A deterministic backdrop. Its random stream is independent of the simulation.
type Context = CanvasRenderingContext2D
type Random = () => number
const W = 1600
const H = 900
const { cos, sin, exp, floor, PI } = Math

function canvas(width: number, height: number) {
  const layer = document.createElement('canvas')
  layer.width = width
  layer.height = height
  return layer.getContext('2d')!
}

function noiseField(random: Random) {
  const grid = Float32Array.from({ length: 65536 }, random)
  function at(x: number, y: number) {
    return grid[(x & 255) + ((y & 255) << 8)]!
  }
  return (x: number, y: number) => {
    const i = floor(x), j = floor(y)
    const dx = x - i, dy = y - j
    const u = dx * dx * (3 - 2 * dx), v = dy * dy * (3 - 2 * dy)
    return (1 - v) * ((1 - u) * at(i, j) + u * at(i + 1, j))
      + v * ((1 - u) * at(i, j + 1) + u * at(i + 1, j + 1))
  }
}

// Project surface highlights down a fan of light shafts. This CPU pass runs once.
function water(ctx: Context, shimmer: Context, random: Random) {
  const noise = noiseField(random)
  const image = ctx.createImageData(W, H)
  const rays = shimmer.createImageData(W, shimmer.canvas.height)
  const pixels = image.data
  for (let y = 0, p = 0; y < H; y++) {
    const depth = 1 - y / H
    const light = exp(-y / 280)
    const surface = exp(-y / 68)
    const perspective = 1 / (1 + y * 0.00076)
    for (let x = 0; x < W; x++) {
      const ray = (x - 630 - y * .33) * perspective
      const glow = exp(-ray * ray / 207000)
      const scatter = noise(x / 260, y / 172) * .42 + noise(x / 98, y / 74) * .16
      const mist = depth * (.57 + scatter) * (.54 + .46 * glow)
      const bands = noise(ray / 90, 36) * .52 + noise(ray / 23, 93) * .32
        + noise(ray / 6, 72) * .12 + noise(ray / 2.5, 8) * .04
      let caustic = 0
      if (y < 260) {
        const u = x / 51, v = y / 8 + y * y / 430
        const warp = noise(u / 2, v / 2) * 3 + noise(u * 3, v * 2) * .34
        const wave = noise(u + warp, v + warp) * .68 + noise(u * 4, v * 3) * .32
        caustic = (surface - .022) * (.16 + glow) * (wave * wave * wave * 2.4 - .38)
      }
      const sun = light * (.12 + glow * (.11 + bands * bands * 1.48))
      if (y < rays.height) {
        const alpha = (1 - y / rays.height) ** 2
        rays.data[p] = 104
        rays.data[p + 1] = 246
        rays.data[p + 2] = 251
        rays.data[p + 3] = alpha * (Math.max(0, caustic) * 171
          + glow * Math.max(0, noise(ray / 40, 21) - .58) * 79)
      }
      const grain = 3 * (random() - .5)
      pixels[p++] = 3 + 5 * mist + 7 * sun + 78 * caustic + grain
      pixels[p++] = 17 + 35 * mist + 100 * sun + 100 * caustic + grain
      pixels[p++] = 33 + 47 * mist + 103 * sun + 94 * caustic + grain
      pixels[p++] = 255
    }
  }
  ctx.putImageData(image, 0, 0)
  shimmer.putImageData(rays, 0, 0)
}

function dot(ctx: Context, x: number, y: number, radius: number) {
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, PI * 2)
  ctx.fill()
}

function bloom(ctx: Context, x: number, y: number, radius: number, color: string) {
  const light = ctx.createRadialGradient(x, y, 0, x, y, radius)
  light.addColorStop(0, color)
  light.addColorStop(1, 'transparent')
  ctx.fillStyle = light
  ctx.fillRect(x - radius, y - radius, 2 * radius, 2 * radius)
}

/** A tapered leaf with a contrasting folded edge. */
function blade(ctx: Context, x: number, y: number, angle: number, length: number,
  width: number, bend: number, rim: string) {
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(angle)
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.bezierCurveTo(-width, -.27 * length, bend - width, -.45 * length, 0, -length)
  ctx.bezierCurveTo(bend + width, -.45 * length, width, -.27 * length, 0, 0)
  ctx.fill()
  ctx.fillStyle = rim
  ctx.beginPath()
  ctx.moveTo(0, 0)
  ctx.bezierCurveTo(0, -.27 * length, bend, -.45 * length, 0, -length)
  ctx.bezierCurveTo(bend + width, -.45 * length, width, -.27 * length, 0, 0)
  ctx.fill()
  ctx.restore()
}

function kelp(ctx: Context, x: number, y: number, height: number, lean: number,
  random: Random, rim: string) {
  const count = 16
  const freq = random() * 2 + 4, phase = random() * PI
  ctx.save()
  ctx.translate(x, y)
  ctx.rotate(lean)
  ctx.strokeStyle = ctx.fillStyle
  let prev = 0
  for (let i = 1; i <= count; i++) {
    const t = i / count
    const center = height * t * .14 * sin(freq * t + phase)
    const top = -height * t
    ctx.lineWidth = height * (.021 - .017 * t)
    ctx.beginPath()
    ctx.moveTo(prev, top + height / count)
    ctx.lineTo(center, top)
    ctx.stroke()
    const tilt = Math.atan((center - prev) * count / height)
    const side = i % 2 ? 1 : -1
    const size = height * (.15 + .17 * random()) * (1 - t * .53)
    blade(ctx, center, top, tilt + side * (1.35 - t * .92) * (.65 + .45 * random()),
      size, size * (.07 + random() * .09), side * size * random() * .58, rim)
    prev = center
  }
  ctx.restore()
}

function garden(ctx: Context, random: Random, x: number, y: number, size: number, side: number) {
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(side, 1)
  const rim = '#0b4a5d'
  ctx.fillStyle = '#021628'
  kelp(ctx, 0, 0, size, .27, random, rim)
  kelp(ctx, 6, 0, size * .74, .64, random, rim)
  for (let i = 0; i < 22; i++) {
    const len = (.12 + .48 * random()) * size
    blade(ctx, random() * 101 - 45, 22, 2 * random() - .4, len, len * .07,
      len * (random() - .5), rim)
  }
  ctx.restore()
}

function polyps(ctx: Context, random: Random, x: number, y: number, count: number) {
  ctx.save()
  bloom(ctx, x, y - 43, 72, '#00beb22a')
  for (let i = 0; i < count; i++) {
    const h = 17 + 89 * random()
    const dx = h * (random() - .5)
    const tip = x + dx
    const radius = .6 + random() * 1.4
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.bezierCurveTo(x, y - h * .7, tip - 8, y - h * .47, tip, y - h)
    ctx.strokeStyle = '#12869b78'
    ctx.lineWidth = radius * .54
    ctx.stroke()
    bloom(ctx, tip, y - h, radius * 5, '#19eccb64')
    ctx.fillStyle = '#67f6dcda'
    dot(ctx, tip, y - h, radius * .78)
  }
  ctx.restore()
}

function seaFan(ctx: Context, x: number, y: number, height: number, random: Random) {
  const color = ctx.fillStyle
  ctx.strokeStyle = color
  function grow(x0: number, y0: number, angle: number, size: number, depth: number) {
    const heading = angle * .87 + (random() - .5) * .66
    const x1 = x0 + sin(heading) * size, y1 = y0 - cos(heading) * size
    ctx.lineWidth = .45 + depth * size * .026
    ctx.beginPath()
    ctx.moveTo(x0, y0)
    ctx.quadraticCurveTo(x0 + sin(angle) * size * .5, y0 - cos(angle) * size * .5, x1, y1)
    ctx.stroke()
    if (depth === 0) {
      if (random() < .18) {
        ctx.fillStyle = 'rgba(65,223,208,.32)'
        dot(ctx, x1, y1, .38 + random() * 1.15)
        ctx.fillStyle = color
      }
      return
    }
    const side = random() > .5 ? 1 : -1
    grow(x1, y1, heading + side * .59, size * (.54 + random() * .31), depth - 1)
    grow(x1, y1, heading - side * .26, size * (.65 + random() * .26), depth - 1)
  }
  for (let i = -2; i <= 2; i++) grow(x, y, i * .58, height * .25, 6)
}

function reef(ctx: Context, random: Random) {
  const noise = noiseField(random)
  ctx.lineCap = 'round'
  bloom(ctx, 130, 744, 475, '#0b7b927c')
  bloom(ctx, 1450, 803, 502, '#0c749180')
  bloom(ctx, 560, 911, 555, '#13466852')
  bloom(ctx, 1040, 972, 473, '#11456765')
  // Draw the shelves back-to-front, including vegetation anchored to each ridge.
  const terraces = [
    { center: 858, rise: 340, color: '#061d33', rim: '#07283c' },
    { center: 900, rise: 299, color: '#04192b', rim: '#062d3d' },
    { center: 933, rise: 280, color: '#021123', rim: '#073147' },
    { center: 973, rise: 263, color: '#010c1b', rim: '#062639' },
  ]
  terraces.forEach(({ center, rise, color, rim }, layer) => {
    const skyline = (x: number) => {
      const edge = Math.abs(x / 800 - 1) ** ((x < 800 ? 2.7 : 1.8) + layer * .45)
      const cliff = noise(x / 193, layer) * 92 + noise(x / 54, layer + 4) * 39
        + noise(x / 14, layer + 8) * 16 + noise(x / 3, layer + 12) * 7
      return center - rise * edge + (80 - cliff) * (.78 + edge)
    }
    ctx.fillStyle = color
    ctx.beginPath()
    ctx.moveTo(0, H)
    for (let x = 0; x <= W; x++) ctx.lineTo(x, skyline(x))
    ctx.lineTo(W, H)
    ctx.fill()
    for (let i = 0; i < 1400; i++) {
      const x = random() * W, y = skyline(x)
      const height = (.2 + Math.abs(x / 800 - 1) ** 3) * (1 + layer * .38)
      const len = 3 + 32 * random() ** 3 * height
      blade(ctx, x, y + 2, random() * 1.7 - .85, len, 1 + len * .10, len * .32, color)
    }
    if (layer === 2) {
      garden(ctx, random, 8, 702, 306, 1)
      garden(ctx, random, 140, 805, 153, 1)
      garden(ctx, random, 1589, 706, 258, -1)
      garden(ctx, random, 1371, 834, 144, -1)
    }
    for (const side of [1, -1]) {
      const base = side === 1 ? 0 : W
      for (let i = 0; i < 16; i++) {
        const distance = random() ** 1.6
        const x = base + side * (20 + 334 * distance)
        const height = (1 - distance * .77) * (.22 + layer * .34) * (46 + random() * 148)
        kelp(ctx, x, skyline(x) + 7, height, side * (random() - .28) * .88, random, rim)
      }
      if (layer > 0) {
        const x = base + side * ((side === 1 ? 144 : 104) + 50 * layer)
        ctx.fillStyle = layer === 2 ? '#12485e' : rim
        seaFan(ctx, x, skyline(x) + 10, 60 + 27 * layer, random)
        ctx.fillStyle = color
      }
    }
    for (let i = 0; i < 3000; i++) {
      const x = random() * W
      ctx.fillStyle = i % 16 ? rim : '#48cbd4'
      ctx.globalAlpha = random() * .35
      dot(ctx, x, skyline(x) + random() ** 2 * 76, random() * 1.5)
    }
    ctx.globalAlpha = 1
    if (layer === 0) {
      bloom(ctx, 1390, 755, 270, '#197a9650')
      bloom(ctx, 238, 705, 323, '#197c9360')
    }
  })
  polyps(ctx, random, 80, 678, 15)
  polyps(ctx, random, 165, 814, 16)
  polyps(ctx, random, 1544, 740, 17)
  polyps(ctx, random, 1462, 765, 11)
  polyps(ctx, random, 1287, 864, 7)
}

export function createHabitat(): (ctx: Context, time: number) => void {
  let state = 2377
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
  const background = canvas(W, H)
  const shimmer = canvas(W, 475)
  water(background, shimmer, random)
  reef(background, random)
  const shade = background.createRadialGradient(800, 385, 380, 800, 385, 980)
  shade.addColorStop(0, '#00081800')
  shade.addColorStop(1, '#00051688')
  background.fillStyle = shade
  background.fillRect(0, 0, W, H)

  const motes = Array.from({ length: 520 }, () => ({
    x: random() * W,
    y: random() * H,
    radius: .25 + random() ** 2 * 1.4,
    speed: .8 + random() * 3,
    phase: random() * PI * 2,
  }))
  return (ctx, time) => {
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, 0, W, H)
    ctx.clip()
    ctx.drawImage(background.canvas, 0, 0, W, H)
    ctx.globalAlpha = .62 + .13 * cos(time * .73)
    const swell = .5 + .5 * sin(time * .34)
    ctx.drawImage(shimmer.canvas, -26 + 24 * sin(time * .65), 0,
      W + 52 + 36 * swell, shimmer.canvas.height * (1 + .23 * swell))
    ctx.fillStyle = '#a2ebff'
    for (const m of motes) {
      const x = m.x + 19 * sin(time * .13 + m.phase)
      const y = H - (m.y + time * m.speed) % H
      ctx.globalAlpha = .16 + .12 * sin(time * m.speed * .25 + m.phase)
      dot(ctx, x, y, m.radius)
    }
    ctx.restore()
  }
}
