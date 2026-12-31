<script setup lang="ts">
import type { Showcase } from './showcase/contract'
import { hangar, swarm } from './showcase/advanced'
import { assets } from './showcase/assets'
import { character } from './showcase/character'
import { cinema } from './showcase/cinema'
import { constraints } from './showcase/constraints'
import { dynamics } from './showcase/dynamics'
import { gliderScene } from './showcase/glider'
import { illustration } from './showcase/illustration'
import { light } from './showcase/light'
import { monitor } from './showcase/monitor'
import { motion } from './showcase/motion'
import { particles } from './showcase/particles'
import { runtime } from './showcase/runtime'
import { sky } from './showcase/sky'
import { surface } from './showcase/surface'
import { surfaces } from './showcase/surfaces'
import { tiles } from './showcase/tiles'
import { useStudio } from './showcase/useStudio'
import { vector } from './showcase/vector'

definePageJson({ navigationBarTitleText: '图形工作台', navigationBarBackgroundColor: '#10192f', navigationBarTextStyle: 'white' })
const labels = ['光照', '资源', '动画', '碰撞', '地图', '性能']
const visuals = ['镜头', '天空', '矢量', '插画', '后端', '翼鳐']
const simulations = ['混合', '越野', '柔体', '关节', '蒙皮', '裁切']

const modules: (Showcase | string)[] = [light, assets, motion, dynamics, tiles, runtime, 'codecs/index', cinema, sky, vector, illustration, surface, character, surfaces, particles, constraints, 'codecs/index', gliderScene(true), gliderScene(false), monitor, swarm, hangar]
const slugs = ['light', 'assets', 'motion', 'dynamics', 'tiles', 'runtime', 'formats', 'cinema', 'sky', 'vector', 'illustration', 'surface', 'character', 'surfaces', 'particles', 'constraints', 'ribbons', 'rig', 'rig2d', 'monitor', 'swarm', 'hangar']
const { heading, unit, action, kind, options, message, playing, clock, dragAction, open, launch, play, step, setAction, pick } = useStudio(modules, slugs)
</script>

<template>
  <view class="desk">
    <view class="bar">
      <text class="kicker">WEVU / {{ unit === 6 ? 11 : 10 + unit }}</text>
      <text class="clock">{{ kind === '2d' ? 'Canvas 2D' : 'WebGL' }} · {{ clock }}</text>
    </view>
    <view class="title">{{ heading }}</view>
    <canvas v-if="kind === '2d'" id="flat" type="2d" class="board" :disable-scroll="dragAction === action" @touchstart="pick" @touchmove="pick" />
    <canvas v-else-if="kind === 'webgl'" id="space" type="webgl" class="board" :disable-scroll="dragAction === action" @touchstart="pick" @touchmove="pick" />
    <view class="row">
      <button v-for="(name, idx) in options" :id="`mode${idx}`" :key="name" :class="{ chosen: action === idx }" @tap="setAction(idx)">{{ name }}</button>
    </view>
    <view class="summary">{{ message }}</view>
    <view class="row">
      <button id="play" class="accent" @tap="play">{{ playing ? '暂停' : '播放' }}</button>
      <button id="step" @tap="step(false)">单步</button>
      <button id="reset" @tap="step(true)">回到起点</button>
    </view>
    <view class="readout">示例库</view>
    <view class="row library">
      <button v-for="(name, idx) in labels" :id="`module${idx}`" :key="name" :class="{ chosen: unit === idx }" @tap="open(idx)">{{ name }}</button>
    </view>
    <view class="row library">
      <button id="formats" :class="{ chosen: unit === 6 }" @tap="open(6)">压缩格式</button>
      <button id="edit" @tap="open('director')">2D 编辑器</button>
      <button id="spatial" @tap="open('spatial')">3D 编辑器</button>
      <button id="monitor" :class="{ chosen: unit === 19 }" @tap="open(19)">资源监控</button>
      <button id="effects" @tap="launch('effects?from=studio')">滤镜</button>
    </view>
    <view class="row library">
      <button v-for="(name, idx) in visuals" :id="`visual${idx}`" :key="name" :class="{ chosen: unit === (idx === 5 ? 17 : 7 + idx) }" @tap="open(idx === 5 ? 17 : 7 + idx)">{{ name }}</button>
    </view>
    <view class="row library">
      <button v-for="(name, idx) in simulations" :id="`sim${idx}`" :key="name" :class="{ chosen: unit === (idx === 5 ? 18 : 12 + idx) }" @tap="open(idx === 5 ? 18 : 12 + idx)">{{ name }}</button>
    </view>
    <view class="row library">
      <button id="swarm" :class="{ chosen: unit === 20 }" @tap="open(20)">星群合批</button>
      <button id="hangar" :class="{ chosen: unit === 21 }" @tap="open(21)">机库光影</button>
      <button id="field" @tap="launch('field/index')">进阶实验</button>
      <button id="lab" @tap="launch('lab/index')">联动实验室</button>
    </view>
    <view class="row">
      <button id="bodies" @tap="launch('dense?from=studio&mode=touch&count=10000')">万体交互</button>
      <button id="profile" @tap="launch('dense?from=studio&mode=analyze&count=10000')">分析录制</button>
      <button id="compare" @tap="launch('phone?from=studio&mode=compare')">对照短测</button>
      <button id="endurance" @tap="launch('phone?from=studio')">5 分耐久</button>
    </view>
  </view>
</template>

<style src="./showcase/studio.css"></style>
