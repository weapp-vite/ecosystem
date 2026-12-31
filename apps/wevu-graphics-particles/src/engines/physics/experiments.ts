import type { RigidBody2D, RigidWorld2D } from '@wevu/pixijs/physics'
import { createRigidWorld2D } from '@wevu/pixijs/physics'

export const studies = [
  { name: '弹珠', action: '重新发球', hint: '按住左侧或右侧抬起挡板，撞亮圆桩得分。落袋后轻点画布再发一球。' },
  { name: '弹簧', action: '拉伸', hint: '按住画布拖动摆锤，松手观察弹簧伸缩。切换阻尼，比较振幅的变化。' },
  { name: '绳索', action: '剪断', hint: '拖动摆锤后松手，绳索只限制最大距离。剪断后摆锤会沿切线飞出。' },
  { name: '箱堆', action: '推倒', hint: '点击箱子施加偏心冲量，或点空白处落下新箱子。静止后箱子会休眠。' },
  { name: '高速', action: '发射', hint: '点画布选发射高度。每步前进 60 像素，切换连续检测，观察能否撞上 2 像素薄墙。' },
]

export type Phase = 'start' | 'move' | 'end' | 'cancel'
export interface Experiment {
  world: RigidWorld2D
  bodies: RigidBody2D[]
  tick: (seconds: number) => void
  touch: (phase: Phase, x: number, y: number) => void
  action: () => void
  alternate?: () => void
  link?: 'spring' | 'rope' | undefined
  trail?: number[]
  highlight?: RigidBody2D | undefined
}

export type Report = (status: string, action?: string, alternate?: string) => void

function walls(world: RigidWorld2D, floor = true) {
  for (const x of [-6, 326]) {
    world.add({ shape: 'box', x, y: 160, width: 12, height: 344, mass: 0 })
  }
  for (const y of floor ? [-6, 326] : [-6]) {
    world.add({ shape: 'box', x: 160, y, width: 320, height: 12, mass: 0 })
  }
}

function pinball(report: Report): Experiment {
  let score = 0
  let lost = false
  let flash = 0
  let ball: RigidBody2D
  let scene: Experiment
  const world = createRigidWorld2D({
    gravityY: 480,
    step: 1 / 120,
    maxSteps: 6,
    onContact(phase, a, b) {
      if (phase !== 'begin' || lost) {
        return
      }
      const other = a === ball ? b : a
      if (other.sensor) {
        lost = true
        report(`落袋 · ${score} 分`, '再来一球')
      }
      else if (other.shape === 'circle') {
        score += 10
        scene.highlight = other
        flash = 0.14
        report(`${score} 分`)
      }
    },
  })
  walls(world, false)
  const pegs = [[88, 85], [232, 85], [160, 136], [67, 185], [253, 185]].map(([x, y]) =>
    world.add({ shape: 'circle', x: x!, y: y!, radius: 18, mass: 0, restitution: 1 }))
  const flippers = [-1, 1].map(side => world.add({ shape: 'box', x: 160 + side * 94, y: 268, width: 136, height: 12, angle: -side * 0.24, mass: 0 }))
  world.add({ shape: 'box', x: 160, y: 324, width: 340, height: 10, mass: 0, sensor: true })
  ball = world.add({ shape: 'circle', x: 160, y: 34, radius: 9, bullet: true, restitution: 0.84 })
  let held = -1
  let launches = 0
  function tilt(index: number, raised: boolean) {
    const side = index ? -1 : 1
    const angle = raised ? -0.32 : 0.24
    const paddle = flippers[index]!
    const x = 160 - side * 94 + side * 51 * (Math.cos(angle) - Math.cos(0.24))
    const y = 268 + 51 * (Math.sin(angle) - Math.sin(0.24))
    world.move(paddle, x, y)
    world.setAngle(paddle, side * angle)
  }
  function release() {
    if (held >= 0) {
      tilt(held, false)
      held = -1
    }
  }
  function launch() {
    release()
    // 重开时从不同斜率发球，不让每一局都沿同一条轨迹落袋。
    lost = false
    score = 0
    scene.highlight = undefined
    world.move(ball, 160, 34)
    world.setVelocity(ball, launches++ % 2 ? -216 : 188, 92)
    report('0 分', '重新发球')
  }
  scene = {
    world,
    bodies: [...pegs, ...flippers, ball],
    action: launch,
    tick(seconds) {
      if (!lost) {
        world.advance(seconds)
      }
      flash -= seconds
      if (flash <= 0) {
        scene.highlight = undefined
      }
    },
    touch(phase, x) {
      if (phase === 'end' || phase === 'cancel') {
        release()
      }
      else if (phase === 'start' && lost) {
        launch()
      }
      else if (phase === 'start') {
        release()
        held = x < 160 ? 0 : 1
        const paddle = flippers[held]!
        const side = held ? -1 : 1
        const offset = side * (ball.x - paddle.x)
        const bottom = paddle.y + offset * Math.tan(0.24)
        tilt(held, true)
        const top = paddle.y - side * (ball.x - paddle.x) * Math.tan(0.32)
        if (Math.abs(offset) <= 72 && ball.y >= top - 16 && ball.y <= bottom + 10) {
          world.move(ball, ball.x, top - 16)
          world.setVelocity(ball, side * 172, -455)
        }
      }
    },
  }
  launch()
  return scene
}

