/** 校验解压尺寸和过滤器约束，所有传给 WASM 的长度均受限。 */
export function meshoptLayout(count: number, stride: number, mode: string, filter: string) {
  const length = count * stride
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(stride) || stride < 1 || length > 64 * 1024 * 1024) {
    throw new RangeError('Invalid meshopt size')
  }
  const vertex = mode === 'ATTRIBUTES'
  const indices = (mode === 'INDICES' || (mode === 'TRIANGLES' && count % 3 === 0)) && (stride === 2 || stride === 4)
  if (vertex ? stride % 4 !== 0 || stride > 256 : !indices) {
    throw new TypeError('Invalid meshopt mode')
  }
  if (filter !== 'NONE' && !(vertex && (filter === 'EXPONENTIAL' || (filter === 'QUATERNION' && stride === 8)
    || ((filter === 'OCTAHEDRAL' || filter === 'COLOR') && (stride === 4 || stride === 8))))) {
    throw new TypeError('Invalid meshopt filter')
  }
  return length
}
