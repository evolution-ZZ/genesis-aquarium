import { byId, text } from './panels.ts'
import { fitCanvas } from './chronicle.ts'
import { FAMILIES } from './render/animals.ts'
import { beatHz } from './sim/body.ts'
import type { Genome, World } from './sim/index.ts'
import type { Life } from './sim/history.ts'
import { inherited, inheritedSocial, type SocialGenes } from './sim/social.ts'

export function installGenePlot(pick: (id: number) => void) {
  const canvas = byId<HTMLCanvasElement>('gene-path')
  const choice = byId<HTMLSelectElement>('gene-choice')
  let line: Life[] = []
  const social = new Map<number, Pick<SocialGenes, 'jaw' | 'armor'>>()
  let parent: SocialGenes | undefined
  let focus = 0
  const left = 45, right = 19

  function draw() {
    if (line.length < 2 || !canvas.clientWidth) return
    const metric = choice.value as keyof Genome | 'segments' | 'length' | 'jaw' | 'armor'
    const { ctx, width, height } = fitCanvas(canvas)
    const traits = metric === 'jaw' || metric === 'armor'
    const trait = line.map(l => metric === 'jaw' || metric === 'armor' ? social.get(l.id)?.[metric] ?? null :
      metric === 'length' || metric === 'segments' ? l[metric] :
      metric === 'speed' ? l.segments === null ? null : beatHz(l.genome.speed) : l.genome[metric])
    let lo = Infinity, hi = -Infinity
    for (const value of trait) { if (value === null) continue; lo = Math.min(lo, value); hi = Math.max(hi, value) }
    const scale = (width - left - right) / (trait.length - 1)
    const Y = (n: number) => (height - 24) * (hi === lo ? .5 : .13 + .74 * (hi - n) / (hi - lo))
    const fmt = (v: number | null) => v === null ? '无记录' :
      v.toFixed(metric === 'size' || traits ? 3 : metric === 'segments' ? 0 : metric === 'speed' ? 2 : 1)
    if (!Number.isFinite(lo)) {
      text('gene-reading', traits ? '此时尚无捕食性状记录' : '此时尚无分节身体记录')
      return
    }
    const color = FAMILIES[line[0].family].color
    ctx.font = '12px "Segoe UI", sans-serif'
    ctx.fillStyle = '#adc8d9'
    ctx.textAlign = 'right'
    ctx.fillText(fmt(hi), left - 7, Y(hi) + 4)
    if (hi !== lo) ctx.fillText(fmt(lo), left - 7, Y(lo) + 4)
    const stride = Math.max(1, Math.ceil(47 / scale))
    for (let i = 0; i < trait.length; i += stride) {
      const x = left + scale * i
      ctx.fillStyle = '#bedfff19'
      ctx.fillRect(x, 0, 1, height - 22)
      ctx.textAlign = 'center'
      ctx.fillStyle = '#adc8d9'
      ctx.fillText('G' + line[i].generation, x, height - 4)
    }
    ctx.beginPath()
    for (let i = 0; i < line.length; i++) if (trait[i] !== null) ctx.lineTo(left + scale * i, Y(trait[i]!))
    ctx.strokeStyle = color
    ctx.lineWidth = 1.6
    ctx.stroke()
    for (let i = 0; i < line.length; i++) {
      if (trait[i] === null || (scale < 12 && i !== focus)) continue
      ctx.beginPath()
      ctx.arc(left + scale * i, Y(trait[i]!), i === focus ? 4.5 : 2.5, 0, Math.PI * 2)
      ctx.fillStyle = i === focus ? '#f1fdff' : color
      ctx.fill()
    }
    const selected = line[focus]
    text('gene-reading', `第 ${selected.generation} 代 · #${selected.id}　${fmt(trait[focus])}`)
  }
  function point(offset: number) {
    return Math.min(line.length - 1, Math.max(0, Math.round((offset - left) / (canvas.clientWidth - left - right) * (line.length - 1))))
  }
  canvas.onpointermove = e => { focus = point(e.offsetX); draw() }
  canvas.onpointerleave = () => { focus = line.length - 1; draw() }
  canvas.onclick = e => pick(line[point(e.offsetX)].id)
  choice.onchange = draw
  new ResizeObserver(draw).observe(canvas)
  return (world: World, branch: Life[]) => {
    byId('ancestry').hidden = branch.length < 2
    if (line.at(-1) !== branch.at(-1)) {
      focus = branch.length - 1
      social.clear()
      parent = undefined
      // Only one forward pass through the selected lineage is needed, even
      // for long-running worlds. Old lives without social genes stay blank.
      const subject = branch[focus]
      const { socialSince } = world.history
      const lives = Object.fromEntries(branch.map(l => [l.id, l]))
      for (const { life, genes } of inheritedSocial(world.seed, lives, socialSince)) {
        if (life.id === subject.parentId && inherited(subject, socialSince)) parent = genes
        social.set(life.id, { jaw: genes.jaw, armor: genes.armor })
      }
    }
    line = branch
    draw()
    return parent
  }
}
