<script setup lang="ts">
import { createGlossMaterial3D, createLitMaterial3D, createRenderer3D } from '@wevu/pixijs/3d'
import initAnimation from '@wevu/pixijs/animation.wasm?init'
import { boneTexture, loadGltfCrowd, wasmAnimation } from '@wevu/pixijs/gltf'
import { onHide, onLoad, onReady, onUnload, ref } from 'wevu'
import { rayModel } from './rayModel'
import { frameDrivers } from './scheduling'

definePageJson({ navigationBarTitleText: 'P8-13 · 星鳐群' })
const title = ref('准备模型')
const result = ref('')
const done = ref(false)
const frames = ref(60)
const joints = ref(64)
const amount = ref(16)
const accelerated = ref(true)
// 只有标题和采样结果进入视图，模型、GL 句柄与逐帧计数留在页面私有闭包。
function setupRay() {
  let canvas: WechatMiniprogram.Canvas | undefined
  let generation = 0
  let unloaded = false
  let building = false
  let renderer: ReturnType<typeof createRenderer3D> | undefined
  let cancel: (() => void) | undefined
  let active: {
    bones: number
    model: ReturnType<typeof rayModel>
    crowd: Awaited<ReturnType<typeof loadGltfCrowd>>
  } | undefined
  let animation: ReturnType<typeof wasmAnimation> | undefined
  let loads = 0
  let uploaded = 0
  let uploadTime = 0

  onLoad((query) => {
    frames.value = query?.frames === '360' ? 360 : 60
    const bones = Number(query?.joints)
    const count = Number(query?.count)
    joints.value = [32, 64, 128].includes(bones) ? bones : 64
    amount.value = [1, 16, 64, 128].includes(count) ? count : 16
    accelerated.value = query?.backend !== 'ts'
  })
  function stop() {
    generation++
    building = false
    cancel?.()
    cancel = undefined
    active?.crowd.dispose()
    active = undefined
    renderer?.dispose()
    renderer = undefined
    animation = undefined
    loads = 0
  }
  function fail(reason: unknown) {
    stop()
    done.value = true
    title.value = `压测中止：${String(reason)}`
  }
  async function prepareAnimation(load: typeof initAnimation) {
    try {
      return await load({})
    }
    catch (error) {
      return { error }
    }
  }
  async function run(bones: number, count: number, wasm = accelerated.value, cold = false) {
    if (!canvas || unloaded || building || cancel) {
      return
    }
    const started = Date.now()
    if (cold) {
      stop()
    }
    building = true
    const token = ++generation
    joints.value = bones
    amount.value = count
    accelerated.value = wasm
    done.value = false
    title.value = '准备星鳐群'
    result.value = ''
    try {
      const reuse = active?.bones === bones && active.crowd.animationBackend === (wasm ? 'wasm' : 'ts')
      const before = reuse ? active!.crowd.actors.length : 0
      const source = active?.bones === bones ? active.model : undefined
      const mode = reuse ? (active!.crowd.size === count ? '同档复用' : '前缀切档') : renderer ? '热切档' : '冷建场'
      if (!reuse && active) {
        // 只保留程序引用，避免新旧角色组及其 WASM 线性内存同时驻留。
        renderer!.retainMaterialPrograms()
        active.crowd.dispose()
        active = undefined
      }
      // 加载与建模并发，失败仍由 wasmAnimation 选择 TS 后端。
      if (wasm && !animation) {
        loads++
        const loading = prepareAnimation(initAnimation)
        animation = wasmAnimation(async () => {
          const result = await loading
          if ('error' in result) {
            throw result.error
          }
          return result
        }, true)
      }
      if (!renderer) {
        renderer = createRenderer3D(canvas)
        renderer.resize(480, 480)
      }
      const target = renderer
      const gl = canvas.getContext('webgl')!
      if (gl.isContextLost?.()) {
        throw new Error('WebGL 上下文丢失，请恢复后重测')
      }
      const contextReady = Date.now()
      const model = source ?? rayModel(bones)
      const modelReady = Date.now()
      let crowd: Awaited<ReturnType<typeof loadGltfCrowd>>
      if (active) {
        crowd = active.crowd
        crowd.setCount(count)
      }
      else {
        const light = { ambient: [0.49, 0.47, 0.62], directional: { direction: [0.3, -0.6, -1], color: [0.65, 0.75, 0.8] } } as const
        const materials = [createGlossMaterial3D(light), createLitMaterial3D(light), createGlossMaterial3D(light, { power: 8, strength: 0.4 })]
        const next = await loadGltfCrowd(target, model.source, 128, {
          initialCount: count,
          resolveBuffer: model.resolveBuffer,
          animation: wasm ? animation : undefined,
          material: (_, id) => materials[id!],
          boneTexture(context, width, size, stream, owner) {
            const texture = boneTexture(context, width, size, stream, owner)
            if (!texture) {
              return
            }
            return {
              ...texture,
              upload(location, data, block) {
                const t = Date.now()
                const bytes = texture.upload(location, data, block)
                uploadTime += Date.now() - t
                uploaded += bytes
                return bytes
              },
            }
          },
        })
        if (token !== generation) {
          next.dispose()
          return
        }
        if (wasm && next.animationBackend !== 'wasm') {
          animation = undefined
        }
        active = { bones, model, crowd: next }
        crowd = next
      }
      const calls = crowd.animationStats?.calls ?? 0
      const cols = Math.ceil(Math.sqrt(count))
      const rows = Math.ceil(count / cols)
      for (let i = 0; i < count; i++) {
        const actor = crowd.actors[i]!
        const row = Math.floor(i / cols)
        const width = Math.min(cols, count - row * cols)
        actor.position[0] = (i % cols - (width - 1) / 2) * 5.55 / cols
        actor.position[1] = ((rows - 1) / 2 - row + 0.04) * 5.55 / cols
        actor.scale.fill(1.02 / cols)
        actor.play(i % 3, { speed: 0.8 + i % 9 * 0.05 })
        actor.seek((i * 0.618 % 1) * actor.clips[i % 3]!.duration)
      }
      const build = Date.now() - started
      const driver = frameDrivers(canvas, Date.now)[0]!
      title.value = `${count} 只 · ${bones} 关节 · ${crowd.animationBackend}/${crowd.paletteBackend}`
      const times = new Uint32Array(frames.value)
      let slow = 0
      let frame = -16
      let previous = 0
      let start = 0
      let animationTime = 0
      let submission = 0
      let mixed = 0
      let draws = 0
      let first = 0
      function tick() {
        if (token !== generation) {
          return
        }
        try {
          const now = Date.now()
          if (frame === 0) {
            start = now
            uploaded = uploadTime = 0
          }
          if (frame > 0) {
            const duration = now - previous
            if (duration <= 0) {
              throw new Error('采样时钟未前进')
            }
            times[frame - 1] = duration
            if (duration > 1000 / 30) {
              slow++
            }
          }
          if (frame === times.length) {
            cancel?.()
            cancel = undefined
            const error = gl.getError()
            if (error || gl.isContextLost?.() || !mixed || now <= start || !draws) {
              throw new Error(`无效动画样本或 WebGL 错误 ${error}`)
            }
            times.sort()
            const mean = (value: number) => (value / frame).toFixed(2)
            result.value = `${(1000 * frame / (now - start)).toFixed(1)} FPS · P95/P99 ${times[Math.ceil(frame * 0.95) - 1]}/${times[Math.ceil(frame * 0.99) - 1]} ms
峰值 ${times[frame - 1]} ms · 慢帧 ${slow}/${frame}
${mode} ${build} ms · 首次提交 ${first} ms
渲染器 ${contextReady - started} · 模型 ${modelReady - contextReady} · 建群 ${build - (modelReady - started)} ms
每只 ${model.triangles} 三角形 · ${crowd.meshes.length} 材质 · 混合 ${mean(mixed)} 只/帧
绘制 ${mean(draws)} 次 · 骨骼纹理 ${mean(uploaded / 1024)} KiB/帧
动画 ${mean(animationTime)} · 上传 ${mean(uploadTime)} · 其余提交 ${mean(submission - uploadTime)} ms/帧
${crowd.animationStats ? `WASM ${crowd.animationStats.calls - calls} 次` : crowd.animationFallback ?? 'TS'} · 容量 ${crowd.batchSize}
新增 ${crowd.actors.length - before} 只 · 累计加载 ${loads} 次`
            done.value = true
            return
          }
          previous = now
          for (let i = 0; i < count; i++) {
            const actor = crowd.actors[i]!
            if ((frame + 16 + i * 7) % 36 === 0) {
              actor.play((actor.current + 1) % 3, { fade: 0.35, speed: 0.8 + i % 9 * 0.05 })
            }
            actor.advance(1 / 60)
            if (frame >= 0 && actor.mixing) {
              mixed++
            }
          }
          if (crowd.pack() !== count || (crowd.animationStats && crowd.animationStats.evaluated !== count)) {
            throw new Error('未全员求值')
          }
          const ready = Date.now()
          target.render(crowd.meshes)
          if (frame >= 0) {
            submission += Date.now() - ready
            animationTime += ready - now
            draws += crowd.drawCalls
            if (crowd.drawCalls !== crowd.meshes.length * Math.ceil(count / crowd.batchSize)) {
              throw new Error('批次数不符')
            }
          }
          frame++
        }
        catch (reason) {
          fail(reason)
        }
      }
      // 第一帧是真实的预热帧，保持 16 帧预热及固定动画相位不变。
      tick()
      first = Date.now() - started
      if (token === generation) {
        building = false
        cancel = driver.start(tick)
      }
    }
    catch (reason) {
      if (generation === token) {
        fail(reason)
      }
    }
  }
  onReady(() => {
    const token = generation
    wx.createSelectorQuery().select('#ray').fields({ node: true, size: true }).exec(([item]) => {
      if (unloaded) {
        return
      }
      if (!item?.node) {
        fail('没有可用的 WebGL 画布')
        return
      }
      canvas = item.node
      if (token === generation) {
        run(joints.value, amount.value)
      }
    })
  })
  onHide(() => {
    if (!done.value) {
      fail('切到后台，请重测')
    }
    else {
      stop()
    }
  })
  onUnload(() => {
    unloaded = true
    stop()
  })
  return run
}
const run = setupRay()
</script>

