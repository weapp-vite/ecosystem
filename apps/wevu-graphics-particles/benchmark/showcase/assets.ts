import type { StudioImage } from '@wevu/pixijs/studio'
import type { Showcase } from './contract'
import { createStudioAssetLoader, decodeStudioTexture, encodeStudioTexture, packStudioAsset } from '@wevu/pixijs/studio'

const turns = 48
// 自底座向上旋出的瓶身、翻边与内壁，第二列为半径。
const profile = [
  [-1, 0.35],
  [-0.97, 0.42],
  [-0.92, 0.42],
  [-0.88, 0.37],
  [-0.81, 0.43],
  [-0.69, 0.58],
  [-0.52, 0.69],
  [-0.33, 0.75],
  [-0.12, 0.76],
  [0.08, 0.71],
  [0.23, 0.62],
  [0.37, 0.47],
  [0.48, 0.32],
  [0.57, 0.25],
  [0.7, 0.23],
  [0.82, 0.25],
  [0.9, 0.32],
  [0.93, 0.38],
  [0.99, 0.38],
  [1, 0.31],
  [0.93, 0.27],
  [0.8, 0.19],
  [0.52, 0.17],
  [0.51, 0],
] as const

function vessel() {
  const stride = turns + 1
  const vertices = stride * profile.length
  const positions = new Float32Array(vertices * 3)
  const normals = new Float32Array(vertices * 3)
  const uvs = new Float32Array(vertices * 2)
  const indices = new Uint16Array(turns * (profile.length - 1) * 6)
  let index = 0
  for (let row = 0; row < profile.length; row++) {
    const [y, radius] = profile[row]!
    const before = profile[Math.max(0, row - 1)]!
    const after = profile[Math.min(row + 1, profile.length - 1)]!
    const slope = Math.atan2(before[1] - after[1], after[0] - before[0])
    for (let col = 0; col <= turns; col++) {
      const theta = col * Math.PI * 2 / turns
      const x = Math.cos(theta)
      const z = Math.sin(theta)
      const i = row * stride + col
      positions[i * 3] = radius * x
      positions[i * 3 + 1] = y
      positions[i * 3 + 2] = radius * z
      normals[i * 3] = x * Math.cos(slope)
      normals[i * 3 + 1] = Math.sin(slope)
      normals[i * 3 + 2] = z * Math.cos(slope)
      uvs[i * 2] = col / turns
      uvs[i * 2 + 1] = row / (profile.length - 1)
      if (row && col) {
        indices[index++] = i - stride - 1
        indices[index++] = i - 1
        indices[index++] = i
        indices[index++] = i
        indices[index++] = i - stride
        indices[index++] = i - stride - 1
      }
    }
  }
  return { positions, normals, uvs, indices }
}

function glaze(): StudioImage {
  const width = 256
  const height = 128
  const rgba = new Uint8Array(width * height * 4)
  for (let y = 0; y < height; y++) {
    const v = (y + 0.5) / height
    for (let x = 0; x < width; x++) {
      const angle = (x + 0.5) * Math.PI * 2 / width
      const crest = 0.35 + 0.046 * Math.cos(8 * angle) + 0.02 * Math.sin(16 * angle)
      const wave = Math.abs(v - crest)
      const petals = Math.abs(Math.cos(8 * angle)) ** 3 * Math.max(0, 1 - Math.abs(v - 0.35) * 6)
      const gold = wave < 0.012 || Math.abs(wave - 0.077) < 0.007 || Math.abs(v - 0.14) < 0.012 || Math.abs(v - 0.56) < 0.018 || (v > 0.74 && v < 0.84)
      const foam = 0.5 + 0.5 * Math.cos(16 * angle + 22 * v)
      const tint = v > 0.84 ? 0.02 : 0.12 + 0.25 * foam + 0.52 * petals + (wave < 0.055 ? 0.22 : 0)
      const i = (y * width + x) * 4
      rgba[i] = gold ? 255 : 9 + tint * 81
      rgba[i + 1] = gold ? 156 + 65 * foam : 41 + tint * 198
      rgba[i + 2] = gold ? 55 + 65 * foam : 78 + tint * 155
      rgba[i + 3] = 255
    }
  }
  return { width, height, rgba }
}

