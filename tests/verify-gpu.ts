import { connectGPU } from '../src/gpu.ts'
import { addFood, createWorld, stepAccelerated, stepWorld } from '../src/sim/index.ts'
import { inferCPU, prepareBatch } from '../src/sim/brain.ts'
import { configure } from '../src/sim/history.ts'
import { assayCPU, TRIALS } from '../src/sim/assay.ts'

const box = document.getElementById('result')!
const print = (text: string) => box.textContent += '\n' + text

async function check() {
  const engine = await connectGPU(print)
  try {
    box.textContent = engine.adapter + '　硬件适配器'
    print('校验通过　' + engine.checked + ' 份输入，记忆、邻居反应、运动意图和肌肉激励逐项相同')
    for (const seed of [42, 0, 4294967295]) {
      const gpu = createWorld(seed)
      const cpu = createWorld(seed)
      for (let i = 0; i < 12; i++) {
        if (i === 4) for (const w of [cpu, gpu]) addFood(w, 750, 470)
        if (i === 6) for (const w of [cpu, gpu]) configure(w, { light: .35, mutation: 2.8 })
        stepWorld(cpu, 93)
        const count = await stepAccelerated(gpu, 93, engine, undefined, e => { throw e })
        if (count !== 93 || JSON.stringify(cpu) !== JSON.stringify(gpu)) {
          throw new Error('世界状态不一致，种子 ' + seed + '，第 ' + cpu.tick + ' 步')
        }
      }
      print(`种子 ${seed}　${cpu.tick} 步，出生 ${cpu.births}，死亡 ${cpu.deaths}，完整世界一致`)
    }
    print('实际仿真提交 ' + engine.batches + ' 批')
    const world = createWorld()
    for (const n of [50, 512]) {
      const batch = prepareBatch(Array.from({ length: n }, (_, i) => world.creatures[i % 50]), world.food)
      const start = performance.now()
      const rounds = 2000
      for (let i = 0; i < rounds; i++) inferCPU(batch)
      const cpu = (performance.now() - start) / rounds
      const begin = performance.now()
      for (let i = 0; i < 100; i++) await engine.predict(batch)
      const gpu = (performance.now() - begin) / 100
      print(`${n} 个体每批平均　CPU ${cpu.toFixed(4)} ms　GPU ${gpu.toFixed(4)} ms`)
    }
    const weights = world.creatures[0].brain.weights
    const reference = assayCPU(weights)
    const result = await engine.assay(weights)
    if (result.length !== reference.length || result.some((v, i) => v !== reference[i])) {
      throw new Error('感知实验输出不一致')
    }
    const cpuStart = performance.now()
    for (let i = 0; i < 5; i++) assayCPU(weights)
    const cpuMs = (performance.now() - cpuStart) / 5
    const gpuStart = performance.now()
    for (let i = 0; i < 5; i++) await engine.assay(weights)
    const gpuMs = (performance.now() - gpuStart) / 5
    print(`感知实验 ${TRIALS} 组完全一致　CPU ${cpuMs.toFixed(2)} ms　GPU ${gpuMs.toFixed(2)} ms`)
    print('全部通过')
    box.dataset.status = 'ok'
  } finally { engine.destroy() }
}

void check().catch(e => {
  print('未通过　' + String(e))
  box.dataset.status = 'failed'
})
