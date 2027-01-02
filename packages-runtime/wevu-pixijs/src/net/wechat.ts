import type { NetConnector } from './wire'

/** 与微信 SocketTask 相交的最小接口，不将宿主类型依赖传递给游戏包。 */
export interface WechatNetSocket {
  readonly readyState?: number
  onOpen: (listener: () => void) => void
  onMessage: (listener: (event: { data: string | ArrayBuffer }) => void) => void
  onError: (listener: () => void) => void
  onClose: (listener: () => void) => void
  send: (options: { data: string, fail: () => void }) => void
  close: (options: { code: number }) => void
}

/** 每次重试创建新任务，二进制帧不进入文本协议；同一连接只报告一次关闭。 */
export function wechatConnector(open: (fail: () => void) => WechatNetSocket): NetConnector {
  return (events) => {
    let socket: WechatNetSocket
    let closed = false
    let opened = false
    function done() {
      if (closed) {
        return
      }
      closed = true
      events.close()
    }
    function release() {
      if (opened && (socket.readyState === undefined || socket.readyState === 1)) {
        opened = false
        socket.close({ code: 1000 })
      }
    }
    function close() {
      if (!closed) {
        done()
        release()
      }
    }
    function fail() {
      // 部分宿主会同步报告连接或发送失败，必须在当前 send/连接器返回之后再派发。
      void Promise.resolve().then(close)
    }
    socket = open(fail)
    socket.onOpen(() => {
      opened = true
      // 宿主可能不支持关闭 CONNECTING 任务。旧通道迟到的 open 只负责回收。
      if (closed) {
        release()
      }
      else {
        events.open()
      }
    })
    socket.onMessage(({ data }) => {
      if (!closed) {
        if (typeof data === 'string') {
          events.message(data)
        }
        else {
          close()
        }
      }
    })
    socket.onError(() => {
      // 连接已失败时宿主可能先通知 error 再派发 close，不能对已失效的任务再请求关闭。
      if (socket.readyState === 1) {
        close()
      }
      else {
        done()
      }
    })
    socket.onClose(done)
    return {
      send(data) {
        if (!closed) {
          socket.send({ data, fail })
        }
      },
      close,
    }
  }
}
