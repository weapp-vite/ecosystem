import type { Container2D, Node2D } from './index'

export const children = Symbol('children')
let orderViews: WeakMap<Container2D, readonly Node2D[]> | undefined
let tracked: WeakMap<Container2D, number> | undefined

export function watchOrder(container: Container2D) {
  tracked ??= new WeakMap()
  if (!tracked.has(container)) {
    tracked.set(container, 0)
  }
  return tracked.get(container)!
}

export function reorder(container: Container2D, parent: (node: Container2D) => Container2D | null) {
  orderViews?.delete(container)
  if (tracked) {
    for (let node: Container2D | null = container; node; node = parent(node)) {
      const rev = tracked.get(node)
      if (rev !== undefined) {
        tracked.set(node, rev + 1)
      }
    }
  }
}

export function displayOrder(container: Container2D): readonly Node2D[] {
  const list = container[children]
  if (!container.sortableChildren || list.length < 2) {
    return list
  }
  const views = orderViews ??= new WeakMap()
  const cached = views.get(container)
  if (cached) {
    return cached
  }
  for (let i = 1; i < list.length; i++) {
    if (list[i - 1]!.zIndex > list[i]!.zIndex) {
      // 索引提供明确的同层顺序，不依赖宿主排序稳定性，也不重排挂载顺序。
      const indices = list.map((_, index) => index)
      indices.sort((a, b) => list[a]!.zIndex - list[b]!.zIndex || a - b)
      const sorted = indices.map(index => list[index]!)
      views.set(container, sorted)
      return sorted
    }
  }
  views.set(container, list)
  return list
}
