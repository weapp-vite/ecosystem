import type { Image2D } from '@wevu/pixijs/2d'
import type { Showcase } from './contract'
import { createRenderer2D } from '@wevu/pixijs/2d'
import { createBitmapFont2D, createDragonBones2D, createSpine2D } from '@wevu/pixijs/studio/graphics'

// 原创 96×56 像素图页：两套夜枭部件和底部一行 5×7 字模，共用一次解码。
const atlas = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAGAAAAA4BAMAAADwa+CRAAAAMFBMVEUAAAALFjMjUoMliZd+5s/k//b/zIDthlWhQVT/7boAAAAAAAAAAAAAAAAAAAAAAAByAsMAAAAAAXRSTlMAQObYZgAABANJREFUeNq9VcFu2zgQJYHkrrFoCj6mW7RnRcaezYbuIjcHsHpnt2Xgo4qF9R0GAgP6232Pkm06xWIRFCgtDOkh33A4M49UWqHpgrJQqZOk4YCNY3RpJjXtkgYKU/BTaRG14tn4p/FNBvAixnsn4gFg56lxSq+3bduut4WSpX+QC2Dt/bptt95jyqDDKmgIeBIvc2hL502dAeDDegtBwBOMt9hm7gA2XrwDtHRtBlDyJQYRG7/T23mMgMb4BPCD2bZrtwQUAHcB2IMsQhIA7IbhKBQAfJrFGO/eA1A35QWgrcwlWHmSgOOdAaLKT+Vz3Nfva2VrX4YL4LNYAoJ8g1U6JxQ4dOP+bP42CGiFQ3c5QAiQBDjvQIA34pgB7aLJE3eMu6qDYOIWMR56CvhcpgjXXNJnAIbSfPnuGMkU43XcphCr2dI3/uGOgewveQNg3bIE2i0BnhlEIpF1pf9Ahu9pWsdsA6UNt269o1KYdYBo0YbZuzvL8Og+B6D0GrSpHqXEuE4eVKlau3MBZ20q4wl+quVU+KpQv9reTqBwIpAt+E0EghY1iMY/fcxOrSNLlQWL2Fl2LFgER++OwzDsUIayj88ZgXYxshZixJRFh1XQEHCQKAtoqxBtVks7+LA7QhBwgPEB26DW7dFGiQHQKgwZQMkLCW38I71dkNCg9QHgZ3scdmEPKAAhKw1wxyUBwOMwvAgFAF9nqJK7DwB0fZXxwchCnJGDoDbkDBBVfa0e/LL70CnTxSpj3DcxBDj5DKt0Tihw6D780/9lEdASh65zgBAgCXDegYAI8jEDOnibJ+7FP5Y1BBOHQx8aCvhcpQh3XNJkAIbSvjyG6dZAiP0xhVjN9rGPz4lATV6udjewBIYjAZEZRCLJGP0RGf6RCOSvCGS59RBDIhCzDhAtGgcCpRtMN68I1KOdCFRh3CUPylSt9e8n0GRULnsV/62c/s95aRRpDV+KkXYLBmJUjpfzZX26imBCm/SuJLOSwkulTVzJTq3TcyX1+Py4cXOdKCjdSKlw5ZHZOlxFS1/g7XJS+lSW9hgQ3n0swMcgVQz5Tbkt6ZEr8DpilO4/ACp6FAowHqOQH9l4WJWlwLclPRrLJcKq7KGMe3qUx9Q0ZVPCI6WXDtfHaMv2VV/BI6X3Aey9Loz7Eu8w+Vzjtpm4rn9UuFuo7PCG19dZu58tp1Di9ilOgNl+DKXgTX9VHfJuqvaqk0w5vSFlLT9VxulMuvg/5W9qt+2mbVXbbjYKg3EMJfW3aTzqL4ANP/4wNY5P32WssvVvB4z7psnNyYHk4eSkeg1QyRiVtyerm3yfzc+A1YpCrW44QL+6STL71Cpb7j3/es8JyPSX4xuPj7OQV4C3tn8BRJdQcFZ1xsUAAAAASUVORK5CYII='
const ink = '#10192f'
const mint = '#7ee6cf'
const amber = '#ffcc80'

