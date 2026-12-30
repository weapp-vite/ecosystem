/// <reference types="vite/client" />

/* eslint-disable perfectionist/sort-exports -- 不同 declare module 块内各自维护独立模块导出 */
declare module '@tarojs/components' {
  export * from '@weapp-vite/compat/taro/components'
}

declare module '@tarojs/taro' {
  export { default } from '@weapp-vite/compat/taro'
  export * from '@weapp-vite/compat/taro'
}
/* eslint-enable perfectionist/sort-exports */
