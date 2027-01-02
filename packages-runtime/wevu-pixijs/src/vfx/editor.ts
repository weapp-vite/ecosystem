import type { VfxGraph, VfxNode } from './material'
import type { VfxKey } from './motion'
import type { VfxLayer, VfxProject } from './project'
import { createVfxPlayer, readVfxProject } from './project'

interface Snapshot {
  project: VfxProject
  index: number
  frame: number
}

export type VfxPort = 'input' | 'a' | 'b' | 't'
export type VfxOutput = 'color' | 'opacity' | 'scale'
export type VfxSettings = Pick<VfxLayer, 'enabled' | 'shape' | 'blend' | 'name' | 'start' | 'end' | 'life' | 'burst'>

/** 连接端口由节点类型决定，输出引用使用节点编号而非图层内下标。 */
export function vfxPorts(node: VfxNode): readonly VfxPort[] {
  switch (node.kind) {
    case 'mix': return ['a', 'b', 't']
    case 'multiply':
    case 'add': return ['a', 'b']
    case 'sine':
    case 'invert': return ['input']
    default: return []
  }
}

/** 每次有效操作产生一个历史点，失败不改项目、播放头或重做栈；拖动预览由调用方在抬手时提交。 */
export function createVfxEditor(initial: unknown) {
  let player = createVfxPlayer(initial)
  let index = 0
  const undo: Snapshot[] = []
  const redo: Snapshot[] = []
  const layer = () => player.project.layers[index]!
  const frame = () => Math.round(player.frame.frame)
  const snapshot = (): Snapshot => ({ project: player.project, index, frame: player.frame.frame })
  function load(next: Snapshot) {
    const instance = createVfxPlayer(next.project)
    instance.seek(next.frame)
    player = instance
    index = next.index
  }
  function restore(from: Snapshot[], to: Snapshot[]) {
    const next = from.pop()
    if (!next) {
      return false
    }
    to.push(snapshot())
    load(next)
    return true
  }
  function commit(input: unknown, selected = index, at = frame()) {
    const project = readVfxProject(input)
    const previous = snapshot()
    load({ project, index: selected, frame: at })
    undo.push(previous)
    if (undo.length > 40) {
      undo.shift()
    }
    redo.length = 0
  }
  function patch(change: Partial<VfxLayer>, at?: number) {
    const layers = player.project.layers.slice()
    layers[index] = { ...layer(), ...change, id: layer().id }
    commit({ ...player.project, layers }, index, at)
  }
  function graph(material: VfxGraph) {
    patch({ material })
  }
  function putNode(node: VfxNode) {
    const material = layer().material
    const nodes = material.nodes.slice()
    const at = nodes.findIndex(candidate => candidate.id === node.id)
    if (at < 0) {
      nodes.push(node)
    }
    else {
      nodes[at] = node
    }
    graph({ ...material, nodes })
  }
  function key(change: Partial<Omit<VfxKey, 'frame'>> = {}) {
    const at = frame()
    const keys = layer().keys.filter(key => key.frame !== at)
    keys.push({ ...player.pose(index, at), ...change, frame: at })
    keys.sort((a, b) => a.frame - b.frame)
    patch({ keys })
  }
  return {
    get project() { return player.project },
    get index() { return index },
    get layer() { return layer() },
    get frame() { return frame() },
    get preview() { return player.frame },
    get playing() { return player.playing },
    get capacity() { return player.capacity },
    get canUndo() { return !!undo.length },
    get canRedo() { return !!redo.length },
    get keyed() { return layer().keys.some(k => k.frame === frame()) },
    get pose() { return player.pose(index, frame()) },
    select(next: number) {
      if (!Number.isInteger(next) || !player.project.layers[next]) {
        throw new RangeError('没有该发射器')
      }
      index = next
    },
    play() { player.play() },
    pause() { player.pause() },
    seek(at: number) {
      player.pause()
      return player.seek(Math.round(at))
    },
    advance: (seconds: number) => player.advance(seconds),
    undo: () => restore(undo, redo),
    redo: () => restore(redo, undo),
    importScene: (source: unknown) => commit(source, 0, 0),
    exportScene() {
      const json = JSON.stringify(player.project)
      if (json.length > 1048576) {
        throw new RangeError('特效项目过大')
      }
      return json
    },
    settings(change: Partial<Pick<VfxProject, 'loop' | 'fps' | 'lastFrame' | 'seed'>>) {
      commit({ ...player.project, ...change, layers: player.project.layers })
    },
    configure: (change: Partial<VfxSettings>) => patch(change),
    duplicate(id: string) {
      const layers = player.project.layers.slice()
      layers.splice(index + 1, 0, { ...layer(), id, name: `${layer().name.slice(0, 34)} 副本` })
      commit({ ...player.project, layers }, index + 1)
    },
    remove() {
      const layers = player.project.layers.slice()
      layers.splice(index, 1)
      commit({ ...player.project, layers }, Math.max(0, index - 1))
    },
    reorder(target: number) {
      const layers = player.project.layers.slice()
      if (!Number.isInteger(target) || !layers[target]) {
        throw new RangeError('无效的图层顺序')
      }
      if (target !== index) {
        layers.splice(index, 1)
        layers.splice(target, 0, layer())
        commit({ ...player.project, layers }, target)
      }
    },
    key,
    deleteKey() {
      const at = frame()
      if (!at || !layer().keys.some(k => k.frame === at)) {
        throw new Error('只能删除非零帧上的关键帧')
      }
      patch({ keys: layer().keys.filter(k => k.frame !== at) })
    },
    moveKey(to: number) {
      const at = frame()
      const original = layer().keys.find(k => k.frame === at)
      if (!original || !at || !Number.isInteger(to) || to <= 0 || to > player.project.lastFrame || layer().keys.some(k => k.frame === to)) {
        throw new RangeError('请选择非零关键帧和空白目标帧')
      }
      const keys = layer().keys.filter(k => k.frame !== at)
      keys.push({ ...original, frame: to })
      patch({ keys: keys.sort((a, b) => a.frame - b.frame) }, to)
    },
    putNode,
    removeNode(id: string) {
      const material = layer().material
      const nodes = material.nodes.filter(node => node.id !== id)
      if (nodes.length === material.nodes.length) {
        throw new Error('节点不存在')
      }
      graph({ ...material, nodes })
    },
    connect(source: string, target: string, port: VfxPort) {
      const node = layer().material.nodes.find(n => n.id === target)
      if (!node || !vfxPorts(node).includes(port)) {
        throw new Error('该节点没有此输入端口')
      }
      putNode({ ...node, [port]: source })
    },
    output(source: string, target: VfxOutput) {
      if (!['color', 'scale', 'opacity'].includes(target)) {
        throw new Error('输出端口不存在')
      }
      graph({ ...layer().material, [target]: source })
    },
  }
}

export type VfxEditor = ReturnType<typeof createVfxEditor>
