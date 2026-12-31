import type { SurfaceCanvas, SurfaceGeometry } from '../surface'

const shader = `
struct Scene { clip: mat4x4f, normal: mat4x4f, tint: vec4f }
@group(0) @binding(0) var<uniform> scene: Scene;
struct Vertex { @builtin(position) pos: vec4f, @location(0) normal: vec3f }
@vertex fn vertex(@location(0) position: vec3f, @location(1) normal: vec3f) -> Vertex {
  let p = scene.clip * vec4f(position, 1.0);
  return Vertex(vec4f(p.xy, (p.z + p.w) * 0.5, p.w), (scene.normal * vec4f(normal, 0.0)).xyz);
}
@fragment fn fragment(input: Vertex) -> @location(0) vec4f {
  let n = normalize(input.normal);
  let d = max(0.0, dot(n, normalize(vec3f(-0.6, 0.8, 0.7))));
  let rim = 1.0 - abs(n.z);
  return vec4f(scene.tint.rgb * (0.21 + 0.79 * d) + vec3f(0.16, 0.27, 0.39) * rim * rim, 1.0);
}`

function upload(device: GPUDevice, data: Float32Array | Uint16Array | Uint32Array, usage: number) {
  // 奇数个 16 位索引的缓冲也必须以四字节为单位映射。
  const buffer = device.createBuffer({ size: (data.byteLength + 3) & ~3, usage, mappedAtCreation: true })
  new Uint8Array(buffer.getMappedRange()).set(new Uint8Array(data.buffer, data.byteOffset, data.byteLength))
  buffer.unmap()
  return buffer
}

// HTMLCanvas 取所属窗口，浏览器 OffscreenCanvas 取执行绘制的线程。
interface GraphicsHost {
  navigator: { gpu?: GPU }
  GPUBufferUsage: { VERTEX: number, INDEX: number, UNIFORM: number, COPY_DST: number }
  GPUTextureUsage: { RENDER_ATTACHMENT: number }
}

export async function createGpuSurface(canvas: SurfaceCanvas, geometry: SurfaceGeometry, data: Float32Array, auto: boolean) {
  const view = (canvas.ownerDocument?.defaultView
    ?? (typeof OffscreenCanvas !== 'undefined' && canvas instanceof OffscreenCanvas ? globalThis : undefined)) as GraphicsHost | undefined
  if (!view?.navigator?.gpu) {
    return
  }
  const { GPUBufferUsage, GPUTextureUsage } = view
  const gpu = view.navigator.gpu
  let device: GPUDevice
  try {
    const adapter = await gpu.requestAdapter()
    if (!adapter) {
      return
    }
    device = await adapter.requestDevice()
  }
  catch (error) {
    // 在画布锁定前允许自动策略选择 WebGL。显式请求则保留设备错误。
    if (!auto) {
      throw error
    }
    return
  }
  let ctx: GPUCanvasContext | null = null
  let depth: GPUTexture | undefined
  const dispose = () => {
    ctx?.unconfigure()
    depth?.destroy()
    device.destroy()
  }
  try {
    ctx = canvas.getContext('webgpu') as GPUCanvasContext | null
    if (!ctx) {
      device.destroy()
      return
    }
    const format = gpu.getPreferredCanvasFormat()
    const module = device.createShaderModule({ code: shader })
    const pipeline = await device.createRenderPipelineAsync({
      layout: 'auto',
      vertex: {
        module,
        entryPoint: 'vertex',
        buffers: [0, 1].map(shaderLocation => ({ arrayStride: 12, attributes: [{ shaderLocation, offset: 0, format: 'float32x3' as const }] })),
      },
      fragment: { module, entryPoint: 'fragment', targets: [{ format }] },
      depthStencil: { format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less' },
    })
    ctx.configure({ device, format, alphaMode: 'opaque' })
    const positions = upload(device, geometry.positions, GPUBufferUsage.VERTEX)
    const normals = upload(device, geometry.normals, GPUBufferUsage.VERTEX)
    const indices = upload(device, geometry.indices, GPUBufferUsage.INDEX)
    const indexFormat = geometry.indices instanceof Uint32Array ? 'uint32' : 'uint16'
    const count = geometry.indices.length
    const buffer = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
    const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: { buffer } }] })
    let depthView: GPUTextureView
    const color = { r: 16 / 255, g: 25 / 255, b: 47 / 255, a: 1 }
    return {
      backend: 'webgpu' as const,
      draw() {
        const { width, height } = canvas
        if (!depth || depth.width !== width || depth.height !== height) {
          depth?.destroy()
          depth = device.createTexture({ size: [width, height], format: 'depth24plus', usage: GPUTextureUsage.RENDER_ATTACHMENT })
          depthView = depth.createView()
        }
        device.queue.writeBuffer(buffer, 0, data as Float32Array<ArrayBuffer>)
        const encoder = device.createCommandEncoder()
        const pass = encoder.beginRenderPass({
          colorAttachments: [{ view: ctx!.getCurrentTexture().createView(), loadOp: 'clear', clearValue: color, storeOp: 'store' }],
          depthStencilAttachment: { view: depthView, depthLoadOp: 'clear', depthClearValue: 1, depthStoreOp: 'discard' },
        })
        pass.setPipeline(pipeline)
        pass.setVertexBuffer(0, positions)
        pass.setVertexBuffer(1, normals)
        pass.setIndexBuffer(indices, indexFormat)
        pass.setBindGroup(0, group)
        pass.drawIndexed(count)
        pass.end()
        device.queue.submit([encoder.finish()])
      },
      dispose,
    }
  }
  catch (error) {
    dispose()
    throw error
  }
}