function pendulum(spring: boolean, report: Report): Experiment {
  const world = createRigidWorld2D({ gravityY: 540 })
  walls(world)
  const anchor = world.add({ shape: 'circle', x: 160, y: 48, radius: 6, mass: 0, mask: 0 })
  const bob = world.add({ shape: 'circle', x: 272, y: 124, radius: 20, mass: 1.5, restitution: 0.55, friction: 0.25 })
  let damped = true
  let dragging = false
  function connect() {
    return spring
      ? world.addJoint(anchor, bob, { type: 'spring', length: 110, stiffness: 46, damping: damped ? 3 : 0 })
      : world.addJoint(anchor, bob, { type: 'rope', length: 154 })
  }
  let joint: ReturnType<typeof connect> | undefined = connect()
  function status() {
    if (spring) {
      report(damped ? '阻尼 3' : '无阻尼', '拉伸', damped ? '关闭阻尼' : '开启阻尼')
    }
    else {
      report(joint ? '绳长 154 px' : '自由落体', joint ? '剪断' : '重新连接')
    }
  }
  function place(x: number, y: number) {
    const dx = Math.max(20, Math.min(300, x)) - anchor.x
    const dy = Math.max(20, Math.min(300, y)) - anchor.y
    const scale = !spring && joint ? Math.min(1, 154 / Math.hypot(dx, dy)) : 1
    world.move(bob, anchor.x + dx * scale, anchor.y + dy * scale)
    world.setVelocity(bob, 0, 0)
    world.setAngularVelocity(bob, 0)
  }
  const scene: Experiment = {
    world,
    bodies: [anchor, bob],
    link: spring ? 'spring' : 'rope',
    tick(seconds) {
      if (!dragging) {
        world.advance(seconds)
      }
    },
    touch(phase, x, y) {
      dragging = phase === 'start' || (phase === 'move' && dragging)
      if (dragging) {
        place(x, y)
      }
    },
    action() {
      dragging = false
      if (spring) {
        place(266, 255)
      }
      else if (joint) {
        world.removeJoint(joint)
        joint = undefined
        scene.link = undefined
      }
      else {
        joint = connect()
        scene.link = 'rope'
        place(270, 120)
      }
      status()
    },
  }
  if (spring) {
    scene.alternate = () => {
      world.removeJoint(joint!)
      damped = !damped
      joint = connect()
      status()
    }
  }
  status()
  return scene
}

