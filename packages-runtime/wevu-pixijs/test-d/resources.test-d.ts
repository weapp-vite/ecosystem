import type { ResourceManifest, ResourceReport, ResourceSource } from '@wevu/pixijs/resources'
import type { MiniGameStorage } from '@wevu/pixijs/save'
import { createResourceManager, createResourceSource, readResourceManifest } from '@wevu/pixijs/resources'
import { expectError, expectType } from 'tsd'

declare const storage: MiniGameStorage
const source = createResourceSource({ origin: 'https://example.org', channel: 'sky' })
expectType<ResourceSource>(source)
const pack = readResourceManifest({})
expectType<ResourceManifest>(pack)
const manager = createResourceManager({ storage, namespace: 'scene', maxBytes: 1000, decode: view => view.bytes('moon') })
expectType<Promise<ResourceReport>>(manager.preload(source, ['moon']))
expectType<Promise<ResourceReport>>(manager.update(source, { expected: pack }))
expectType<Uint8Array | undefined>(manager.current)
expectError(manager.update('night'))
expectError(manager.preload(source, [1]))
expectError((pack.version = 7))