const vertex = `
attribute vec3 position, normal;
attribute vec2 uv;
uniform float angle;
uniform mediump int mode;
varying mediump vec2 st;
varying mediump vec3 n;
void main(){
  float c=cos(angle), s=sin(angle);
  mat3 yaw=mat3(c,0.,s, 0.,1.,0., -s,0.,c);
  mat3 pitch=mat3(1.,0.,0., 0.,0.974,0.225, 0.,-0.225,0.974);
  vec3 p=pitch*yaw*position;
  n=pitch*yaw*normal;
  st=uv;
  gl_Position=mode<0 ? vec4(position,1.) : vec4(p*vec3(0.59,0.787,-0.5),1.);
}`

const fragment = `
precision mediump float;
uniform sampler2D packedMap, rawMap;
uniform mediump int mode;
uniform vec2 cells;
varying mediump vec2 st;
varying mediump vec3 n;
void main(){
  if(mode<0){
    vec2 p=(gl_FragCoord.xy-vec2(192.,144.))/144.;
    float ring=length((p+vec2(0.,0.82))*vec2(1.,6.));
    vec3 bg=vec3(0.063,0.098,0.184)+vec3(0.01,0.16,0.19)*max(0.,1.-dot(p,p));
    bg*=0.53+0.47*smoothstep(0.,0.59,ring);
    bg+=vec3(0.02,0.41,0.38)*(1.-smoothstep(0.0,0.019,abs(ring-0.69)));
    gl_FragColor=vec4(bg,1.);
    return;
  }
  vec3 N=normalize(n);
  vec3 base=texture2D(packedMap,st).rgb;
  vec3 L=normalize(vec3(-0.56,0.54,0.7));
  float spec=pow(max(dot(N,normalize(L+vec3(0.,0.,1.))),0.),46.);
  float rim=pow(1.-abs(N.z),3.);
  vec3 color=base*(0.42+0.8*max(dot(N,L),0.))+vec3(0.7,1.,1.)*(0.45*spec+0.27*rim);
  if(mode==1){
    vec2 f=fract(st*cells);
    vec2 edge=min(f,1.-f);
    float d=min(min(edge.x,edge.y),abs(f.x-f.y)*0.7);
    color=mix(vec3(0.48,1.,0.88),color*0.32,smoothstep(0.018,0.065,d));
  }
  if(mode==2){
    float err=length(base-texture2D(rawMap,st).rgb);
    color=mix(vec3(0.03,0.19,0.34),vec3(1.,0.61,0.15),min(err*12.,1.));
  }
  gl_FragColor=vec4(color,1.);
}`

