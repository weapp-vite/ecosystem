import type { Rigid, RigidBody2D } from './rigidTypes'

export type ContactPhase2D = 'begin' | 'stay' | 'end'
export type ContactListener2D = (phase: ContactPhase2D, a: RigidBody2D, b: RigidBody2D) => void

interface Pair {
  a: Rigid
  b: Rigid
  seen: boolean
  started: boolean
}

/** 只在订阅事件时创建。按添加顺序规范化配对，求解全部完成后才允许用户代码运行。 */
export function contactTracker(listener: ContactListener2D) {
  const pairs = new Map<number | string, Pair>()
  return {
    touch(one: Rigid, two: Rigid) {
      const a = one.id < two.id ? one : two
      const b = one.id < two.id ? two : one
      // 常规 ID 对可以精确编码到 52 位；极长会话仍保持键唯一。
      const key = b.id < 0x4000000 ? a.id * 0x4000000 + b.id : `${a.id}:${b.id}`
      const pair = pairs.get(key)
      if (pair) {
        pair.seen = true
      }
      else {
        pairs.set(key, { a, b, seen: true, started: true })
      }
    },
    flush(reuse = false) {
      for (const [key, pair] of pairs) {
        const { a, b } = pair
        if (!reuse && !pair.seen) {
          pairs.delete(key)
          listener('end', a, b)
        }
        else {
          const phase = pair.started ? 'begin' : 'stay'
          pair.started = false
          pair.seen = false
          listener(phase, a, b)
        }
      }
    },
    remove(body: Rigid) {
      for (const [key, pair] of pairs) {
        if (pair.a === body || pair.b === body) {
          pairs.delete(key)
        }
      }
    },
    clear() {
      pairs.clear()
    },
  }
}
