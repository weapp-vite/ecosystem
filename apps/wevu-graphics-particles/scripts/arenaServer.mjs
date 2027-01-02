import { randomBytes, randomInt } from 'node:crypto'
import { createServer } from 'node:http'
import { createNetRooms, maxRequest, tickMs } from '@wevu/pixijs/net'
import { WebSocket, WebSocketServer } from 'ws'
import { match } from '../benchmark/arena/match.ts'

/** 默认只在本机开服，公网接入应在受信任的反代终止 TLS 并按来源限流。 */
export async function startArena(port = 18728) {
  const rooms = createNetRooms(match, {
    roomCode: () => String(randomInt(100000, 1000000)),
    token: () => randomBytes(24).toString('base64url'),
    maxRooms: 64,
  })
  const server = createServer((_req, res) => {
    res.writeHead(404)
    res.end()
  })
  const wss = new WebSocketServer({ noServer: true, maxPayload: maxRequest, perMessageDeflate: false })
  server.maxConnections = 256
  server.headersTimeout = 5000
  server.on('upgrade', (request, socket, head) => {
    const origin = request.headers.origin
    if (origin && !/^https?:\/\/(?:servicewechat\.com|127\.0\.0\.1|localhost)(?::\d+)?$/.test(origin)) {
      socket.destroy()
      return
    }
    if (request.url !== '/arena' || wss.clients.size >= 192) {
      socket.destroy()
      return
    }
    wss.handleUpgrade(request, socket, head, ws => wss.emit('connection', ws))
  })
  wss.on('connection', (ws) => {
    let closed = false
    let deadline = Date.now() + 6000
    let start = Date.now()
    let requests = 0
    const channel = {
      send(text) {
        if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 131072) {
          ws.terminate()
          return
        }
        ws.send(text)
      },
      close() {
        ws.close(1000)
      },
    }
    const watchdog = setInterval(() => {
      if (Date.now() >= deadline) {
        ws.terminate()
      }
    }, 1000)
    function detach() {
      if (closed) {
        return
      }
      closed = true
      clearInterval(watchdog)
      rooms.disconnect(channel)
    }
    ws.on('error', () => ws.terminate())
    ws.once('close', detach)
    ws.on('message', (message, binary) => {
      if (closed || ws.readyState !== WebSocket.OPEN) {
        return
      }
      const now = Date.now()
      if (now - start >= 1000) {
        start = now
        requests = 0
      }
      if (binary || ++requests > 80) {
        ws.terminate()
        return
      }
      deadline = now + 10000
      rooms.receive(channel, message.toString('utf8'))
    })
    rooms.open(channel)
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  const timer = setInterval(() => rooms.tick(), tickMs)
  return {
    url: `ws://127.0.0.1:${server.address().port}/arena`,
    get roomCount() {
      return rooms.roomCount
    },
    async close() {
      clearInterval(timer)
      rooms.dispose()
      for (const ws of wss.clients) {
        ws.terminate()
      }
      wss.close()
      await new Promise(resolve => server.close(resolve))
    },
  }
}
