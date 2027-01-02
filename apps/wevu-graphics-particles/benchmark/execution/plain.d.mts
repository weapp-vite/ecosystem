/** Binaryen 从基准内核生成的静态 JS，与数值实验使用相同的内存与入口协议。 */
export const memory: { buffer: ArrayBuffer }
export function abi(): number
export function init(count: number): number
export function state(): number
export function poses(start: number): number
export function stats(): number
export function sequentialStats(): number
export function setSequential(enabled: number): void
export function stepDriven(dt: number, iterations: number, x: number, y: number, z: number): number
export function measureDepths(): number
export function depths(): number