function stack(report: Report): Experiment {
  const world = createRigidWorld2D({ gravityY: 420, sleep: { delay: 0.45, speed: 2, angularSpeed: 0.1 }, iterations: 16, bounceThreshold: 25 })
  walls(world)
  const bodies: RigidBody2D[] = []
  function drop(x: number, y: number) {
    bodies.push(world.add({ shape: 'box', x, y, width: 38, height: 38, friction: 0.68, restitution: 0.08 }))
  }
  for (let row = 0; row < 4; row++) {
    const columns = row < 2 ? 5 : row === 2 ? 3 : 1
    for (let i = 0; i < columns; i++) {
      drop(160 + (i - (columns - 1) / 2) * 42, 297 - row * 41)
    }
  }
  let asleep = -1
  const hits: RigidBody2D[] = []
  function push(body: RigidBody2D) {
    world.impulse(body, body.x < 160 ? 270 : -270, -190, { x: body.x, y: body.y - 10 })
  }
  function tick(seconds: number) {
    world.advance(seconds)
    let count = 0
    for (const body of bodies) {
      if (body.sleeping) {
        count++
      }
    }
    if (count !== asleep) {
      asleep = count
      report(`${count} / ${bodies.length} 休眠`)
    }
  }
  tick(0)
  return {
    world,
    bodies,
    tick,
    action: () => push(bodies[5]!),
    touch(phase, x, y) {
      if (phase !== 'start') {
        return
      }
      const target = world.query({ x, y, width: 0, height: 0 }, hits).find(body => body.mass > 0)
      if (target) {
        push(target)
      }
      else {
        const center = Math.min(293, Math.max(27, x))
        if (bodies.length >= 32 || world.query({ x: center - 19, y: 6, width: 38, height: 38 }, hits).length) {
          report(bodies.length >= 32 ? '已满 · 请重置' : '上方有箱子')
          return
        }
        drop(center, 25)
        asleep = -1
      }
    },
  }
}

function projectile(report: Report): Experiment {
  const world = createRigidWorld2D()
  const wall = world.add({ shape: 'box', width: 2, height: 204, mass: 0, x: 184, y: 160, restitution: 1 })
  let ccd = true
  let ball = world.add({ shape: 'circle', x: 34, y: 160, radius: 6, bullet: true })
  const bodies = [wall, ball]
  const trail: number[] = []
  let flying = false
  let carry = 0
  function shoot(y: number) {
    world.remove(ball)
    ball = world.add({ shape: 'circle', x: 34, y: Math.max(76, Math.min(244, y)), radius: 6, bullet: ccd, vx: 3600 })
    bodies[1] = ball
    trail.length = 0
    trail.push(ball.x)
    flying = true
    carry = 0
    report('慢放 × 1/6', '发射', ccd ? '关闭 CCD' : '开启 CCD')
  }
  shoot(160)
  return {
    world,
    bodies,
    trail,
    tick(seconds) {
      if (!flying) {
        return
      }
      // 仅降低演示播放速度；物理步长、初速度和墙厚在两种模式下保持不变。
      carry += seconds
      if (carry >= 0.1) {
        carry -= 0.1
        world.advance(1 / 60)
        trail.push(ball.x)
        if (ball.x >= 270 || (ball.vx < 0 && ball.x < 65)) {
          flying = false
          report(ball.vx < 0 ? '已反弹' : '已穿墙')
        }
      }
    },
    touch(phase, _x, y) {
      if (phase === 'start') {
        shoot(y)
      }
    },
    action: () => shoot(ball.y),
    alternate() {
      ccd = !ccd
      shoot(ball.y)
    },
  }
}

export function createExperiment(index: number, report: Report): Experiment {
  switch (index) {
    case 0: return pinball(report)
    case 1: return pendulum(true, report)
    case 2: return pendulum(false, report)
    case 3: return stack(report)
    case 4: return projectile(report)
    default: throw new RangeError('Unknown physics experiment')
  }
}
