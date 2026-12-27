import {
  FAN_IN, HIDDEN, INPUTS, IN_STRIDE, OUT_STRIDE, OUTPUTS, READOUT, UNIT, WEIGHT, WEIGHTS,
  MAX_WEIGHT, SOCIAL_START, SOCIAL_OUT, MOTOR_OUT, MOTOR_START, MOTOR_STRIDE, inferCPU, type Batch, type InferenceEngine,
} from './sim/brain.ts'
import { SOCIAL_COUNT, SOCIAL_FAN, SOCIAL_SCALE, SOCIAL_OUTPUTS } from './sim/social.ts'
import { MAX_JOINTS, MOTOR_COUNT, MOTOR_FAN, MOTOR_SCALE } from './sim/morphology.ts'
import { MAX_CREATURES } from './sim/parameters.ts'
import { COLS, ROUNDS, stimuli, TRIALS } from './sim/assay.ts'

// TypeScript's DOM library exposes the interfaces but omits these two
// runtime namespaces. Use the browser's constants, never hardcoded bit masks.
declare const GPUBufferUsage: Readonly<Record<'STORAGE' | 'COPY_DST' | 'COPY_SRC' | 'MAP_READ', number>>
declare const GPUMapMode: { readonly READ: number }

// One invocation per creature. The batch carries independent weights, eight
// sensor signals and the previous recurrent state. No shared hidden layer.
const GROUP = 64
const common = `
@group(0) @binding(0) var<storage, read> src: array<i32>;
@group(0) @binding(1) var<storage, read_write> dst: array<i32>;

fn activation(sum: i32) -> i32 {
  return clamp(sum / ${WEIGHT}, -${UNIT}, ${UNIT});
}

alias Signals = array<i32, ${INPUTS + HIDDEN}>;
alias Response = array<i32, ${MOTOR_OUT}>;

fn think(row: u32, signals: Signals) -> Response {
  var response: Response;
  for (var h = 0u; h < ${HIDDEN}u; h++) {
    let w = row + h * ${FAN_IN}u;
    var sum = src[w + ${FAN_IN - 1}u] * ${UNIT};
    for (var k = 0u; k < ${INPUTS + HIDDEN}u; k++) {
      sum += src[w + k] * signals[k];
    }
    response[h] = activation(sum);
  }
  for (var a = 0u; a < ${OUTPUTS}u; a++) {
    let w = row + ${READOUT}u + a * ${HIDDEN + 1}u;
    var sum = src[w + ${HIDDEN}u] * ${UNIT};
    for (var k = 0u; k < ${HIDDEN}u; k++) {
      sum += src[w + k] * response[k];
    }
    response[${HIDDEN}u + a] = activation(sum);
  }
  return response;
}`

const shader = common + `
@compute @workgroup_size(${GROUP})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= u32(src[0])) { return; }
  let row = 1u + i * ${IN_STRIDE}u;
  var signals: Signals;
  for (var j = 0u; j < ${INPUTS + HIDDEN}u; j++) {
    signals[j] = src[row + ${WEIGHTS}u + j];
  }
  var response = think(row, signals);
  let social = row + ${SOCIAL_START}u;
  var decision: array<i32, ${SOCIAL_OUTPUTS.length}>;
  for (var k = 0u; k < ${SOCIAL_OUTPUTS.length}u; k++) {
    let base = social + k * ${SOCIAL_FAN}u;
    var sum = src[base + ${SOCIAL_FAN - 1}u] * ${UNIT};
    for (var j = 0u; j < ${SOCIAL_FAN - 1}u; j++) {
      sum += src[base + j] * src[social + ${SOCIAL_COUNT}u + j];
    }
    decision[k] = clamp(sum / ${SOCIAL_SCALE}, select(0, -${UNIT}, k < 2u), ${UNIT});
    dst[i * ${OUT_STRIDE}u + ${SOCIAL_OUT}u + k] = decision[k];
  }
  let focus = decision[2];
  response[${HIDDEN}] = (response[${HIDDEN}] * (${UNIT} - focus) + decision[0] * focus) / ${UNIT};
  response[${HIDDEN + 1}] = clamp(response[${HIDDEN + 1}] + decision[1] * focus / ${UNIT}, -${UNIT}, ${UNIT});
  for (var j = 0u; j < ${MOTOR_OUT}u; j++) {
    dst[i * ${OUT_STRIDE}u + j] = response[j];
  }
  for (var j = 0u; j < ${MAX_JOINTS}u; j++) {
    let base = row + ${MOTOR_START}u + j * ${MOTOR_STRIDE}u;
    for (var side = 0u; side < 2u; side++) {
      let nerve = base + side * ${MOTOR_FAN}u;
      var sum = src[nerve] * response[${HIDDEN}] + src[nerve + 1u] * response[${HIDDEN + 1}];
      for (var k = 0u; k < 4u; k++) {
        sum += src[nerve + 2u + k] * src[base + ${MOTOR_COUNT}u + k];
      }
      let value = (sum + src[nerve + ${MOTOR_FAN - 1}u] * ${UNIT}) / ${MOTOR_SCALE};
      dst[i * ${OUT_STRIDE}u + ${MOTOR_OUT}u + j * 2u + side] = clamp(value, 0, ${UNIT});
    }
  }
}`