<template>
  <view class="study">
    <view class="heading">{{ title }}</view>
    <canvas id="ray" class="surface" type="webgl" />
    <view class="tools">
      <button v-for="n in [32, 64, 128]" :key="n" :disabled="!done" :class="{ active: joints === n }" @tap="run(n, amount)">{{ n }} 关节</button>
    </view>
    <view class="tools">
      <button v-for="n in [1, 16, 64, 128]" :key="n" :disabled="!done" :class="{ active: amount === n }" @tap="run(joints, n)">{{ n }} 只</button>
      <button id="engine" :disabled="!done" @tap="run(joints, amount, !accelerated)">{{ accelerated ? 'TS' : 'WASM' }}</button>
    </view>
    <view class="tools">
      <button id="repeat" :disabled="!done" @tap="run(joints, amount)">同档重测</button>
      <button id="cold" :disabled="!done" @tap="run(joints, amount, accelerated, true)">冷重置</button>
    </view>
    <view class="caption results">{{ result }}</view>
    <view class="caption">480×480 · 全频 · 预热 16 帧，采样 {{ frames }} 帧 · 上传和提交不含 GPU 等待。</view>
  </view>
</template>

<style src="../src/engines/study.css"></style>

<style>
.results { white-space: pre-wrap; }
</style>
