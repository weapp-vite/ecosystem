// 仅供构建器按需引入，共享各子入口反复使用的数值操作。
export const { isFinite, isInteger, isSafeInteger } = Number
export const { min, hypot, round, fround } = Math
