/** 同步场景钩子。只有栈顶接收更新；dispose 也要能回收 enter 中途失败的资源。 */
export interface Scene {
  enter?: () => void
  pause?: () => void
  resume?: () => void
  exit?: () => void
  update?: (seconds: number) => void
  dispose?: () => void
}

/**
 * push 先暂停栈顶再进入新场景；pop 依次退出、销毁栈顶，再恢复下层。
 * replace 先退出并销毁栈顶，再进入新场景，不唤醒中间层。dispose 自顶向下清栈。
 * 同一场景实例只进入一次。允许在 update 内切场，其他钩子不能重入管理器。
 * 切场失败时保留首个异常；未完成进入的场景只销毁，不退出。无法恢复的下层
 * 也会退出并销毁，直到恢复到可运行的场景或空栈。
 */
export function createSceneManager() {
  const stack: Scene[] = []
  const entered = new WeakSet<Scene>()
  let transitioning = false
  let updating = false
  let disposed = false

  function current(): Scene | undefined {
    return stack[stack.length - 1]
  }

  function checkActive() {
    if (disposed) {
      throw new Error('Scene manager is disposed')
    }
    if (transitioning) {
      throw new Error('Cannot re-enter a scene transition')
    }
  }

  function transition(action: 'push' | 'replace' | 'pop' | 'dispose', next?: Scene) {
    checkActive()
    if (next && entered.has(next)) {
      throw new Error('Scene has already entered this manager')
    }
    const previous = current()
    let failure: unknown

    function run(scene: Scene, hook: Exclude<keyof Scene, 'update'>) {
      try {
        scene[hook]?.()
        return true
      }
      catch (error) {
        failure ??= error ?? new Error(`Scene ${hook} failed`)
        return false
      }
    }

    function leave() {
      const scene = stack[stack.length - 1]
      run(scene, 'exit')
      run(scene, 'dispose')
      stack.pop()
    }

    transitioning = true
    try {
      if (action === 'dispose') {
        disposed = true
        while (stack.length) {
          leave()
        }
      }
      else if (previous) {
        if (action === 'push') {
          run(previous, 'pause')
        }
        else {
          leave()
        }
      }
      if (next && failure === undefined) {
        entered.add(next)
        stack.push(next)
        if (!run(next, 'enter')) {
          run(next, 'dispose')
          stack.pop()
        }
      }
      if (!next || failure !== undefined) {
        while (stack.length && !run(stack[stack.length - 1], 'resume')) {
          leave()
        }
      }
      if (failure !== undefined) {
        throw failure
      }
      return previous
    }
    finally {
      transitioning = false
    }
  }

  return {
    get current() { return current() },
    push(scene: Scene) {
      transition('push', scene)
    },
    replace(scene: Scene) {
      transition('replace', scene)
    },
    pop() {
      return transition('pop')
    },
    update(seconds: number) {
      checkActive()
      if (updating) {
        throw new Error('Cannot re-enter scene update')
      }
      if (!Number.isFinite(seconds) || seconds < 0) {
        throw new RangeError('Expected finite non-negative seconds')
      }
      updating = true
      try {
        current()?.update?.(seconds)
      }
      finally {
        updating = false
      }
    },
    dispose() {
      if (!disposed) {
        transition('dispose')
      }
    },
  }
}
