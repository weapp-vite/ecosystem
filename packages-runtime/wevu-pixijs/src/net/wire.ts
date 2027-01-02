/** 对战服一次只消费每个席位的一条输入。位置、得分与命中结果只能来自权威快照。 */
export interface NetPlayer<S> {
  readonly id: number
  readonly online: boolean
  readonly ack: number
  readonly state: S
}

export interface NetSnapshot<S> {
  readonly tick: number
  readonly players: readonly NetPlayer<S>[]
}

export type NetJoin = { type: 'create' } | { type: 'join', room: string } | { type: 'resume', room: string, token: string }
export type NetRequest<I>
  = NetJoin | { type: 'leave' } | { type: 'ping', sent: number } | { type: 'input', seq: number, seen: number, input: I }
export type NetFault = 'missing' | 'full' | 'expired' | 'invalid' | 'busy' | 'overload'
export type NetResponse<S>
  = | { type: 'welcome', room: string, token: string, id: number, snapshot: NetSnapshot<S> }
    | { type: 'snapshot', snapshot: NetSnapshot<S> }
    | { type: 'pong', sent: number }
    | { type: 'error', code: NetFault }

/** 同一玩家在同一局的 id 永不复用。seen 引用的是服务端保存的历史状态，不是客户端发来的坐标。 */
export interface NetTurn<I, S> {
  readonly player: NetPlayer<S>
  readonly input: I | undefined
  readonly seen: NetSnapshot<S>
}

/** 游戏状态不可变且可 JSON 序列化；advance 返回下一帧，与 turns 下标一一对应。 */
export interface NetRules<I, S> {
  spawn: (id: number, occupied: readonly NetPlayer<S>[]) => S
  parseInput: (value: unknown) => I | undefined
  parseState: (value: unknown) => S | undefined
  advance: (tick: number, turns: readonly NetTurn<I, S>[]) => readonly S[]
  predict: (state: S, input: I) => S
  interpolate: (older: S, newer: S, ratio: number) => S
}

export interface NetChannel {
  send: (message: string) => void
  close: () => void
}
export interface NetEvents {
  open: () => void
  message: (message: string) => void
  close: () => void
}
/** connect 必须返回后才派发事件。握手和重连由客户端负责，适配器只收发文本帧。 */
export type NetConnector = (events: NetEvents) => NetChannel

/** 对战模拟采用固定 20 Hz 步进，历史回看上限 250 ms。 */
export const tickMs = 50
export const rewindTicks = 5
export const maxPending = 12
export const maxSeats = 4
export const maxRequest = 1024
export const maxResponse = 32768
export const roomPattern = /^[1-9]\d{5}$/
export const tokenPattern = /^[\w-]{24,96}$/
