import type { DebugContact, DebugNode } from '@wevu/pixijs/devtools'
import {
  createContactMonitor,
  createDebugClock,
  createResourceMonitor,
  createSceneInspector,
  inspectRigidBody,
} from '@wevu/pixijs/devtools'
import { createRigidWorld2D } from '@wevu/pixijs/physics'
import { expectError, expectType } from 'tsd'

const watch = createContactMonitor()
const world = createRigidWorld2D({ onContact: watch.onContact })
const body = world.add({ shape: 'circle', x: 10, y: 20, radius: 3 })
const item = inspectRigidBody(world, body, { id: 'ball', label: '球' })
expectType<DebugNode>(item)
const tree = createSceneInspector([item])
expectType<string | undefined>(tree.pick(10, 20))
expectType<boolean>(tree.undo())
expectType<DebugContact[]>(watch.recent())
const timer = createDebugClock({ update: world.advance, draw: () => tree.fields() })
expectType<number>(timer.stats().p99)
expectType<string>(timer.exportTrace())
expectType<number>(createResourceMonitor().sample().bytes)
expectError(tree.set('x', '3'))
expectError(timer.frame('16'))
expectError(watch.breakOn(1))
