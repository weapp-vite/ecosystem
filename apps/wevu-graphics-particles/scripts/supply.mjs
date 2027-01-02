import { Buffer } from 'node:buffer'
import { readFileSync } from 'node:fs'
import process from 'node:process'
import { createResourceServer, readResourcePack } from './resourceServer.mjs'

/** 默认演示频道与前三版共用船体，仅替换天空和航线。 */
export function beaconRelease() {
  const assets = JSON.parse(readFileSync(new URL('../benchmark/beacon/ports.json', import.meta.url), 'utf8'))
  const ship = assets.packs[0].entries.find(entry => entry.id === 'ship')
  const sky = {
    name: '琉璃海',
    night: true,
    colors: [
      '#08253B',
      '#096575',
      '#83E9AC',
      '#FFFDE7',
      '#3A918A',
      '#226975',
      '#0F4049',
      '#07998C',
      '#096675',
      '#092F48',
      '#9EFFC3',
      '#FFA553',
    ],
  }
  return {
    version: 4,
    entries: [
      { id: 'sky', kind: 'json', data: Buffer.from(JSON.stringify(sky)) },
      { id: 'ship', kind: 'binary', data: Buffer.from(assets.blobs[ship.sha256]) },
      { id: 'course', kind: 'json', data: Buffer.from('[2,0,1,0,2]') },
    ],
  }
}
if (import.meta.main) {
  const [, , directory, version] = process.argv
  const beacon = directory ? readResourcePack(directory, Number(version)) : beaconRelease()
  const server = createResourceServer({ beacon })
  server.listen(Number(process.env.PORT ?? 8788), '127.0.0.1', () => {
    process.stdout.write(`资源服务 http://127.0.0.1:${server.address().port} · beacon v${beacon.version}\n`)
  })
}
