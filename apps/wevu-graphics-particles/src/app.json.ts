import { defineAppJson } from 'weapp-vite/json'

export default defineAppJson(({ configService }) => ({
  pages: ['pages/particles/index'],
  subPackages: configService.platform === 'weapp'
    ? [
        { root: 'engines/flight', pages: ['index', 'stack', 'joints', 'harbor'], independent: true },
        { root: 'engines/firefly', pages: ['index'], independent: true },
        { root: 'engines/bridge', pages: ['index'], independent: true },
        { root: 'engines/relay', pages: ['index'], independent: true },
        { root: 'engines/orchard', pages: ['index'], independent: true },
        { root: 'engines/physics', pages: ['index', 'batch', 'lab'], independent: true },
        { root: 'engines/spatial', pages: ['index'], independent: true },
      ]
    : [],
  window: {
    navigationBarTitleText: '粒子实验台',
    navigationStyle: 'custom',
    navigationBarBackgroundColor: '#F1EEF7',
    navigationBarTextStyle: 'black',
    backgroundColor: '#F1EEF7',
  },
  style: 'v2',
}))
