interface Contact {
  identifier?: number
  x?: number
  y?: number
  clientX?: number
  clientY?: number
}
interface TouchLists {
  changedTouches?: ArrayLike<Contact>
  touches?: ArrayLike<Contact>
}

function find(list: ArrayLike<Contact> | undefined, id: number) {
  if (list) {
    for (let i = 0; i < list.length; i++) {
      const touch = list[i]!
      if (touch.identifier === id || (touch.identifier == null && list.length === 1 && id === -1)) {
        return touch
      }
    }
  }
}

/** 返回当前手指；undefined 忽略其他手指，null 表示宿主未提供松手位置，必须释放捕获。 */
export function canvasTouch(phase: 'start' | 'move' | 'end', event: TouchLists, id: number | undefined) {
  if (phase === 'start') {
    return id === undefined ? event.changedTouches?.[0] ?? event.touches?.[0] : undefined
  }
  if (id === undefined) {
    return
  }
  const changed = find(event.changedTouches, id)
  if (phase === 'move') {
    return find(event.touches, id) ?? changed
  }
  if (changed) {
    return changed
  }
  if (find(event.touches, id) || (!event.touches && event.changedTouches?.length)) {
    return
  }
  return null
}
