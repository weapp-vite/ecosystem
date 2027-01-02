import process from 'node:process'
import { defineAppJson } from 'weapp-vite/json'

const target = process.env.WEVU_DENSE_PHONE
const effects = process.env.WEVU_EFFECTS === '1'
const studio = process.env.WEVU_STUDIO === '1'
const world = process.env.WEVU_WORLD === '1'
const patrol = process.env.WEVU_WORLD === 'patrol'
const ui = process.env.WEVU_WORLD === 'ui'
const audio = process.env.WEVU_WORLD === 'audio'
const vfx = process.env.WEVU_WORLD === 'vfx'
const island = process.env.WEVU_WORLD === 'island'
const arena = process.env.WEVU_WORLD === 'arena'
const signal = process.env.WEVU_WORLD === 'signal'
const tale = process.env.WEVU_WORLD === 'tale'
const duel = process.env.WEVU_WORLD === 'duel'
const trail = process.env.WEVU_WORLD === 'trail'
const rover = process.env.WEVU_WORLD === 'rover'
const tether = process.env.WEVU_WORLD === 'tether'
const cosmos = process.env.WEVU_WORLD === 'cosmos'
const prism = process.env.WEVU_WORLD === 'prism'
const scope = process.env.WEVU_WORLD === 'scope'
const beacon = process.env.WEVU_WORLD === 'beacon'
const forge = process.env.WEVU_WORLD === 'forge'

export default defineAppJson(() => ({
  ...(!studio && (effects || world || patrol || ui || audio || vfx || island || arena || signal || tale || duel || forge || beacon || scope || prism || cosmos || tether || rover || trail) ? {} : { workers: 'workers' }),
  ...(studio
    ? {
        subPackages: [
          { root: 'trail', pages: ['index'] },
          { root: 'rover', pages: ['index'] },
          { root: 'tether', pages: ['index'] },
          { root: 'cosmos', pages: ['index'] },
          { root: 'prism', pages: ['index'] },
          { root: 'scope', pages: ['index'] },
          { root: 'beacon', pages: ['index'] },
          { root: 'forge', pages: ['index'] },
          { root: 'duel', pages: ['index'] },
          { root: 'tale', pages: ['index'] },
          { root: 'signal', pages: ['index'] },
          { root: 'arena', pages: ['index'] },
          { root: 'island', pages: ['index', 'play'] },
          { root: 'vfx', pages: ['index', 'play'] },
          { root: 'audio', pages: ['index'] },
          { root: 'ui', pages: ['index'] },
          { root: 'world', pages: ['index', 'play', 'patrol'] },
          { root: 'lab', pages: ['index'] },
          { root: 'field', pages: ['index', 'trial'] },
          { root: 'codecs', pages: ['index'], independent: true },
        ],
      }
    : {}),
  pages: studio ? ['studio', 'director', 'spatial', 'effects', 'dense', 'phone'] : trail ? ['trail/index'] : rover ? ['rover/index'] : tether ? ['tether/index'] : cosmos ? ['cosmos/index'] : prism ? ['prism/index'] : scope ? ['scope/index'] : beacon ? ['beacon/index'] : forge ? ['forge/index'] : duel ? ['duel/index'] : tale ? ['tale/index'] : signal ? ['signal/index'] : arena ? ['arena/index'] : island ? ['island/index', 'island/play'] : vfx ? ['vfx/index', 'vfx/play'] : audio ? ['audio/index'] : ui ? ['ui/index'] : patrol ? ['world/patrol', 'world/index', 'world/play'] : world ? ['world/index', 'world/play', 'world/patrol'] : effects ? ['effects'] : target === 'trial' ? ['field/trial'] : target === 'diagnostic' || target === 'profile' || target === 'solver' || target === 'impulse' || target === 'locality' || target === 'refit' || target === 'voxel' || target === 'execution' || target === 'tiers' ? [target] : target === '1' ? ['phone'] : ['physics', 'run', 'dense', 'gltf', 'robot', 'crowd', 'lod', 'ray', 'phone', 'effects'],
  window: {
    navigationBarTitleText: '完整刚体 · 真机压测',
    navigationBarBackgroundColor: '#f1eef7',
    backgroundColor: '#f1eef7',
  },
}))
