import type { Json } from '../json'
import type { Slot, Update } from '../rig'
import type { Key } from '../timeline'
import { integer, list, required } from '../json'
import { selection } from '../timeline'

/** 两种格式的位移都相对绑定顺序，而非上一帧。未指定的槽位按原顺序填入空位。 */
function permutation(frame: Json, indices: Map<string, number>, dragon: boolean, setup: number[]) {
  const data = dragon ? frame.zOrder : frame.offsets
  if (data === undefined || (Array.isArray(data) && !data.length)) {
    return setup
  }
  const count = setup.length
  const order: number[] = []
  const taken = new Uint8Array(count)
  let previous = -1
  function move(from: number, offset: unknown) {
    const to = from + integer(offset, -count)
    if (from <= previous || from >= count || to < 0 || to >= count || taken[to]) {
      throw new RangeError('Invalid slot draw order')
    }
    previous = from
    order[from] = to
    taken[to] = 1
  }
  if (dragon) {
    if (!Array.isArray(data) || data.length % 2) {
      throw new RangeError('Expected DragonBones zOrder index/offset pairs')
    }
    for (let i = 0; i < data.length; i += 2) {
      move(integer(data[i]), data[i + 1])
    }
  }
  else {
    for (const entry of list(data)) {
      move(required(indices, entry.slot), entry.offset ?? 0)
    }
  }
  let free = 0
  for (let i = 0; i < count; i++) {
    if (order[i] === undefined) {
      while (taken[free]) {
        free++
      }
      order[i] = free++
    }
  }
  return order
}

/** DragonBones 先按独立层级 zIndex 分层，再按离散 zOrder 排列同层的槽位。 */
export function drawOrder(slots: Map<string, Slot>, keys: Key[], dragon: boolean, updates: Update[], layers?: Map<Slot, (time: number, last: boolean) => number>) {
  if (!keys.length && !layers?.size) {
    let index = 0
    for (const slot of slots.values()) {
      slot.node.zIndex = index++
    }
    return
  }
  const setup: number[] = []
  const indices = new Map<string, number>()
  const nodes: Slot['node'][] = []
  for (const [name, slot] of slots) {
    const index = nodes.length
    indices.set(name, index)
    setup.push(index)
    nodes.push(slot.node)
    slot.node.zIndex = index
  }
  let current = setup
  if (keys.length) {
    updates.push(selection(keys, setup, frame => permutation(frame, indices, dragon, setup), (order) => {
      if (current !== order) {
        current = order
        for (let i = 0; i < nodes.length; i++) {
          nodes[i]!.zIndex = order[i]!
        }
      }
    }))
  }
  if (layers) {
    const stride = Math.max(1000, nodes.length)
    for (const [slot, level] of layers) {
      const index = indices.get(slot.name)!
      updates.push((time, last) => {
        slot.node.zIndex = level(time, last) * stride + current[index]!
      })
    }
  }
}
