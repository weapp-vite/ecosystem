import type { Material3D, Shader3D } from './material'
import { createMaterial3D } from './material'

export class SkinCapabilityError extends Error {}

export interface SkinAttributes {
  data: Float32Array
  stride: number
}

export function skinBuffer(gl: WebGLRenderingContext, data: Float32Array, slot: number, lost?: () => boolean) {
  const buffer = slot >= 0 && gl.createBuffer()
  if (!buffer) {
    throw new SkinCapabilityError('Skin attributes')
  }
  try {
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW)
    if (gl.getError() !== gl.NO_ERROR) {
      throw new SkinCapabilityError('Skin upload failed')
    }
    return buffer
  }
  catch (error) {
    if (!lost?.()) {
      gl.deleteBuffer(buffer)
    }
    throw error
  }
}

const plain = {}
const shaders = new WeakMap<Shader3D, Map<number, Shader3D>>()

function variant(source: Shader3D, count: number, eight: boolean, instanced: boolean, reader?: string) {
  let variants = shaders.get(source)
  if (!variants) {
    variants = new Map()
    shaders.set(source, variants)
  }
  const key = count * 4 + (instanced ? 2 : 0) + Number(eight)
  const cached = variants.get(key)
  if (cached) {
    return cached
  }
  const original = source.vertex && source.vertex.replace(/\btransformPosition\b/g, 'skinSurface').replace(/\baNormal\b/g, 'skinNormal')
  const shader = {
    ...source,
    vertex: `
attribute vec4 aJoints,aWeights${eight ? ',aWeights1' : ''};
${instanced ? 'attribute float aSkinBase;' : ''}
${reader || `uniform mat4 uSkin[${count}];
mat4 bone(float i){return uSkin[int(i+.5)];}`}
${source.normals ? 'vec3 skinNormal;' : ''}
${original || ''}
mat4 skinSet(vec4 i,vec4 w){
${instanced ? 'i+=aSkinBase;' : ''}
return bone(i.x)*w.x+bone(i.y)*w.y+bone(i.z)*w.z+bone(i.w)*w.w;
}
vec3 transformPosition(vec3 p){
mat4 m=${eight ? 'skinSet(mod(aJoints,256.),aWeights)+skinSet(floor(aJoints/256.),aWeights1)' : 'skinSet(aJoints,aWeights)'};
  ${source.normals
    ? `vec3 x=m[0].xyz,y=m[1].xyz,z=m[2].xyz;
  vec3 c=cross(y,z);
vec3 n=mat3(c,cross(z,x),cross(x,y))*aNormal;
skinNormal=n*inversesqrt(max(dot(n,n),1e-20))*(dot(x,c)<0.?-1.:1.);`
    : ''}
vec3 v=(m*vec4(p,1.)).xyz;
return ${original ? 'skinSurface(v)' : 'v'};
}`,
  }
  variants.set(key, shader)
  return shader
}

/** 权重和关节只在首次上传、上下文恢复时写入；每帧只更新关节矩阵。 */
export function gpuSkin(source: Material3D | undefined, palette: Float32Array, { data, stride }: SkinAttributes, instanced = false, reader?: string): Material3D {
  const eight = stride === 12
  const count = palette.length / 16
  const uniforms = Object.create(source ? source.uniforms : null)
  uniforms.uSkin = palette
  const base = createMaterial3D(variant(source ? source.shader : plain, count, eight, instanced, reader), uniforms)
  return {
    ...base,
    acquire(gl, owner, kind, lost) {
      if (gl.getParameter(gl.MAX_VERTEX_UNIFORM_VECTORS) < 4 * count + 16 || gl.getParameter(gl.MAX_VERTEX_ATTRIBS) < 4 + stride / 4 + Number(instanced)) {
        throw new SkinCapabilityError('Skin uniforms/attributes')
      }
      let shared
      let slots: number[]
      let buffer: WebGLBuffer
      try {
        shared = base.acquire(gl, owner, kind, lost)
        const handle = shared.program.handle
        slots = [gl.getAttribLocation(handle, 'aJoints'), gl.getAttribLocation(handle, 'aWeights')]
        if (eight) {
          slots.push(gl.getAttribLocation(handle, 'aWeights1'))
        }
        buffer = skinBuffer(gl, data, Math.min(...slots), lost)
      }
      catch (error) {
        if (shared) {
          shared.release()
        }
        if (lost && lost()) {
          throw error
        }
        throw new SkinCapabilityError(String(error))
      }
      return {
        ...shared,
        draw(vertices, instances?: number, ext?: ANGLE_instanced_arrays) {
          gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
          try {
            for (let i = 0; i < slots.length; i++) {
              gl.enableVertexAttribArray(slots[i]!)
              gl.vertexAttribPointer(slots[i]!, 4, gl.FLOAT, false, stride * 4, i * 16)
            }
            if (ext && instances) {
              ext.drawArraysInstancedANGLE(gl.TRIANGLES, 0, vertices, instances)
            }
            else {
              gl.drawArrays(gl.TRIANGLES, 0, vertices)
            }
          }
          finally {
            for (let i = 0; i < slots.length; i++) {
              gl.disableVertexAttribArray(slots[i]!)
            }
          }
        },
        release() {
          if (!lost?.()) {
            gl.deleteBuffer(buffer)
          }
          shared.release()
        },
      }
    },
  }
}
