export type Json = Record<string, unknown>

export function object(value: unknown): Json {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Expected a JSON object')
  }
  return value as Json
}

export function list(value: unknown): Json[] {
  if (value === undefined) {
    return []
  }
  if (!Array.isArray(value)) {
    throw new TypeError('Expected a JSON array')
  }
  for (const item of value) {
    object(item)
  }
  return value
}

export function name(value: unknown): string {
  if (typeof value !== 'string' || !value) {
    throw new TypeError('Expected a nonempty name')
  }
  return value
}

export function num(value: unknown, fallback?: number): number {
  if (value === undefined && fallback !== undefined) {
    return fallback
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new RangeError('Expected a finite number')
  }
  return value
}

export function integer(value: unknown, min = 0): number {
  const n = num(value)
  if (n < min || !Number.isSafeInteger(n)) {
    throw new RangeError(`Expected an integer >= ${min}`)
  }
  return n
}

export function named(value: unknown): Map<string, Json> {
  const index = new Map<string, Json>()
  for (const item of list(value)) {
    const key = name(item.name)
    if (index.has(key)) {
      throw new RangeError(`Duplicate name: ${key}`)
    }
    index.set(key, item)
  }
  return index
}

export function required<T>(index: Map<string, T>, key: unknown): T {
  const item = index.get(name(key))
  if (item === undefined) {
    throw new RangeError(`Unknown reference: ${key}`)
  }
  return item
}
