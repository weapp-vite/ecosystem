export interface RuntimeCacheOptions<T> {
  budgetBytes: number
  /** 从最后一次解除固定开始计时；不设置则只按预算回收。 */
  idleMs?: number
  now?: () => number
  /** 释放底层资源，例如 gl.deleteBuffer。不得重入本缓存。 */
  dispose: (value: T) => void
}

/** 每次 acquire 都返回独立租约。释放或作用域销毁后不可继续读取资源。 */
export interface RuntimeLease<T> {
  readonly value: T
  release: () => void
}

interface Entry<T> {
  owner: Map<string, Entry<T>>
  key: string
  value: T | undefined
  bytes: number
  pins: number
  idleSince: number
}

function checkBytes(bytes: number) {
  if (!Number.isSafeInteger(bytes) || bytes < 0) {
    throw new RangeError('Expected a non-negative byte count')
  }
}

/**
 * 同一个 GPU 上下文共用一个预算，每个 scope 独立命名。同键再次获取只增加固定次数。
 * 缩减预算不抢占在用资源；超额期间最后一份租约释放即触发回收。销毁作用域或整个
 * 缓存则强制失效所有相关租约。字节数由调用方按实际分配的纹理或缓冲区大小提供。
 */
export function createRuntimeCache<T extends object>(options: RuntimeCacheOptions<T>) {
  const { now = Date.now, idleMs = Infinity, dispose } = options
  let budgetBytes = options.budgetBytes
  checkBytes(budgetBytes)
  if (!(idleMs >= 0)) {
    throw new RangeError('Expected a non-negative idle lifetime')
  }
  const entries = new Set<Entry<T>>()
  const idle = new Set<Entry<T>>()
  let bytes = 0
  let pinnedBytes = 0
  let peakBytes = 0
  let hits = 0
  let misses = 0
  let denied = 0
  let evicted = 0
  let expired = 0
  let disposed = 0
  let closed = false
  let busy = false

  function checkAccess() {
    if (busy) {
      throw new Error('Resource callbacks cannot re-enter the cache')
    }
  }

  // 先解除索引，再调用宿主析构。即便单个析构抛错，也要关闭同一批的其他资源。
  function prune(items: Iterable<Entry<T>>, target?: number) {
    let failure: unknown
    const time = target !== undefined && idleMs !== Infinity ? now() : 0
    for (const item of items) {
      if (target !== undefined) {
        if (time - item.idleSince >= idleMs) {
          expired++
        }
        else if (bytes > target) {
          evicted++
        }
        else {
          break
        }
      }
      entries.delete(item)
      idle.delete(item)
      item.owner.delete(item.key)
      bytes -= item.bytes
      if (item.pins) {
        pinnedBytes -= item.bytes
      }
      const value = item.value!
      item.value = undefined
      busy = true
      try {
        dispose(value)
        disposed++
      }
      catch (error) {
        failure ??= error ?? new Error('Resource disposal failed')
      }
      finally {
        busy = false
      }
    }
    if (failure !== undefined) {
      throw failure
    }
  }

  function pin(item: Entry<T>): RuntimeLease<T> {
    if (!item.pins++) {
      idle.delete(item)
      pinnedBytes += item.bytes
    }
    let active = true
    return {
      get value() {
        if (!active || item.value === undefined) {
          throw new Error('Expired resource lease')
        }
        return item.value
      },
      release() {
        if (!active || item.value === undefined) {
          return
        }
        checkAccess()
        active = false
        if (!--item.pins) {
          pinnedBytes -= item.bytes
          item.idleSince = idleMs === Infinity ? 0 : now()
          idle.add(item)
          if (bytes > budgetBytes || !idleMs) {
            prune(idle, budgetBytes)
          }
        }
      },
    }
  }

  function scope() {
    checkAccess()
    if (closed) {
      throw new Error('Cache is closed')
    }
    const owner = new Map<string, Entry<T>>()
    let destroyed = false
    return {
      /** 预算不足且无法驱逐时返回 undefined，不调用工厂；工厂不得重入本缓存。 */
      acquire(key: string, size: number, create: () => T): RuntimeLease<T> | undefined {
        checkAccess()
        if (closed || destroyed) {
          throw new Error('Resource scope is closed')
        }
        checkBytes(size)
        if (!size) {
          throw new RangeError('Resource size must be positive')
        }
        if (idleMs !== Infinity && idle.size) {
          prune(idle, budgetBytes)
        }
        const cached = owner.get(key)
        if (cached) {
          if (size !== cached.bytes) {
            throw new Error('Resource size changed for the same key')
          }
          hits++
          return pin(cached)
        }
        misses++
        if (size > budgetBytes - pinnedBytes) {
          denied++
          return undefined
        }
        if (bytes > budgetBytes - size) {
          prune(idle, budgetBytes - size)
        }
        busy = true
        let value: T
        try {
          value = create()
        }
        finally {
          busy = false
        }
        const item = { owner, key, bytes: size, value, pins: 0, idleSince: 0 }
        owner.set(key, item)
        entries.add(item)
        bytes += size
        peakBytes = Math.max(peakBytes, bytes)
        return pin(item)
      },
      dispose() {
        checkAccess()
        destroyed = true
        prune(owner.values())
      },
    }
  }

  return {
    scope,
    /** 在帧尾或页面隐藏时主动清扫；传入新预算后同时进行 LRU 回收。 */
    trim(nextBudget = budgetBytes) {
      checkAccess()
      checkBytes(nextBudget)
      budgetBytes = nextBudget
      prune(idle, budgetBytes)
    },
    stats() {
      return {
        budgetBytes,
        bytes,
        pinnedBytes,
        peakBytes,
        overBudgetBytes: Math.max(0, bytes - budgetBytes),
        count: entries.size,
        idle: idle.size,
        hits,
        misses,
        denied,
        evicted,
        expired,
        disposed,
      }
    },
    dispose() {
      checkAccess()
      closed = true
      prune(entries)
    },
  }
}
