import process from 'node:process'
import { startArena } from './arenaServer.mjs'

const arena = await startArena()
console.log(`星港对战服 ${arena.url} · 每房最多 4 人 · 20 Hz`)
let stopping = false
async function stop() {
  if (!stopping) {
    stopping = true
    await arena.close()
  }
}
process.once('SIGINT', stop)
process.once('SIGTERM', stop)
