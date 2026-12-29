/// <reference types="vite/client" />

declare module '@tarojs/components' {
  export * from '@weapp-vite/taro-compat/components'
}

declare module '@tarojs/taro' {
  export { default } from '@weapp-vite/taro-compat/taro'
  export * from '@weapp-vite/taro-compat/taro'
}
