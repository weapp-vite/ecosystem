import type { Showcase } from './contract'
import { compileSvg2D } from '@wevu/pixijs/studio/svg'

const island = `<svg viewBox="0 0 384 288">
  <defs>
    <linearGradient id="sky" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="260">
      <stop offset="0" stop-color="#162950"/><stop offset="0.53" stop-color="#716199"/><stop offset="1" stop-color="#ffa574"/>
    </linearGradient>
    <linearGradient id="sea" gradientUnits="userSpaceOnUse" x1="0" y1="196" x2="0" y2="284">
      <stop offset="0" stop-color="#4974a0"/><stop offset="1" stop-color="#112340"/>
    </linearGradient>
  </defs>
  <rect width="384" height="288" rx="14" fill="url(#sky)"/>
  <g fill="#ffe6ba">
    <circle cx="282" cy="105" r="62" opacity="0.12"/><circle cx="282" cy="105" r="48" fill="#ffcb82"/>
    <path d="M28 54h77l17 3H28zM338 89h-55l-17 3h72zM193 126h155l-19 4H177z" opacity="0.65"/>
    <path d="M81 81l2 6 6 2-6 2-2 6-2-6-6-2 6-2zM184 22l1 4 4 1-4 1-1 4-1-4-4-1 4-1z"/>
    <circle cx="47" cy="31" r="1.6"/><circle cx="126" cy="33" r="1.4"/><circle cx="361" cy="48" r="2"/>
  </g>
  <path fill="#56476e" d="M0 155L46 126 86 152 125 134 222 187 303 143 319 151 384 112V203H0Z"/>
  <path fill="#25365b" d="M0 123L106 186 176 160 233 190 384 145V208H0Z"/>
  <rect y="196" width="384" height="92" fill="url(#sea)"/>
  <path stroke="#ecce9f" fill="none" stroke-width="2" stroke-linecap="round" d="M253 202h71m-62 6h28m-50 8h72m-41 8h30m-62 7h33m17 7h12m-37 7h32"/>
  <path fill="#142644" d="M0 163l53 33 31 1 43 21-127 4zM384 204l-38 12-24 15h62zM0 243q84-12 184 20t200-11v36H0z"/>
</svg>`

const glider = `<svg viewBox="0 0 160 118">
  <g transform="translate(5 2)" stroke-linejoin="round" stroke-width="1.4" stroke="#25345d">
    <path fill="#6dcac6" d="M59 59L18 7 94 39 109 69Z"/>
    <path fill="#fcf0d5" d="M4 85L73 44 146 10 108 74 51 103 64 77Z"/>
    <path fill="#f3b160" d="M64 77L146 10 76 84 51 103Z"/>
    <path fill="#ce785c" d="M76 84L51 103 92 82Z"/>
    <path fill="#78dacc" d="M146 10L76 84 125 94Z"/>
  </g>
</svg>`

export const vector: Showcase = {
  title: '纸翼晚航 · SVG',
  kind: '2d',
  actions: ['完整画面', '放大细节', '日落海面'],
  create(canvas) {
    const background = compileSvg2D(island)
    const paper = compileSvg2D(glider)
    const ctx = canvas.getContext('2d') as unknown as CanvasRenderingContext2D
    return {
      render(time, action) {
        ctx.clearRect(0, 0, 384, 288)
        background.draw(ctx)
        if (action !== 2) {
          const size = action ? 292 : 128
          const x = action ? 46 : 95 + 40 * Math.sin(time * 0.7)
          const y = action ? 44 : 64 + 17 * Math.cos(time)
          paper.draw(ctx, x, y, size, size * 118 / 160)
        }
        return ['静态路径复用 · 贝塞尔曲线与渐变', '按目标分辨率重新栅格化 · 2.28 倍', '线性渐变 · 前后景分层'][action]!
      },
      dispose() {
        ctx.clearRect(0, 0, 384, 288)
      },
    }
  },
}
