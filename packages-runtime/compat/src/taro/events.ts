/**
 * @description 事件名称类型，支持字符串（可空格分隔多个事件名）或 Symbol。
 */
export type EventName = string | symbol

/**
 * @description 事件监听器函数类型。
 */
export type EventListener = (...args: any[]) => void

interface EventRecord {
  listener: EventListener
  originalListener: EventListener
  context?: unknown
}

function splitEventNames(eventName: EventName): EventName[] {
  if (typeof eventName === 'string') {
    return eventName
      .split(/\s+/)
      .map(name => name.trim())
      .filter(Boolean)
  }
  return [eventName]
}

/**
 * @description 轻量级事件总线实现，兼容 Taro `Events` 接口（`on`/`once`/`off`/`trigger`）。
 */
export class Events {
  private readonly listeners = new Map<EventName, EventRecord[]>()

  /**
   * @description 监听指定事件。
   */
  on(eventName: EventName, listener: EventListener, context?: unknown): this {
    if (typeof listener !== 'function') {
      return this
    }

    for (const name of splitEventNames(eventName)) {
      const list = this.listeners.get(name) ?? []
      list.push({
        listener,
        originalListener: listener,
        context,
      })
      this.listeners.set(name, list)
    }

    return this
  }

  /**
   * @description 监听指定事件一次，触发后自动移除。
   */
  once(eventName: EventName, listener: EventListener, context?: unknown): this {
    if (typeof listener !== 'function') {
      return this
    }

    for (const name of splitEventNames(eventName)) {
      const onceWrapper: EventListener = (...args: unknown[]) => {
        this.off(name, listener, context)
        listener.apply(context, args)
      }
      const list = this.listeners.get(name) ?? []
      list.push({
        listener: onceWrapper,
        originalListener: listener,
        context,
      })
      this.listeners.set(name, list)
    }

    return this
  }

  /**
   * @description 取消事件监听；不传参数时清空全部监听器。
   */
  off(eventName?: EventName, listener?: EventListener, context?: unknown): this {
    if (eventName === undefined) {
      this.listeners.clear()
      return this
    }

    for (const name of splitEventNames(eventName)) {
      if (listener === undefined && context === undefined) {
        this.listeners.delete(name)
        continue
      }

      const list = this.listeners.get(name)
      if (!list) {
        continue
      }

      const nextList = list.filter((record) => {
        const listenerMatched = listener === undefined
          || record.listener === listener
          || record.originalListener === listener
        const contextMatched = context === undefined || record.context === context
        return !(listenerMatched && contextMatched)
      })

      if (nextList.length > 0) {
        this.listeners.set(name, nextList)
      }
      else {
        this.listeners.delete(name)
      }
    }

    return this
  }

  /**
   * @description 触发指定事件，返回是否命中了至少一个监听器。
   */
  trigger(eventName: EventName, ...args: unknown[]): boolean {
    let invoked = false

    for (const name of splitEventNames(eventName)) {
      const list = this.listeners.get(name)
      if (!list || list.length === 0) {
        continue
      }

      const snapshot = list.slice()
      for (const record of snapshot) {
        record.listener.apply(record.context, args)
        invoked = true
      }
    }

    return invoked
  }
}

/**
 * @description 全局单例事件中心，兼容 `Taro.eventCenter`。
 */
export const eventCenter = new Events()
