import { bindingTarget, pixelBytes, TextureStorage } from './texture'

type Handle = object | number | null
interface ImageSource {
  width: number
  height: number
  naturalWidth?: number
  naturalHeight?: number
  videoWidth?: number
  videoHeight?: number
  displayWidth?: number
  displayHeight?: number
}

function bufferSize(source: BufferSource | number, offset = 0, length = 0) {
  if (typeof source === 'number') {
    return source
  }
  const stride = 'BYTES_PER_ELEMENT' in source ? source.BYTES_PER_ELEMENT as number : 1
  return length ? length * stride : source.byteLength - offset * stride
}

function unbind<K>(bindings: Map<K, Handle>, handle: Handle) {
  for (const [key, bound] of bindings) {
    if (bound === handle) {
      bindings.delete(key)
    }
  }
}

/** 跟踪 WebGL 绑定点，不为统计而回读驱动状态。 */
export function createLedger() {
  const buffers = new Map<Handle, number>()
  const renderbuffers = new Map<Handle, number>()
  const textures = new Map<Handle, TextureStorage>()
  const bufferBindings = new Map<number, Handle>()
  const elementBindings = new Map<Handle, Handle>()
  const textureBindings = new Map<number, Handle>()
  let vao: Handle = null
  let renderbuffer: Handle = null
  let unit = 0
  let bufferBytes = 0
  let renderbufferBytes = 0
  let textureBytes = 0
  let allocatedTextures = 0
  let peakBytes = 0

  function bytes() {
    return bufferBytes + renderbufferBytes + textureBytes
  }

  function bindBuffer(target: number, value: Handle) {
    if (target === 0x8893) { // ELEMENT_ARRAY_BUFFER 为 VAO 状态
      elementBindings.set(vao, value)
    }
    else {
      bufferBindings.set(target, value)
    }
  }

  function renderbufferStorage(_target: number, format: number, width: number, height: number, samples = 1) {
    const size = width * height * pixelBytes(format) * Math.max(1, samples)
    if (renderbuffer != null && Number.isSafeInteger(size) && size >= 0) {
      renderbufferBytes += size - (renderbuffers.get(renderbuffer) ?? 0)
      renderbuffers.set(renderbuffer, size)
      peakBytes = Math.max(peakBytes, bytes())
    }
  }

  function texture(target: number) {
    const id = textureBindings.get(unit + bindingTarget(target))
    if (id == null) {
      return
    }
    let storage = textures.get(id)
    if (!storage) {
      storage = new TextureStorage()
      textures.set(id, storage)
    }
    return storage
  }

  function update(storage: TextureStorage, previous: number) {
    textureBytes += storage.bytes - previous
    allocatedTextures += Number(storage.bytes > 0) - Number(previous > 0)
    peakBytes = Math.max(peakBytes, bytes())
  }

  function image(target: number, level: number, width: number, height: number, depth: number, pixel: number, size?: number) {
    const storage = texture(target)
    if (storage) {
      const previous = storage.bytes
      storage.image(target, level, width, height, depth, pixel, size)
      update(storage, previous)
    }
  }

  function compressed(target: number, level: number, width: number, height: number, depth: number, source: ArrayBufferView | number, offset = 0, length = 0) {
    const size = typeof source === 'number' ? source : length || source.byteLength - offset
    image(target, level, width, height, depth, 0, size)
  }

  function parameter(target: number, name: number, value: number) {
    if (name === 0x813C || name === 0x813D) {
      texture(target)?.parameter(name, value)
    }
  }

  function allocateTexture(target: number, levels: number, format: number, width: number, height: number, depth = 1) {
    const storage = texture(target)
    if (storage) {
      const previous = storage.bytes
      storage.storage(target, levels, format, width, height, depth)
      update(storage, previous)
    }
  }

  // 参数顺序与原生调用一致。局部更新（subData、subImage）不改变存储大小。
  const calls = {
    bindBuffer,
    bindBufferBase(target: number, _index: number, value: Handle) {
      bindBuffer(target, value)
    },
    bindBufferRange(target: number, _index: number, value: Handle) {
      bindBuffer(target, value)
    },
    bindVertexArray(value: Handle) {
      vao = value
    },
    deleteVertexArray(value: Handle) {
      if (value != null) {
        elementBindings.delete(value)
        if (vao === value) {
          vao = null
        }
      }
    },
    bufferData(target: number, source: BufferSource | number | null, _usage: number, offset?: number, length?: number) {
      const id = target === 0x8893 ? elementBindings.get(vao) : bufferBindings.get(target)
      if (id == null || source == null) {
        return
      }
      const size = bufferSize(source, offset, length)
      if (Number.isSafeInteger(size) && size >= 0) {
        bufferBytes += size - (buffers.get(id) ?? 0)
        buffers.set(id, size)
        peakBytes = Math.max(peakBytes, bytes())
      }
    },
    deleteBuffer(value: Handle) {
      bufferBytes -= buffers.get(value) ?? 0
      buffers.delete(value)
      unbind(bufferBindings, value)
      unbind(elementBindings, value)
    },
    bindRenderbuffer(_target: number, value: Handle) {
      renderbuffer = value
    },
    renderbufferStorage,
    renderbufferStorageMultisample(target: number, samples: number, format: number, width: number, height: number) {
      renderbufferStorage(target, format, width, height, samples)
    },
    deleteRenderbuffer(value: Handle) {
      renderbufferBytes -= renderbuffers.get(value) ?? 0
      renderbuffers.delete(value)
      if (value === renderbuffer) {
        renderbuffer = null
      }
    },
    activeTexture(value: number) {
      unit = (value - 0x84C0) * 0x10000
    },
    bindTexture(target: number, value: Handle) {
      textureBindings.set(unit + target, value)
    },
    texParameteri: parameter,
    texParameterf: parameter,
    texImage2D(target: number, level: number, format: number, width: number, height: number, source: ImageSource | number, _external: number, type: number) {
      if (typeof source === 'number') {
        image(target, level, width, height, 1, pixelBytes(format, type))
      }
      else {
        // 六参数重载的第 5 项为 type；图片标签的布局尺寸可以不同于解码尺寸。
        const decodedWidth = source.videoWidth ?? source.naturalWidth ?? source.displayWidth ?? source.width
        const decodedHeight = source.videoHeight ?? source.naturalHeight ?? source.displayHeight ?? source.height
        image(target, level, decodedWidth, decodedHeight, 1, pixelBytes(format, height))
      }
    },
    copyTexImage2D(target: number, level: number, format: number, _x: number, _y: number, width: number, height: number) {
      image(target, level, width, height, 1, pixelBytes(format))
    },
    texImage3D(target: number, level: number, format: number, width: number, height: number, depth: number, _border: number, _external: number, type: number) {
      image(target, level, width, height, depth, pixelBytes(format, type))
    },
    compressedTexImage2D(target: number, level: number, _format: number, width: number, height: number, _border: number, source: ArrayBufferView | number, offset?: number, length?: number) {
      compressed(target, level, width, height, 1, source, offset, length)
    },
    compressedTexImage3D(target: number, level: number, _format: number, width: number, height: number, depth: number, _border: number, source: ArrayBufferView | number, offset?: number, length?: number) {
      compressed(target, level, width, height, depth, source, offset, length)
    },
    texStorage2D: allocateTexture,
    texStorage3D: allocateTexture,
    generateMipmap(target: number) {
      const storage = texture(target)
      if (storage) {
        const previous = storage.bytes
        storage.generate(target)
        update(storage, previous)
      }
    },
    deleteTexture(value: Handle) {
      const previous = textures.get(value)?.bytes ?? 0
      textureBytes -= previous
      allocatedTextures -= Number(previous > 0)
      textures.delete(value)
      unbind(textureBindings, value)
    },
  }
  return {
    calls,
    bytes,
    stats() {
      return {
        bytes: bytes(),
        peakBytes,
        bufferBytes,
        textureBytes,
        renderbufferBytes,
        buffers: buffers.size,
        textures: allocatedTextures,
        renderbuffers: renderbuffers.size,
      }
    },
  }
}