function frames(image: Image2D, warm: boolean) {
  const top = warm ? 17 : 0
  const left = warm ? 42 : 0
  const rects: Record<string, [number, number, number, number]> = {
    eyes: [0, top, 24, 16],
    blink: [25, top, 24, 16],
    chest: [50, top, 18, 16],
    tail: [69, top, 12, 15],
    wing: [left, 34, 18, 12],
    tip: [left + 19, 34, 18, 12],
  }
  return (name: string) => {
    const [x, y, width, height] = rects[name]!
    return { image, frame: { x, y, width, height } }
  }
}

function spineOwl(image: Image2D) {
  function flap(value: number, down: number) {
    return { rotate: [{ value }, { time: 0.6, value: down }, { time: 1.2, value }] }
  }
  return createSpine2D({
    skeleton: { spine: '4.1' },
    bones: [
      { name: 'body' },
      { name: 'east', parent: 'body', x: 6 },
      { name: 'west', parent: 'body', x: -6, scaleX: -1 },
      { name: 'first', parent: 'east', x: 14 },
      { name: 'last', parent: 'west', x: 14 },
      { name: 'head', parent: 'body', y: 6 },
    ],
    slots: [
      { name: 'fan', bone: 'body', attachment: 'tail' },
      { name: 'right', bone: 'first', attachment: 'tip' },
      { name: 'left', bone: 'last', attachment: 'tip' },
      { name: 'up', bone: 'east', attachment: 'wing' },
      { name: 'low', bone: 'west', attachment: 'wing' },
      { name: 'coat', bone: 'body', attachment: 'chest' },
      { name: 'face', bone: 'head', attachment: 'eyes' },
    ],
    skins: [{
      name: 'default',
      attachments: {
        fan: { tail: { y: -14 } },
        right: { tip: { x: 7 } },
        left: { tip: { x: 7 } },
        up: { wing: { x: 7 } },
        low: { wing: { x: 7 } },
        coat: { chest: { y: -5 } },
        face: { eyes: {}, blink: {} },
      },
    }],
    animations: {
      glide: {
        bones: {
          body: { translate: [{ y: -2 }, { time: 0.6, y: 2 }, { time: 1.2, y: -2 }] },
          east: flap(24, -26),
          west: flap(-24, 26),
          first: flap(-8, 18),
          last: flap(-8, 18),
          head: flap(6, -6),
        },
        slots: { face: { attachment: [{ time: 0.82, name: 'blink' }, { time: 0.94, name: 'eyes' }] } },
      },
    },
  }, frames(image, false))
}

function dragonOwl(image: Image2D) {
  function turn(name: string, from: number, to: number) {
    return {
      name,
      rotateFrame: [{ duration: 10, rotate: from, tweenEasing: 0.7 }, { duration: 10, rotate: to, tweenEasing: -0.7 }],
    }
  }
  function part(name: string, path: string, x = 0, y = 0) {
    return { name, display: [{ name: path, transform: { x, y } }] }
  }
  return createDragonBones2D({
    version: '5.5',
    frameRate: 24,
    armature: [{
      name: 'dawn',
      bone: [
        { name: 'body' },
        { name: 'east', parent: 'body', transform: { x: 6 } },
        { name: 'west', parent: 'body', transform: { x: -6, scX: -1 } },
        { name: 'first', parent: 'east', transform: { x: 14 } },
        { name: 'last', parent: 'west', transform: { x: 14 } },
        { name: 'head', parent: 'body', transform: { y: -6 } },
      ],
      slot: [
        { name: 'fan', parent: 'body' },
        { name: 'right', parent: 'first' },
        { name: 'left', parent: 'last' },
        { name: 'up', parent: 'east' },
        { name: 'low', parent: 'west' },
        { name: 'coat', parent: 'body' },
        { name: 'face', parent: 'head' },
      ],
      skin: [{
        slot: [
          part('fan', 'tail', 0, 14),
          part('right', 'tip', 7),
          part('left', 'tip', 7),
          part('up', 'wing', 7),
          part('low', 'wing', 7),
          part('coat', 'chest', 0, 5),
          { name: 'face', display: [{ name: 'eyes' }, { name: 'blink' }] },
        ],
      }],
      animation: [{
        name: 'bank',
        duration: 20,
        playTimes: 0,
        bone: [
          turn('body', -12, 12),
          turn('east', 14, -32),
          turn('west', -16, 28),
          turn('first', 9, 18),
          turn('last', 9, 18),
          turn('head', 9, -9),
        ],
        slot: [{ name: 'face', displayFrame: [{ duration: 12 }, { duration: 2, value: 1 }, { duration: 6 }] }],
      }],
    }],
  }, frames(image, true))
}