// One invocation per hypothetical sensory condition. All ten recurrent
// decisions stay on device. Only the two final motor values are read back.
const assayShader = common + `
@compute @workgroup_size(${GROUP})
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  let i = gid.x;
  if (i >= ${TRIALS}u) { return; }
  let col = i % ${COLS}u;
  let row = i / ${COLS}u;
  var signals: Signals;
  signals[0] = src[${WEIGHTS}u + col];
  signals[1] = src[${WEIGHTS + COLS}u + col];
  signals[2] = ${UNIT / 2};
  signals[5] = src[${WEIGHTS + COLS * 2}u + row];
  signals[6] = ${UNIT * .75};
  var response: Response;
  for (var n = 0; n < ${ROUNDS}; n++) {
    response = think(0u, signals);
    for (var h = 0u; h < ${HIDDEN}u; h++) {
      signals[${INPUTS}u + h] = response[h];
    }
  }
  dst[2u * i] = response[${HIDDEN}];
  dst[2u * i + 1u] = response[${HIDDEN + 1}];
}`

async function runAssay(device: GPUDevice, pipeline: GPUComputePipeline, weights: number[]) {
  const packed = new Int32Array(WEIGHTS + stimuli.length)
  packed.set(weights)
  packed.set(stimuli, WEIGHTS)
  const size = TRIALS * 2 * 4
  const input = device.createBuffer({ size: packed.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST })
  const output = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC })
  const staging = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
  try {
    const group = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: input } }, { binding: 1, resource: { buffer: output } }],
    })
    device.queue.writeBuffer(input, 0, packed)
    const encoder = device.createCommandEncoder()
    const pass = encoder.beginComputePass()
    pass.setPipeline(pipeline)
    pass.setBindGroup(0, group)
    pass.dispatchWorkgroups(Math.ceil(TRIALS / GROUP))
    pass.end()
    encoder.copyBufferToBuffer(output, 0, staging, 0, size)
    device.queue.submit([encoder.finish()])
    await staging.mapAsync(GPUMapMode.READ)
    return new Int32Array(staging.getMappedRange()).slice()
  } finally {
    input.destroy()
    output.destroy()
    staging.destroy()
  }
}

export interface GPUInference extends InferenceEngine {
  readonly adapter: string
  readonly batches: number
  readonly checked: number
  readonly lastMs: number
  assay(weights: number[]): Promise<Int32Array>
  destroy(): void
}

