import type { Command, Fleet, Pilot, Point } from './match.ts'
import { createNetClient, roomPattern, tickMs, wechatConnector } from '@wevu/pixijs/net'
import { fleet, lockOn, match, target } from './match.ts'
import { trainingGround } from './training.ts'

export const defaultAddress = 'ws://127.0.0.1:18728/arena'
const errorText = {
  missing: '房间已关闭或号码不正确',
  full: '房间已满',
  expired: '席位已过期，请重新加入',
  invalid: '服务器与本机协议不匹配',
  busy: '房间服务繁忙',
  overload: '消息过多',
  timeout: '服务器未响应',
  transport: '连接失败，请检查服务地址与域名配置',
}
const phase = { idle: '未入场', connecting: '连接中', retrying: '正在重连', online: '已连接', failed: '无法连接' }

type Local = ReturnType<typeof trainingGround>
type Client = ReturnType<typeof createNetClient<Command, Pilot>>

/** 将会话与可观察 UI 数据分离，避免将恢复凭证和逐帧报文写入页面数据。 */
export function createSession() {
  let client: Client | undefined
  let local: Local | undefined
  let destination: Point | undefined
  let fireRequested = false
  let before = 0
  let clock = 0
  let frame: Fleet | undefined
  let elapsed = 0
  function leave() {
    if (local) {
      local.dispose()
    }
    else if (client) {
      client.leave()
      client.dispose()
    }
    client = undefined
    local = undefined
    frame = destination = undefined
    fireRequested = false
    before = clock = elapsed = 0
  }
  function start(kind: 'practice' | 'create' | 'join', address: string, code: string) {
    if (!local && client && client.status !== 'failed' && client.status !== 'idle') {
      throw new Error('请先离开当前房间，再切换对局。')
    }
    if (kind !== 'practice') {
      if (
        !/^wss:\/\/[a-z0-9.-]+(?::\d{1,5})?(?:\/[\w/.-]*)?$/i.test(address)
        && !/^ws:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}\/arena$/.test(address)
      ) {
        throw new Error('请输入 WSS 服务地址，明文仅允许本机调试。')
      }
      if (kind === 'join' && !roomPattern.test(code)) {
        throw new Error('请输入六位房间号。')
      }
    }
    leave()
    if (kind === 'practice') {
      local = trainingGround()
      client = local.client
    }
    else {
      client = createNetClient(
        match,
        wechatConnector(fail => wx.connectSocket({ url: address, timeout: 2000, fail })),
      )
      if (kind === 'create') {
        client.create()
      }
      else {
        client.join(code)
      }
    }
  }
  function submit(current: Client) {
    frame = current.view()
    if (current.status !== 'online' || !frame) {
      fireRequested = false
      return
    }
    const self = frame.players.find(p => p.id === current.id)?.state
    if (self?.intermission) {
      fireRequested = false
      destination = undefined
      return
    }
    if (self && (fireRequested || destination)) {
      const aim = destination ?? self
      const pulse = fireRequested ? lockOn(frame, current.id) : null
      if (current.input({ x: aim.x, y: aim.y, shot: pulse })) {
        fireRequested = false
        frame = current.view()
        if (Math.hypot(aim.x - self.x, aim.y - self.y) <= 5) {
          destination = undefined
        }
      }
    }
  }
  function update(now: number) {
    if (!client) {
      return
    }
    const delta = before ? Math.max(0, now - before) : 0
    before = now
    clock += delta
    elapsed += delta
    // 主机渲染变慢时，双方仍按相同固定步数提交输入。单次最多补四步，避免恢复时爆发发包。
    if (!local) {
      client.step(clock)
    }
    if (elapsed < tickMs) {
      frame = client.view()
      return
    }
    let budget = 4
    while (elapsed >= tickMs && budget-- > 0) {
      elapsed -= tickMs
      local?.step(clock - elapsed)
      submit(client)
    }
    elapsed %= tickMs
  }
  function report() {
    const me = frame?.players.find(p => p.id === client?.id)?.state
    const online = client?.status === 'online'
    const room = local ? '本机训练' : client?.room ? `房间 ${client.room}` : '星港大厅'
    const pilots = frame?.players ?? []
    const name = me ? fleet[me.slot] : ''
    const score = pilots.map(p => `${fleet[p.state.slot]} ${p.state.score}${p.online ? '' : ' · 离线'}`).join('    ')
    const champion = pilots
      .filter(p => p.state.score === target)
      .map(p => fleet[p.state.slot])
      .join(' / ')
    const hint
      = client?.error && client.status === 'failed'
        ? errorText[client.error]
        : champion
          ? `${champion} 获胜 · 即将开始下一局`
          : online && pilots.filter(p => p.online).length === 1
            ? '等待对手加入，房间号在左上方。'
            : ''
    return {
      room,
      name,
      score,
      hint,
      online,
      phase: phase[client?.status ?? 'idle'],
      stats: client ? `RTT ${Math.round(client.rtt)} ms · 待确认 ${client.pending} · 重连 ${client.reconnects}` : '',
      cooling: !!me?.cooldown || !!me?.intermission,
      lag: local?.lag ?? -1,
    }
  }
  return {
    start,
    update,
    report,
    leave,
    get frame() {
      return frame
    },
    get id() {
      return client?.id
    },
    get destination() {
      return destination
    },
    move(point: Point) {
      if (client?.status === 'online') {
        destination = point
      }
    },
    fire() {
      if (!client || !frame || client.status !== 'online') {
        return false
      }
      fireRequested = !!lockOn(frame, client.id)
      return fireRequested
    },
    interrupt() {
      client?.interrupt()
    },
    suspend() {
      destination = undefined
      fireRequested = false
      before = 0
      if (!local) {
        client?.interrupt()
      }
    },
    delay(ms: 0 | 100 | 200) {
      local?.setLag(ms)
    },
  }
}
