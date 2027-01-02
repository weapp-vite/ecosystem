import type { LocalSave, MiniGameStorage, SaveCloud, SaveSyncResult } from '@wevu/pixijs/save'
import { connectSaveCloud, createSaveSlots } from '@wevu/pixijs/save'
import { expectError, expectType } from 'tsd'

declare const storage: MiniGameStorage
declare const cloud: SaveCloud
const archive = createSaveSlots({ storage, slots: ['hero'], namespace: 'demo', version: 1, validate: JSON.parse })
expectType<LocalSave>(archive.read('hero'))
expectType<Promise<SaveSyncResult>>(archive.sync('hero', cloud))
expectType<Promise<SaveCloud>>(connectSaveCloud({ endpoint: 'https://example.org', token: 'x' }))
expectError(archive.save('hero', { xp: 5 }))
expectError((archive.read('hero').dirty = true))
expectError(cloud.write('hero', undefined, null))