/** 复用同一份解压后的索引和 UV，分别观察成品、三角拓扑和 BC1 色差。 */
export const assets: Showcase = {
  title: '海潮釉 · 资产压缩',
  kind: 'webgl',
  actions: ['压缩成品', '三角网格', '色差放大'],
  async create(canvas) {
    const gl = canvas.getContext('webgl') as unknown as WebGLRenderingContext
    if (!gl) {
      throw new Error('需要 WebGL 画布')
    }
    const mesh = vessel()
    const image = glaze()
    const rawBytes = mesh.positions.byteLength + mesh.normals.byteLength + mesh.uvs.byteLength + mesh.indices.byteLength + image.rgba.byteLength
    const bytes = packStudioAsset({ mesh, texture: encodeStudioTexture(image, 'bc1') })
    let reads = 0
    const loader = createStudioAssetLoader(() => {
      reads++
      return bytes
    })
    const program = gl.createProgram()
    if (!program) {
      throw new Error('无法建立釉面着色器')
    }
    const buffers: WebGLBuffer[] = []
    const maps: WebGLTexture[] = []
    function dispose() {
      loader.dispose()
      for (const buffer of buffers) {
        gl.deleteBuffer(buffer)
      }
      for (const map of maps) {
        gl.deleteTexture(map)
      }
      gl.useProgram(null)
      gl.deleteProgram(program)
    }
    try {
      const [geometry, material] = await Promise.all([loader.load('vase'), loader.load('vase')])
      const decoded = decodeStudioTexture(material.texture!)
      let error = 0
      for (let i = 0; i < decoded.rgba.length; i++) {
        if (i % 4 !== 3) {
          error += Math.abs(image.rgba[i]! - decoded.rgba[i]!)
        }
      }
      const mae = error / (image.width * image.height * 3)
      const model = geometry.mesh
      const status = [
        `${(rawBytes / 1024).toFixed(1)} → ${(bytes.length / 1024).toFixed(1)} KiB · 两次请求读 ${reads} 次`,
        `${model.positions.length / 3} 顶点 · ${model.indices.length / 3} 三角形`,
        `BC1 · RGB 平均绝对误差 ${mae.toFixed(2)} / 255`,
      ]
      for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
        const shader = gl.createShader(type)
        if (!shader) {
          throw new Error('无法建立着色器')
        }
        try {
          gl.shaderSource(shader, source)
          gl.compileShader(shader)
          if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            throw new Error(gl.getShaderInfoLog(shader) || '着色器编译失败')
          }
          gl.attachShader(program, shader)
        }
        finally {
          gl.deleteShader(shader)
        }
      }
      gl.linkProgram(program)
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(program) || '着色器链接失败')
      }
      gl.useProgram(program)
      const mode = gl.getUniformLocation(program, 'mode')
      const angle = gl.getUniformLocation(program, 'angle')
      gl.uniform2f(gl.getUniformLocation(program, 'cells'), turns, profile.length - 1)
      function upload(data: Float32Array | Uint16Array | Uint32Array, target: number) {
        const buffer = gl.createBuffer()
        if (!buffer) {
          throw new Error('无法创建网格缓冲区')
        }
        buffers.push(buffer)
        gl.bindBuffer(target, buffer)
        gl.bufferData(target, data, gl.STATIC_DRAW)
        return buffer
      }
      const background = upload(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), gl.ARRAY_BUFFER)
      const position = gl.getAttribLocation(program, 'position')
      gl.enableVertexAttribArray(position)
      const positions = upload(model.positions, gl.ARRAY_BUFFER)
      for (const [name, data, size] of [['normal', model.normals!, 3], ['uv', model.uvs!, 2]] as const) {
        const location = gl.getAttribLocation(program, name)
        upload(data, gl.ARRAY_BUFFER)
        gl.enableVertexAttribArray(location)
        gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0)
      }
      upload(model.indices, gl.ELEMENT_ARRAY_BUFFER)
      for (const [unit, name, pixels] of [[0, 'packedMap', decoded], [1, 'rawMap', image]] as const) {
        const texture = gl.createTexture()
        if (!texture) {
          throw new Error('无法创建釉面纹理')
        }
        maps.push(texture)
        gl.activeTexture(gl.TEXTURE0 + unit)
        gl.bindTexture(gl.TEXTURE_2D, texture)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, pixels.width, pixels.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels.rgba)
        gl.uniform1i(gl.getUniformLocation(program, name), unit)
      }
      gl.viewport(0, 0, 384, 288)
      return {
        render(time, action) {
          gl.disable(gl.DEPTH_TEST)
          gl.uniform1i(mode, -1)
          gl.bindBuffer(gl.ARRAY_BUFFER, background)
          gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 0, 0)
          gl.drawArrays(gl.TRIANGLES, 0, 3)
          gl.clear(gl.DEPTH_BUFFER_BIT)
          gl.enable(gl.DEPTH_TEST)
          gl.uniform1i(mode, action)
          gl.uniform1f(angle, time * 0.43)
          gl.bindBuffer(gl.ARRAY_BUFFER, positions)
          gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 0, 0)
          gl.drawElements(gl.TRIANGLES, model.indices.length, gl.UNSIGNED_SHORT, 0)
          return status[action]!
        },
        dispose,
      }
    }
    catch (error) {
      dispose()
      throw error
    }
  },
}
