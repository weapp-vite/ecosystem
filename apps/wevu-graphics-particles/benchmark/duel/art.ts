import type { Battle, CombatUnit } from '@wevu/pixijs/combat'

const pi = Math.PI
/** 画面完全由战斗时钟驱动；暂停、单步与复盘使用同一帧。 */
export function drawDuel(ctx: CanvasRenderingContext2D, b: Battle) {
  const t = b.tick
  function rect(x: number, y: number, w: number, h: number, color: string) {
    ctx.fillStyle = color
    ctx.fillRect(x, y, w, h)
  }
  function orb(x: number, y: number, r: number, color: string) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, pi * 2)
    ctx.fillStyle = color
    ctx.fill()
  }
  function arc(x: number, y: number, r: number, a: number, z: number, w: number, c: string) {
    ctx.beginPath()
    ctx.arc(x, y, r, a, z)
    ctx.strokeStyle = c
    ctx.lineWidth = w
    ctx.stroke()
  }
  function path(color: string, ...pts: number[]) {
    ctx.beginPath()
    ctx.moveTo(pts[0]!, pts[1]!)
    for (let i = 2; i < pts.length; i += 2) {
      ctx.lineTo(pts[i]!, pts[i + 1]!)
    }
    ctx.closePath()
    ctx.fillStyle = color
    ctx.fill()
  }
  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.beginPath()
  ctx.clearRect(0, 0, 720, 324)
  ctx.scale(2, 2)
  rect(0, 0, 360, 162, '#211937')
  for (let i = 0; i < 14; i++) {
    rect(0, i * 8, 360, 8, `rgb(${33 + i * 11},${25 + i * 4},${55 + i * 3})`)
  }
  orb(182, 69, 51, 'rgba(255,121,96,0.1)')
  orb(182, 69, 38, '#f4795c')
  orb(182, 69, 33, '#ffbf77')
  for (let i = 0; i < 5; i++) {
    rect(142, 68 + i * 6, 80, 1 + i * 0.45, '#db6858')
  }
  path('#603857', 0, 69, 48, 40, 104, 83, 139, 63, 175, 93, 202, 60, 229, 80, 299, 39, 360, 78, 360, 132, 0, 132)
  path('#352b4b', 0, 55, 72, 89, 106, 75, 163, 111, 209, 91, 277, 83, 360, 46, 360, 125, 0, 125)
  for (let i = 0; i < 38; i++) {
    const x = (i * 173 + 3) % 360
    const y = 112 - ((t * (0.32 + (i % 4) * 0.12) + i * 29) % 108)
    rect(x, y, i % 4 ? 1.3 : 2, i % 4 ? 2 : 3, i % 4 ? '#f29c77' : '#ffd888')
  }
  rect(0, 116, 360, 46, '#18172c')
  rect(0, 116, 360, 4, '#884450')
  for (let i = 0; i < 9; i++) {
    const x = i * 42 - 7
    path('#44334a', x, 110, x + 35, 110, x + 42, 127, x - 6, 127)
    rect(x - 4, 127, 44, 3, '#69516a')
    rect(x, 132, 36, 9, '#33283f')
    rect(x + 6, 143 + (i % 3) * 3, 22, 2, '#bd5751')
  }
  const hero = b.unit('hero')
  const boss = b.unit('boss')
  const latest = b.events.slice(-12)
  function hit(id: string) {
    return latest.some(e => e.kind === 'damage' && e.target === id && t - e.tick < 4)
  }
  function aura(u: CombatUnit, x: number, y: number) {
    if (!u.hp) {
      return
    }
    if (u.shield) {
      orb(x, y, 37, 'rgba(62,228,254,.18)')
      arc(x, y, 37, 0, 2 * pi, 2, '#a5f7ff')
    }
    if (u.stunned) {
      for (let i = 0; i < 3; i++) {
        const a = t * 0.43 + ((2 * pi) / 3) * i
        orb(x + 19 * Math.cos(a), y - 40 + 5 * Math.sin(a), 2.5, '#ffed91')
      }
    }
    if (u.auras.some(a => a.id === 'burn')) {
      for (let i = 0; i < 5; i++) {
        const a = 7 * i + t * 0.36
        const cx = x + 27 * Math.sin(a)
        const d = y + 20 + 8 * Math.cos(a)
        path('#ff804e', cx - 4, d, cx + 3, d - 17, cx + 5, d)
        orb(cx, d - 4, 2.4, '#ffe881')
      }
    }
  }
  const ember = hit('boss') ? '#fff6d7' : '#ffb447'
  const charging = boss.casting === 'slam'
  const bossY = boss.hp ? 75 + Math.sin(t * 0.12) * 2 : 108
  const xB = 279 + (hit('boss') ? 3 : 0)
  ctx.save()
  ctx.translate(xB, bossY)
  if (!boss.hp) {
    ctx.scale(1, 0.35)
  }
  if (charging) {
    orb(0, 0, 52, 'rgba(255,94,43,.16)')
    arc(0, 0, 47, -pi * 0.5, pi * 1.5, 2, '#573044')
    const charge = b.project.skills.find(s => s.id === 'slam')!.windup
    arc(0, 0, 47, -pi * 0.5, -pi * 0.5 + pi * 2 * (1 - boss.remaining / Math.max(charge, 1)), 3, '#ffbf5b')
  }
  for (const sign of [-1, 1]) {
    ctx.save()
    ctx.scale(sign, 1)
    path('#271c34', 12, 18, 27, 12, 39, 41, 13, 43)
    path('#91515a', 15, 35, 32, 30, 38, 42, 12, 42)
    path('#49283c', 14, -20, 32, -38, 29, -16, 41, -9, 30, 14, 14, 20)
    path('#e77648', 16, -14, 29, -30, 24, -10, 36, -6, 26, 0)
    const lift = charging ? -30 : 0
    ctx.translate(0, lift)
    path('#291c32', 27, -5, 45, -3, 53, 13, 39, 28, 23, 18)
    path('#ac4740', 27, 1, 43, 0, 48, 15, 35, 21, 26, 14)
    path(ember, 28, 3, 42, 2, 46, 9, 39, 6, 30, 9)
    ctx.restore()
  }
  path('#281e36', -26, -18, 0, -33, 26, -18, 21, 18, 0, 33, -21, 18)
  path('#894650', -21, -15, 0, -28, 21, -15, 0, -9)
  path('#523049', -18, 3, 0, 12, 18, 3, 13, 20, 0, 27, -14, 20)
  path(ember, -16, -11, -2, -7, -5, -2, -14, -4)
  path(ember, 16, -11, 2, -7, 5, -2, 14, -4)
  path('#da4e32', 0, 1, 12, 12, 0, 24, -12, 12)
  path(ember, 0, 4, 7, 12, 0, 20, -7, 12)
  orb(0, 12, 3, '#fff2b4')
  ctx.restore()
  aura(boss, xB, bossY)
  const x = 79 + (hero.casting ? 8 : 0) - (hit('hero') ? 4 : 0)
  const y = hero.hp ? 88 + Math.sin(t * 0.2) : 114
  ctx.save()
  ctx.translate(x, y)
  if (!hero.hp) {
    ctx.scale(1, 0.36)
  }
  path('#131e32', -12, 10, 10, 10, 22, 31, 6, 31, 3, 21, -6, 31, -22, 31)
  path('#27bdbd', -4, -11, -25, -7, -49, 10 + Math.sin(t * 0.22) * 4, -23, 7, -39, 22, -4, 15)
  path('#144662', -13, -6, 8, -10, 18, 18, -19, 24)
  path('#59ded2', -13, -3, 11, -3, 15, 4, -10, 10)
  path('#15324a', -17, -23, 0, -39, 15, -26, 19, -11, 6, -4, -16, -8)
  path('#539ca9', -17, -23, 0, -39, 15, -26, 1, -29)
  path('#0b1a2e', -6, -22, 17, -23, 17, -12, -6, -11)
  rect(5, -20, 9, 3, '#bdfffa')
  rect(-1, -17, 4, 2, '#68ebee')
  path('#4eece2', 16, 8, 49, -24, 46, -9, 21, 12)
  path('#eaffee', 18, 10, 49, -24, 38, -7, 23, 14)
  path('#ffc567', 10, 2, 25, 16, 22, 19, 6, 5)
  orb(13, 10, 5, '#225069')
  ctx.restore()
  aura(hero, x, y)
  // 同一逻辑步可能同时结算灼烧和终结技；每个角色分别从下向上排最近三条数字。
  let left = 0
  let right = 0
  for (let j = latest.length - 1; j >= 0; j--) {
    const e = latest[j]!
    const age = t - e.tick
    if (age > 8 || (e.kind !== 'damage' && e.kind !== 'heal')) {
      continue
    }
    const onHero = e.target === 'hero'
    const fx = onHero ? x : xB
    const fy = onHero ? y : bossY
    const lane = onHero ? left++ : right++
    if (lane >= 3) {
      continue
    }
    const color = e.kind === 'heal' ? '#b0ffc3' : e.critical ? '#ffed92' : onHero ? '#ff9368' : '#93fff3'
    if (age < 5 && e.kind === 'damage') {
      const sign = onHero ? -1 : 1
      path(color, fx - 35 * sign, fy + 24 - age * 3, fx + 35 * sign, fy - 23, fx + 13 * sign, fy - 3, fx - 22 * sign, fy + 24)
      arc(fx, fy, 14 + age * 5, 0, 2 * pi, 1.5, color)
    }
    ctx.font = 'bold 15px sans-serif'
    ctx.fillStyle = color
    ctx.textAlign = 'center'
    ctx.fillText((e.kind === 'heal' ? '+' : '−') + e.amount, fx, 62 - lane * 18 - age * 1.25)
  }
  ctx.restore()
}