export const illustration: Showcase = {
  title: '星夜双枭',
  kind: '2d',
  actions: ['青翼滑翔', '金翼回旋', '双枭齐飞'],
  async create(canvas) {
    const image = canvas.createImage()
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('夜枭图页解码失败'))
      image.src = atlas
    })
    const { stage, render } = createRenderer2D(canvas, { scaleMode: 'nearest' })
    stage.rect({ color: ink, width: 384, height: 288 })
    const stars = Array.from({ length: 62 }, (_, i) => {
      const star = stage.group({ x: (i * 149 + 23) % 384 })
      const color = i % 5 ? '#6fa0cd' : amber
      const size = i % 7 ? 2 : 7
      star.rect({ color, x: -size / 2, y: -1, width: size, height: 2 })
      star.rect({ color, x: -1, y: -size / 2, width: 2, height: size })
      return star
    })
    const moon = stage.group({ x: 192, y: 154 })
    for (const r of [105, 88, 78]) {
      moon.rect({ width: r * 2, height: r * 2, x: -r, y: -r, cornerRadius: r, color: mint, alpha: r === 78 ? 0.25 : 0.08 })
    }
    for (let i = 0; i < 12; i++) {
      const x = i * 36
      const y = 238 + Math.sin(2 * i) * 16
      stage.polygon([x - 58, 288, x - 8, y + 8, x + 13, y, x + 62, 288], { color: '#21365b' })
      stage.polygon([x - 46, 288, x + 3, y + 25, x + 66, 288], { color: '#172644' })
    }
    const spine = spineOwl(image)
    const dragon = dragonOwl(image)
    stage.addChild(spine.root)
    stage.addChild(dragon.root)
    const font = createBitmapFont2D({
      common: { lineHeight: 9 },
      chars: [...'SPINEDRAGOBUT'].map((letter, i) => ({ id: letter.charCodeAt(0), x: i * 6, y: 48, width: 5, height: 7, xadvance: 6 })),
      kernings: [{ first: 82, second: 65, amount: -0.5 }],
    }, [image])
    const labels = ['SPINE', 'DRAGONBONES', 'DUET'].map((text) => {
      const label = font.layout(text, { scale: 3 })
      label.root.x = Math.round((384 - label.width) / 2)
      label.root.y = 17
      stage.addChild(label.root)
      return label
    })
    return {
      render(time, action) {
        const both = action === 2
        for (let i = 0; i < stars.length; i++) {
          const star = stars[i]!
          star.y = (i * 67 + time * (12 + i % 6 * 3)) % 288
          star.alpha = 0.55 + 0.32 * Math.sin(time * 2 + i)
        }
        for (let i = 0; i < labels.length; i++) {
          labels[i]!.root.visible = i === action
        }
        const sky = both ? 2.36 : 4.3
        spine.root.visible = action !== 1
        spine.root.scaleX = spine.root.scaleY = sky
        spine.root.x = both ? 99 : 192
        spine.root.y = both ? 133 + Math.sin(time * 2) * 25 : 150
        dragon.root.visible = action !== 0
        dragon.root.scaleX = dragon.root.scaleY = sky
        dragon.root.x = both ? 285 : 192 + Math.sin(time * 2) * 12
        dragon.root.y = both ? 167 - Math.sin(time * 2) * 25 : 149
        const glide = spine.root.visible ? spine.sample(time) : 0
        const bank = dragon.root.visible ? dragon.sample(time) : 0
        render()
        const a = Math.round(glide * 100)
        const b = Math.round(bank * 100)
        return both ? `双轨 · ${a}% / ${b}%` : `${action ? 'DragonBones' : 'Spine'} · ${action ? b : a}% · ${labels[action]!.glyphs.length} 字模`
      },
      dispose() {
        stage.removeChild(spine.root)
        stage.removeChild(dragon.root)
        for (const label of labels) {
          stage.removeChild(label.root)
        }
        const context = canvas.getContext('2d') as unknown as CanvasRenderingContext2D
        context.clearRect(0, 0, 384, 288)
      },
    }
  },
}
