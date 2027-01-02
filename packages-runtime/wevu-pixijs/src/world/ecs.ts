export interface Entity<C extends object> {
  readonly id: string
  readonly components: Partial<C>
}

type Match<C extends object, K extends keyof C> = Entity<C> & {
  readonly components: Required<Pick<C, K>>
}

export interface EntityWorld<C extends object> {
  /** 每个存活实体的 ID 唯一。只复制组件表，组件值按引用保存。 */
  spawn: (id: string, components: Partial<C>) => Entity<C>
  get: (id: string) => Entity<C> | undefined
  remove: (id: string) => boolean
  /** 添加或替换组件；实体不存在时抛错。 */
  set: <K extends keyof C>(id: string, key: K, value: C[K]) => void
  unset: (id: string, key: keyof C) => boolean
  /** 按创建顺序遍历同时具备各组件的实体；undefined 视为缺失。 */
  query: <K extends keyof C = never>(...keys: K[]) => IterableIterator<Match<C, K>>
  /** 每次注册独立，按注册顺序执行。注销立即生效，新注册的系统从下一帧开始执行。 */
  addSystem: (system: (world: EntityWorld<C>, seconds: number) => void) => () => void
  update: (seconds: number) => void
  /** 移除全部实体，保留系统。 */
  clear: () => void
  /** 立即清空实体和系统，此后只允许查询和清理。 */
  dispose: () => void
}

/**
 * 每次调用都通过工厂创建独立的可变组件，可在工厂内调用另一个预制件。
 * 覆盖值按组件整体替换，不序列化或深复制函数、类实例等资源。
 */
export function createPrefab<C extends object>(factory: () => Partial<C>) {
  return (overrides?: Partial<C>): Partial<C> => {
    const components = factory()
    return overrides ? { ...components, ...overrides } : components
  }
}

function matches<C extends object, K extends keyof C>(entity: Entity<C>, keys: K[]): entity is Match<C, K> {
  for (const key of keys) {
    if (entity.components[key] === undefined) {
      return false
    }
  }
  return true
}

/**
 * 遍历开始后新增或同名重建的实体留给下次查询，移除与组件变动立即可见。
 * 系统可在帧内修改世界，但不能嵌套更新。系统抛错会中断本帧，不回滚已有修改。
 */
export function createEntityWorld<C extends object>(): EntityWorld<C> {
  const entities = new Map<string, { entity: Entity<C>, order: number }>()
  const systems = new Map<number, (world: EntityWorld<C>, seconds: number) => void>()
  let entityOrder = 0
  let systemOrder = 0
  let updating = false
  let disposed = false

  function checkActive() {
    if (disposed) {
      throw new Error('Entity world is disposed')
    }
  }

  const world: EntityWorld<C> = {
    spawn(id, components) {
      checkActive()
      if (!id.trim()) {
        throw new Error('Entity ID cannot be empty')
      }
      if (entities.has(id)) {
        throw new Error(`Duplicate entity ID: ${id}`)
      }
      // 无原型表让 constructor、__proto__ 等键与普通组件具有相同语义。
      const values: Partial<C> = Object.create(null)
      const entity = { id, components: Object.assign(values, components) }
      entities.set(id, { entity, order: ++entityOrder })
      return entity
    },
    get(id) {
      return entities.get(id)?.entity
    },
    remove(id) {
      return entities.delete(id)
    },
    set(id, key, value) {
      checkActive()
      const entry = entities.get(id)
      if (!entry) {
        throw new Error(`Unknown entity ID: ${id}`)
      }
      entry.entity.components[key] = value
    },
    unset(id, key) {
      const entry = entities.get(id)
      if (!entry || !(key in entry.entity.components)) {
        return false
      }
      return delete entry.entity.components[key]
    },
    * query<K extends keyof C = never>(...keys: K[]) {
      const last = entityOrder
      for (const { entity, order } of entities.values()) {
        if (order > last) {
          break
        }
        if (matches(entity, keys)) {
          yield entity
        }
      }
    },
    addSystem(system) {
      checkActive()
      const order = ++systemOrder
      systems.set(order, system)
      return () => {
        systems.delete(order)
      }
    },
    update(seconds) {
      checkActive()
      if (updating) {
        throw new Error('Cannot re-enter entity world update')
      }
      if (!Number.isFinite(seconds) || seconds < 0) {
        throw new RangeError('Expected finite non-negative seconds')
      }
      updating = true
      const last = systemOrder
      try {
        for (const [order, system] of systems) {
          if (order > last) {
            break
          }
          system(world, seconds)
        }
      }
      finally {
        updating = false
      }
    },
    clear() {
      entities.clear()
    },
    dispose() {
      disposed = true
      entities.clear()
      systems.clear()
    },
  }
  return world
}
