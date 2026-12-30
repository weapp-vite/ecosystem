import type { TapeAction, TapeState } from './denseTape.ts'
import { emptyTape } from './denseTape.ts'

export type Transfer = { type: 'archive', code?: string, error?: string }
  | { type: 'progress', done: number, total: number }
  | { type: 'checkpoint', importing: boolean, complete: boolean }

/** 仅在前一帧呈现后派发。滑杆合并为最后一次请求，播放按物理步推进，不补帧。 */
export function denseTimeline(publish: (state: TapeState, playing: boolean) => void, transfer?: (message: Transfer) => 'cancel' | undefined) {
  let state = emptyTape()
  const pending: TapeAction[] = []
  let active: TapeAction | undefined
  let playing = false
  let due = 0
  let update = 0
  function notify() {
    publish(state, playing)
  }
  return {
    transfer,
    get state() { return state },
    get locked() { return state.mode !== 'idle' || !!pending.length || !!active },
    command(action: TapeAction) {
      if ((action.type === 'start' || action.type === 'import') && (pending.length || active || state.mode !== 'idle')) {
        return
      }
      const last = pending[pending.length - 1]
      if (last?.type === 'leave' || active?.type === 'leave') {
        return
      }
      playing = false
      if (action.type === 'leave') {
        pending.length = 0
      }
      if (action.type === 'seek' && last?.type === 'seek') {
        pending[pending.length - 1] = action
      }
      else {
        pending.push(action)
      }
    },
    play() {
      if (state.mode !== 'replay' || !state.length) {
        return
      }
      playing = !playing
      due = 0
      notify()
    },
    next(now: number, focusChanged: boolean) {
      active = pending.shift()
      if (!active && state.mode === 'replay') {
        if (playing && now >= due) {
          active = { type: 'seek', index: state.index === state.length ? 0 : state.index + 1 }
          due = now + 1000 / 60
        }
        else if (focusChanged) {
          active = { type: 'seek', index: state.index }
        }
      }
      return active
    },
    displayed(now: number, clip?: TapeState, paused = false) {
      if (!clip && state.mode === 'idle') {
        active = undefined
        return
      }
      const mode = state.mode
      state = clip ?? emptyTape()
      const boundary = mode !== state.mode
      const stopped = playing && state.index === state.length
      if (boundary || stopped) {
        playing = false
        pending.length = 0
      }
      if (boundary || stopped || now >= update || (!playing && (active || paused)) || state.marked) {
        notify()
        update = now + 120
      }
      active = undefined
    },
    clear() {
      state = emptyTape()
      pending.length = 0
      active = undefined
      playing = false
      due = update = 0
      notify()
    },
  }
}