export async function connectGPU(onLost: (reason: string) => void): Promise<GPUInference> {
  if (!navigator.gpu) throw new Error('浏览器未提供 WebGPU')
  const adapter = await navigator.gpu.requestAdapter()
  if (!adapter || adapter.info?.isFallbackAdapter) throw new Error('未找到硬件适配器')
  const name = [adapter.info?.vendor, adapter.info?.architecture].filter(Boolean).join(' ').toUpperCase()
  const device = await adapter.requestDevice()
  let lost = false
  let closing = false
  const fail = (message: string) => {
    if (lost || closing) return
    lost = true
    onLost(message)
  }
  void device.lost.then(info => fail(info.message || '显卡连接已中断'))
  device.addEventListener('uncapturederror', e => fail(e.error.message))
  function destroy() {
    closing = true
    device.destroy()
  }
  try {
    const module = device.createShaderModule({ code: shader, label: 'Genesis RNN Q10' })
    const pipeline = await device.createComputePipelineAsync({
      layout: 'auto', compute: { module, entryPoint: 'main' },
    })
    const payload = new Int32Array(1 + MAX_CREATURES * IN_STRIDE)
    const size = MAX_CREATURES * OUT_STRIDE * 4
    const input = device.createBuffer({
      size: payload.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
    })
    const output = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC })
    const staging = device.createBuffer({ size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST })
    const bindings = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [{ binding: 0, resource: { buffer: input } }, { binding: 1, resource: { buffer: output } }],
    })
    let busy = false, batches = 0, lastMs = 0, checked = 0
    async function predict(batch: Batch): Promise<Int32Array> {
      if (busy || lost || closing) throw new Error('GPU 当前不可用')
      const n = batch.count
      if (!n) return new Int32Array()
      if (n > MAX_CREATURES || batch.data.length < n * IN_STRIDE) throw new Error('GPU 输入长度错误')
      const start = performance.now()
      busy = true
      try {
        payload[0] = n
        payload.set(batch.data.subarray(0, n * IN_STRIDE), 1)
        device.queue.writeBuffer(input, 0, payload.buffer, 0, 4 * (1 + n * IN_STRIDE))
        const encoder = device.createCommandEncoder()
        const pass = encoder.beginComputePass()
        pass.setPipeline(pipeline)
        pass.setBindGroup(0, bindings)
        pass.dispatchWorkgroups(Math.ceil(n / GROUP))
        pass.end()
        const bytes = n * OUT_STRIDE * 4
        encoder.copyBufferToBuffer(output, 0, staging, 0, bytes)
        device.queue.submit([encoder.finish()])
        await staging.mapAsync(GPUMapMode.READ, 0, bytes)
        if (lost || closing) throw new Error('显卡已断开')
        const result = new Int32Array(staging.getMappedRange(0, bytes)).slice()
        lastMs = performance.now() - start
        batches++
        return result
      } finally {
        if (staging.mapState === 'mapped') staging.unmap()
        busy = false
      }
    }

    // Probe both an incomplete workgroup and the maximum supported batch.
    // Reject even one differing state value before touching the live tank.
    let state = 29
    for (const n of [1, 73, MAX_CREATURES]) {
      const data = new Int32Array(n * IN_STRIDE)
      for (let i = 0; i < data.length; i++) {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0
        const bound = i % IN_STRIDE < WEIGHTS ? MAX_WEIGHT : UNIT
        data[i] = Math.round((state / 0x80000000 - 1) * bound)
      }
      const batch = { data, count: n }
      const result = await predict(batch)
      const expected = inferCPU(batch)
      if (result.some((v, i) => v !== expected[i])) throw new Error('GPU 和 CPU 推理校验未通过')
      checked += n
    }
    batches = 0
    let study: Promise<GPUComputePipeline> | undefined
    return {
      adapter: name || 'WEBGPU', checked, predict, destroy,
      async assay(weights: number[]) {
        if (weights.length !== WEIGHTS || lost || closing) throw new Error('GPU 感知实验不可用')
        study ??= device.createComputePipelineAsync({
          layout: 'auto', compute: { module: device.createShaderModule({ code: assayShader }), entryPoint: 'main' },
        })
        return runAssay(device, await study, weights)
      },
      get batches() { return batches },
      get lastMs() { return lastMs },
    }
  } catch (e) {
    destroy()
    throw e
  }
}
