<script setup lang="ts">
import type { Renderer2D } from '@wevu/pixijs/2d'
import type { UIKeyboardHost, UIKeyboardSession, UIPointerPhase } from '@wevu/pixijs/ui'
import { createRenderer2D } from '@wevu/pixijs/2d'
import { onHide, onReady, onShow, onUnload, ref } from 'wevu'
import { canvasTouch } from '../../src/engines/canvasTouch'
import { useCanvasBounds } from '../canvasBounds'
import { createInventory } from './inventory'

definePageJson({ navigationBarTitleText: '星港行囊', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white', disableScroll: true })
const editing = ref(false)
const draft = ref('')
const limit = ref(0)
const fieldStyle = ref('')
const sessionId = ref(0)
const readout = ref('')
const stats = ref('')
const failure = ref('')
let session: UIKeyboardSession | undefined
let pointer: number | undefined
let ready = false
let visible = true
let token = 0
let renderer: Renderer2D | undefined
let bag: ReturnType<typeof createInventory> | undefined
let width = 360
let height = 564

interface NativeInput {
  currentTarget: { dataset: { session: number | string } }
  detail: { value: string }
}

const keyboard: UIKeyboardHost = {
  open(next) {
    const { view, surface } = bag!.search
    fieldStyle.value = `left:${view.x / width * 100}%;top:${view.y / height * 100}%;width:${surface.width / width * 100}%;height:${surface.height / height * 100}%`
    session = next
    draft.value = next.value
    limit.value = next.maxLength
    sessionId.value++
    editing.value = true
    return () => {
      if (session === next) {
        session = undefined
        editing.value = false
      }
    }
  },
}
function cancel() {
  pointer = undefined
  bag?.ui.cancel()
}
function release() {
  token++
  cancel()
  bag?.ui.blur()
  if (bag) {
    renderer?.stage.removeChild(bag.ui.root)
  }
  renderer = undefined
}
function fail(error: unknown) {
  release()
  failure.value = `画布不可用：${String(error)}`
}
function draw() {
  if (!renderer || !bag) {
    return
  }
  try {
    renderer.render()
    const { list, count, preview, message } = bag
    const info = `${preview < 0 ? message : `查看 ${preview + 1} 号装备`} · ${count} 件 / ${list.poolSize} 行复用`
    if (info !== readout.value) {
      readout.value = info
      stats.value = `${count} 件 / ${list.poolSize} 行复用`
    }
  }
  catch (error) {
    fail(error)
  }
}
let viewport: ReturnType<typeof useCanvasBounds>
function resize() {
  const rect = viewport.current
  if (!renderer || !rect || !bag) {
    return
  }
  bag.ui.blur()
  width = Math.max(260, Math.min(500, Math.round(rect.width)))
  height = Math.max(340, Math.round(width * rect.height / rect.width))
  bag.resize(width, height)
  renderer.resize(width, height, 2)
  draw()
}
viewport = useCanvasBounds('#inventory', cancel, resize)
function load() {
  if (!ready || !visible || renderer) {
    return
  }
  const id = ++token
  wx.createSelectorQuery().select('#inventory').fields({ node: true, size: true, rect: true }).exec(([box]) => {
    if (id !== token) {
      return
    }
    try {
      if (!box?.node || !box.width || !box.height) {
        throw new Error('缺少 2D 画布节点')
      }
      viewport.attach(box)
      bag ??= createInventory(width, height, keyboard)
      renderer = createRenderer2D(box.node)
      renderer.stage.addChild(bag.ui.root)
      failure.value = ''
      resize()
    }
    catch (error) {
      fail(error)
    }
  })
}
function handle(phase: UIPointerPhase, e: Parameters<typeof canvasTouch>[1]) {
  const rect = viewport.current
  if (!rect || !bag || !renderer) {
    return
  }
  const touch = phase === 'cancel' ? null : canvasTouch(phase, e, pointer)
  if (touch === undefined) {
    return
  }
  if (touch === null) {
    cancel()
    draw()
    return
  }
  const x = (touch.x ?? touch.clientX! - rect.left) * width / rect.width
  const y = (touch.y ?? touch.clientY! - rect.top) * height / rect.height
  const id = touch.identifier ?? -1
  pointer = phase === 'end' ? undefined : id
  bag.pointer(phase, x, y, id)
  draw()
}
function nativeInput(action: 'change' | 'confirm' | 'close', e: NativeInput) {
  const current = session
  if (!current || Number(e.currentTarget.dataset.session) !== sessionId.value) {
    return
  }
  const value = e.detail.value
  if (action === 'confirm') {
    current.confirm(value)
  }
  else {
    if (typeof value === 'string') {
      current.change(value)
      if (action === 'change' && bag && value !== bag.search.field.value) {
        draft.value = bag.search.field.value
      }
    }
    if (action === 'close') {
      current.close()
    }
  }
  draw()
  if (action === 'change' && bag && value !== bag.search.field.value) {
    return bag.search.field.value
  }
}
onReady(() => {
  ready = true
  load()
})
onShow(() => {
  visible = true
  load()
})
onHide(() => {
  visible = false
  release()
})
onUnload(() => {
  visible = false
  release()
  bag?.dispose()
  bag = undefined
})
</script>

<template>
  <view class="desk inventory">
    <view class="bar"><text class="kicker">STARPORT</text><text id="readout" class="clock">{{ stats }}</text></view>
    <view class="viewport">
      <canvas id="inventory" class="items" type="2d" :aria-label="readout" :disable-scroll="true" @touchstart="handle('start', $event)" @touchmove.stop="handle('move', $event)" @touchend="handle('end', $event)" @touchcancel="handle('cancel', $event)" />
      <input v-if="editing" id="search" class="keyboard" :style="fieldStyle" :data-session="sessionId" :value="draft" :focus="true" :maxlength="limit" :adjust-position="false" confirm-type="search" placeholder="搜索名称或编号" @input="nativeInput('change', $event)" @confirm="nativeInput('confirm', $event)" @blur="nativeInput('close', $event)">
    </view>
    <view v-if="failure" class="row"><text>{{ failure }}</text><button id="retry" @tap="load">重试</button></view>
  </view>
</template>

<style src="../showcase/studio.css"></style>

<style>
.inventory { padding-bottom: 0; }
.viewport { position: relative; height: 1600rpx; max-height: calc(100vh - 80px); margin-top: 8px; }
.items { display: block; width: 100%; height: 100%; }
.keyboard { position: absolute; z-index: 1; box-sizing: border-box; padding: 0 12px; font-size: 14px; color: #f5f8ff; background: #21324f; border: 1px solid #7ee6cf; border-radius: 8px; }
</style>
