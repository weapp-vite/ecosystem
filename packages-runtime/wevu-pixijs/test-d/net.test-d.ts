import type { NetChannel, NetConnector, NetRules, NetSnapshot, WechatNetSocket } from '@wevu/pixijs/net'
import { createNetClient, createNetRooms, wechatConnector } from '@wevu/pixijs/net'
import { expectError, expectType } from 'tsd'

declare const socket: WechatNetSocket
declare const peer: NetChannel
declare const rules: NetRules<{ dx: number }, { position: number }>
const connector = wechatConnector(() => socket)
expectType<NetConnector>(connector)
const client = createNetClient(rules, connector)
expectType<NetSnapshot<{ position: number }> | undefined>(client.view())
expectType<boolean>(client.input({ dx: 1 }))
expectError(client.input({ position: 100 }))
expectError(client.join(123456))
const rooms = createNetRooms(rules, { roomCode: () => '345678', token: () => 'opaque_session_value_for_types' })
rooms.open(peer)
expectError(rooms.receive(peer, { type: 'leave' }))
expectError((client.id = 5))
