import type { MeshBackend, SurfaceCanvas, SurfaceGeometry } from '../surface'
import { compileShader } from '../../3d/program'

function webgl(canvas: SurfaceCanvas, name: 'webgl' | 'webgl2') {
  // 有些小程序实现对未知的上下文类型抛出 TypeError 而非返回 null。
  try {
    return canvas.getContext(name) as WebGLRenderingContext | null
  }
  catch (error) {
    if (name !== 'webgl2' || !(error instanceof TypeError)) {
      throw error
    }
    return null
  }
}

export function createGlSurface(canvas: SurfaceCanvas, geometry: SurfaceGeometry, backend: MeshBackend | 'auto', clip: Float32Array, normal: Float32Array, tint: Float32Array) {
  const gl2 = backend === 'webgl' || backend === 'webgpu' ? null : webgl(canvas, 'webgl2') as WebGL2RenderingContext | null
  const gl = gl2 ?? (backend === 'webgl' || backend === 'auto' ? webgl(canvas, 'webgl') : null)
  if (!gl) {
    throw new Error(`Graphics backend unavailable: ${backend}`)
  }
  const { indices, positions, normals } = geometry
  const uint = indices instanceof Uint32Array
  if (uint && !gl2 && !gl.getExtension('OES_element_index_uint')) {
    throw new Error('32-bit indices require OES_element_index_uint')
  }
  const program = gl.createProgram()
  if (!program) {
    throw new Error('Could not allocate mesh program')
  }
  const vao = gl2?.createVertexArray()
  const buffers: WebGLBuffer[] = []
  const dispose = () => {
    gl.useProgram(null)
    if (vao) {
      gl2!.deleteVertexArray(vao)
    }
    for (const buffer of buffers) {
      gl.deleteBuffer(buffer)
    }
    gl.deleteProgram(program)
  }
  const prefix = gl2 ? '#version 300 es\n' : ''
  const attr = gl2 ? 'in' : 'attribute'
  const attach = (type: number, source: string) => {
    const shader = compileShader(gl, type, prefix + source)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  const upload = (target: number, data: Float32Array | Uint16Array | Uint32Array) => {
    const buffer = gl.createBuffer()
    if (!buffer) {
      throw new Error('Could not allocate mesh buffer')
    }
    buffers.push(buffer)
    gl.bindBuffer(target, buffer)
    gl.bufferData(target, data as BufferSource, gl.STATIC_DRAW)
  }
  try {
    if (gl2 && !vao) {
      throw new Error('Could not allocate vertex array')
    }
    attach(gl.VERTEX_SHADER, `
${attr} vec3 aPosition;
${attr} vec3 aNormal;
uniform mat4 uClip;
uniform mat4 uNormal;
${gl2 ? 'out' : 'varying'} vec3 vNormal;
void main(){
  gl_Position = uClip * vec4(aPosition, 1.0);
  vNormal = (uNormal * vec4(aNormal, 0.0)).xyz;
}`)
    attach(gl.FRAGMENT_SHADER, `
precision highp float;
${gl2 ? 'in' : 'varying'} vec3 vNormal;
${gl2 ? 'out vec4 outColor;' : ''}
uniform vec4 uTint;
void main(){
  vec3 n = normalize(vNormal);
  float d = max(0.0, dot(n, normalize(vec3(-0.6, 0.8, 0.7))));
  float rim = 1.0 - abs(n.z);
  ${gl2 ? 'outColor' : 'gl_FragColor'} = vec4(uTint.rgb * (0.21 + 0.79 * d) + vec3(0.16,0.27,0.39) * rim * rim, 1.0);
}`)
    gl.bindAttribLocation(program, 0, 'aPosition')
    gl.bindAttribLocation(program, 1, 'aNormal')
    gl.linkProgram(program)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      throw new Error(gl.getProgramInfoLog(program) ?? 'Cannot link mesh program')
    }
    gl2?.bindVertexArray(vao!)
    for (let i = 0; i < 2; i++) {
      upload(gl.ARRAY_BUFFER, i ? normals : positions)
      gl.enableVertexAttribArray(i)
      gl.vertexAttribPointer(i, 3, gl.FLOAT, false, 0, 0)
    }
    upload(gl.ELEMENT_ARRAY_BUFFER, indices)
    const matrix = gl.getUniformLocation(program, 'uClip')
    const world = gl.getUniformLocation(program, 'uNormal')
    const color = gl.getUniformLocation(program, 'uTint')
    gl.enable(gl.DEPTH_TEST)
    gl.clearColor(16 / 255, 25 / 255, 47 / 255, 1)
    gl.useProgram(program)
    const count = indices.length
    return {
      backend: gl2 ? 'webgl2' as const : 'webgl' as const,
      draw() {
        gl.viewport(0, 0, canvas.width, canvas.height)
        gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
        gl.uniformMatrix4fv(matrix, false, clip)
        gl.uniformMatrix4fv(world, false, normal)
        gl.uniform4fv(color, tint)
        gl.drawElements(gl.TRIANGLES, count, uint ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0)
      },
      dispose,
    }
  }
  catch (error) {
    dispose()
    throw error
  }
}
