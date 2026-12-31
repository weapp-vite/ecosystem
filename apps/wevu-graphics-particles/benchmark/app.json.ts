import process from 'node:process'
import { defineAppJson } from 'weapp-vite/json'

const target = process.env.WEVU_DENSE_PHONE
const effects = process.env.WEVU_EFFECTS === '1'
const studio = process.env.WEVU_STUDIO === '1'

export default defineAppJson(() => ({
  ...(!studio && effects ? {} : { workers: 'workers' }),
  ...(studio
    ? {
        subPackages: [
          { root: 'lab', pages: ['index'] },
          { root: 'field', pages: ['index'] },
          { root: 'codecs', pages: ['index'], independent: true },
        ],
      }
    : {}),
  pages: studio ? ['studio', 'director', 'spatial', 'effects', 'dense', 'phone'] : effects ? ['effects'] : target === 'diagnostic' ? ['diagnostic'] : target === '1' ? ['phone'] : ['physics', 'run', 'dense', 'gltf', 'robot', 'crowd', 'lod', 'ray', 'phone', 'effects'],
  window: {
    navigationBarTitleText: '完整刚体 · 真机压测',
    navigationBarBackgroundColor: '#f1eef7',
    backgroundColor: '#f1eef7',
  },
}))
