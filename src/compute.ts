import { connectGPU, type GPUInference } from './gpu.ts'
import { byId, text } from './panels.ts'

export function installCompute(cancel: () => void, notify: (s: string) => void) {
  const toggle = byId<HTMLInputElement>('use-gpu')
  let engine: GPUInference | undefined
  let attempt = 0
  const normal = '当前使用 CPU。启用后校验并计算中枢、邻居感知和各节肌肉激励。小种群通常用 CPU 更快。'

  function cpu(reason?: string) {
    attempt++
    cancel()
    engine?.destroy()
    engine = undefined
    toggle.checked = false
    text('engine', 'CPU')
    text('gpu-note', reason ? '已回到 CPU。' + reason : normal)
    if (reason) notify('WebGPU 不可用，已继续使用 CPU')
  }

  function refresh() {
    if (!engine || byId('settings').hidden) return
    const stats = engine.batches ? `已提交 ${engine.batches} 批，上批耗时 ${engine.lastMs.toFixed(2)} ms（含读回）。` : '等待下一次推理。'
    text('gpu-note', `${engine.adapter} · 中枢、邻居与肌肉 ${engine.checked} 组校验通过。${stats}`)
  }

  toggle.onchange = async () => {
    if (!toggle.checked) return cpu()
    const token = ++attempt
    text('gpu-note', '正在连接硬件并与 CPU 逐项比对…')
    text('engine', '检测中')
    try {
      const device = await connectGPU(reason => { if (attempt === token) cpu(reason) })
      if (attempt !== token) return device.destroy()
      engine = device
      text('engine', 'GPU')
      refresh()
      notify('已启用 ' + engine.adapter + ' 神经推理')
    } catch (error) {
      if (token === attempt) cpu(error instanceof Error ? error.message : '初始化失败')
    }
  }
  return {
    get active() { return engine },
    refresh, reset: () => cpu(),
    failed: (reason: unknown) => cpu(reason instanceof Error ? reason.message : '推理中断'),
  }
}
