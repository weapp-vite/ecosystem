import type { CSSProperties, Key, ReactNode, Ref } from 'react'

/**
 * 小程序事件目标节点信息。
 */
export interface TaroEventTarget {
  /** 节点 ID */
  id?: string
  /** 节点标签名 */
  tagName?: string
  /** 节点自定义 dataset */
  dataset?: Record<string, unknown>
  /** 节点偏移量 X */
  offsetLeft?: number
  /** 节点偏移量 Y */
  offsetTop?: number
  /** 其他扩展属性 */
  [key: string]: unknown
}

/**
 * Taro 基础事件对象结构，兼容微信小程序与 `@weapp-vite/react` 宿主事件协议。
 */
export interface BaseEventOrig<T = Record<string, unknown>> {
  /** 事件类型 */
  type: string
  /** 事件生成时的时间戳 */
  timeStamp?: number
  /** 触发事件的源组件 */
  target: TaroEventTarget
  /** 事件绑定的当前组件 */
  currentTarget: TaroEventTarget
  /** 事件携带的额外信息 */
  detail: T
  /** 阻止事件继续冒泡或捕获 */
  stopPropagation: () => void
  /** 阻止默认行为（可选兼容字段） */
  preventDefault?: () => void
  /** 底层宿主原始事件对象 */
  nativeEvent?: unknown
  /** 原始小程序事件对象（Taro 兼容字段） */
  mpEvent?: unknown
  /** 小程序 mark 数据 */
  mark?: Record<string, unknown>
}

/**
 * Taro 通用事件类型别名。
 */
export type CommonEvent<T = Record<string, unknown>> = BaseEventOrig<T>

/**
 * Taro 通用事件处理函数签名。
 */
export type CommonEventFunction<T = Record<string, unknown>> = (event: CommonEvent<T>) => unknown

/**
 * 触摸点坐标信息。
 */
export interface ITouch {
  /** 触摸点标识符 */
  identifier: number
  /** 距离文档左上角的横向距离 */
  pageX: number
  /** 距离文档左上角的纵向距离 */
  pageY: number
  /** 距离可视区左上角的横向距离 */
  clientX: number
  /** 距离可视区左上角的纵向距离 */
  clientY: number
  /** Canvas 内部横向坐标 */
  x?: number
  /** Canvas 内部纵向坐标 */
  y?: number
}

/**
 * Taro 触摸事件对象。
 */
export interface ITouchEvent<T = Record<string, unknown>> extends BaseEventOrig<T> {
  /** 当前停留在屏幕中的触摸点信息数组 */
  touches?: ITouch[]
  /** 当前变化的触摸点信息数组 */
  changedTouches?: ITouch[]
}

/**
 * Taro 样式属性，支持字符串或 React 样式对象。
 */
export type TaroStyle = CSSProperties | Record<string, string | number | null | undefined> | string

/**
 * Taro 通用组件基础属性。
 */
export interface StandardProps<T = unknown> {
  /** 组件唯一标识 */
  id?: string
  /** 组件样式类名 */
  className?: string
  /** 小程序原生样式类名（与 `className` 自动合并） */
  class?: string
  /** 内联样式 */
  style?: TaroStyle
  /** 是否隐藏组件 */
  hidden?: boolean
  /** 是否禁用组件 */
  disabled?: boolean
  /** 子节点 */
  children?: ReactNode
  /** React 列表 key */
  key?: Key
  /** React 19 ref 透传 */
  ref?: Ref<T>
  /** 是否阻止触摸穿透 */
  catchMove?: boolean
  /** 导出动画数据 */
  animation?: Record<string, unknown>
  /** 指定按下去的样式类 */
  hoverClass?: string
  /** 指定是否阻止本节点的祖先节点出现点击态 */
  hoverStopPropagation?: boolean
  /** 按住后多久出现点击态，单位毫秒 */
  hoverStartTime?: number
  /** 手指松开后点击态保留时间，单位毫秒 */
  hoverStayTime?: number
  /** 点击事件（映射至小程序 `onTap`） */
  onClick?: CommonEventFunction
  /** 点击捕获事件（映射至小程序 `onTapCapture`） */
  onClickCapture?: CommonEventFunction
  /** 原生点击事件 */
  onTap?: CommonEventFunction
  /** 原生点击捕获事件 */
  onTapCapture?: CommonEventFunction
  /** 长按事件 */
  onLongPress?: CommonEventFunction
  /** Taro 长按兼容别名（映射至 `onLongPress`） */
  onLongClick?: CommonEventFunction
  /** 手指触摸动作开始 */
  onTouchStart?: (event: ITouchEvent) => unknown
  /** 手指触摸后移动 */
  onTouchMove?: (event: ITouchEvent) => unknown
  /** 手指触摸动作结束 */
  onTouchEnd?: (event: ITouchEvent) => unknown
  /** 手指触摸动作被打断 */
  onTouchCancel?: (event: ITouchEvent) => unknown
  /** CSS 动画开始 */
  onAnimationStart?: CommonEventFunction
  /** CSS 动画一次迭代结束 */
  onAnimationIteration?: CommonEventFunction
  /** CSS 动画结束 */
  onAnimationEnd?: CommonEventFunction
  /** CSS 渐变结束 */
  onTransitionEnd?: CommonEventFunction
  /** 自定义 data-* 属性 */
  [key: `data-${string}`]: unknown
  /** 无障碍 aria-* 属性 */
  [key: `aria-${string}`]: unknown
}

/**
 * `View` 视图容器组件属性。
 */
export interface ViewProps extends StandardProps {}

/**
 * `Text` 文本组件属性。
 */
export interface TextProps extends StandardProps {
  /** 文本是否可选（已废弃，推荐使用 `userSelect`） */
  selectable?: boolean
  /** 文本是否可选 */
  userSelect?: boolean
  /** 显示连续空格 */
  space?: 'ensp' | 'emsp' | 'nbsp'
  /** 是否解码 */
  decode?: boolean
  /** 最大行数 */
  numberOfLines?: number
}

/**
 * `Button` 按钮组件属性。
 */
export interface ButtonProps extends StandardProps {
  /** 按钮的大小 */
  size?: 'default' | 'mini'
  /** 按钮的样式类型 */
  type?: 'primary' | 'default' | 'warn'
  /** 按钮是否镂空，背景色透明 */
  plain?: boolean
  /** 名称前是否带 loading 图标 */
  loading?: boolean
  /** 用于 `Form` 组件，点击分别会触发 `Form` 组件的 submit/reset 事件 */
  formType?: 'submit' | 'reset'
  /** 微信开放能力 */
  openType?:
    | 'contact'
    | 'share'
    | 'getPhoneNumber'
    | 'getRealtimePhoneNumber'
    | 'getUserInfo'
    | 'launchApp'
    | 'openSetting'
    | 'feedback'
    | 'chooseAvatar'
    | 'agreePrivacyAuthorization'
    | (string & {})
  /** 指定返回用户信息的语言 */
  lang?: 'en' | 'zh_CN' | 'zh_TW'
  /** 会话来源 */
  sessionFrom?: string
  /** 会话内消息卡片标题 */
  sendMessageTitle?: string
  /** 会话内消息卡片点击跳转小程序路径 */
  sendMessagePath?: string
  /** 会话内消息卡片图片 */
  sendMessageImg?: string
  /** 是否显示会话内消息卡片 */
  showMessageCard?: boolean
  /** 打开 APP 时向 APP 传递的参数 */
  appParameter?: string
  /** 获取用户信息回调 */
  onGetUserInfo?: CommonEventFunction
  /** 客服消息回调 */
  onContact?: CommonEventFunction
  /** 获取用户手机号回调 */
  onGetPhoneNumber?: CommonEventFunction
  /** 开放能力发生错误时触发 */
  onError?: CommonEventFunction
  /** 打开授权设置页后回调 */
  onOpenSetting?: CommonEventFunction
  /** 打开 APP 成功回调 */
  onLaunchApp?: CommonEventFunction
  /** 获取用户头像回调 */
  onChooseAvatar?: CommonEventFunction
  /** 用户同意隐私协议事件回调 */
  onAgreePrivacyAuthorization?: CommonEventFunction
}

/**
 * `Input` 单行输入框组件属性。
 */
export interface InputProps extends StandardProps {
  /** 输入框的当前值 */
  value?: string | number
  /** 输入框默认初始值 */
  defaultValue?: string | number
  /** 输入框类型 */
  type?: 'text' | 'number' | 'idcard' | 'digit' | 'safe-password' | 'nickname'
  /** 是否是密码类型 */
  password?: boolean
  /** 输入框为空时占位符 */
  placeholder?: string
  /** 指定 placeholder 的样式 */
  placeholderStyle?: string
  /** 指定 placeholder 的样式类 */
  placeholderClass?: string
  /** 最大输入长度，设置为 -1 时不限制 */
  maxlength?: number
  /** React 风格最大输入长度别名，自动映射至 `maxlength` */
  maxLength?: number
  /** 指定光标与键盘的距离 */
  cursorSpacing?: number
  /** 自动聚焦，拉起键盘 */
  autoFocus?: boolean
  /** 获取焦点 */
  focus?: boolean
  /** 设置键盘右下角按钮的文字 */
  confirmType?: 'send' | 'search' | 'next' | 'go' | 'done'
  /** 点击键盘右下角按钮时是否保持键盘不收起 */
  confirmHold?: boolean
  /** 指定 focus 时的光标位置 */
  cursor?: number
  /** 光标起始位置 */
  selectionStart?: number
  /** 光标结束位置 */
  selectionEnd?: number
  /** 键盘弹起时，是否自动上推页面 */
  adjustPosition?: boolean
  /** focus 时，点击页面的时候不收起键盘 */
  holdKeyboard?: boolean
  /** 强制 input 处于同层状态 */
  alwaysEmbed?: boolean
  /** 表单字段名 */
  name?: string
  /** 键盘输入时触发 */
  onInput?: CommonEventFunction<{ value: string, cursor?: number, keyCode?: number }>
  /** 输入值变更时触发 */
  onChange?: CommonEventFunction<{ value: string }>
  /** 输入框聚焦时触发 */
  onFocus?: CommonEventFunction<{ value: string, height?: number }>
  /** 输入框失去焦点时触发 */
  onBlur?: CommonEventFunction<{ value: string, cursor?: number }>
  /** 点击完成按钮时触发 */
  onConfirm?: CommonEventFunction<{ value: string }>
  /** 键盘高度发生变化时触发 */
  onKeyboardHeightChange?: CommonEventFunction<{ height: number, duration: number }>
}

/**
 * `Textarea` 多行输入框组件属性。
 */
export interface TextareaProps extends StandardProps {
  /** 输入框的当前值 */
  value?: string
  /** 输入框默认初始值 */
  defaultValue?: string
  /** 输入框为空时占位符 */
  placeholder?: string
  /** 指定 placeholder 的样式 */
  placeholderStyle?: string
  /** 指定 placeholder 的样式类 */
  placeholderClass?: string
  /** 最大输入长度，设置为 -1 时不限制 */
  maxlength?: number
  /** React 风格最大输入长度别名，自动映射至 `maxlength` */
  maxLength?: number
  /** 自动聚焦，拉起键盘 */
  autoFocus?: boolean
  /** 获取焦点 */
  focus?: boolean
  /** 是否自动增高 */
  autoHeight?: boolean
  /** 如果 textarea 是在一个 `position:fixed` 的区域，需要显式指定属性 fixed 为 true */
  fixed?: boolean
  /** 指定光标与键盘的距离 */
  cursorSpacing?: number
  /** 指定 focus 时的光标位置 */
  cursor?: number
  /** 是否显示键盘上方带有“完成”按钮那一栏 */
  showConfirmBar?: boolean
  /** 光标起始位置 */
  selectionStart?: number
  /** 光标结束位置 */
  selectionEnd?: number
  /** 键盘弹起时，是否自动上推页面 */
  adjustPosition?: boolean
  /** focus 时，点击页面的时候不收起键盘 */
  holdKeyboard?: boolean
  /** 是否去掉 iOS 下的默认内边距 */
  disableDefaultPadding?: boolean
  /** 设置键盘右下角按钮的文字 */
  confirmType?: 'send' | 'search' | 'next' | 'go' | 'done' | 'return'
  /** 点击键盘右下角按钮时是否保持键盘不收起 */
  confirmHold?: boolean
  /** 表单字段名 */
  name?: string
  /** 输入框聚焦时触发 */
  onFocus?: CommonEventFunction<{ value: string, height?: number }>
  /** 输入框失去焦点时触发 */
  onBlur?: CommonEventFunction<{ value: string, cursor?: number }>
  /** 输入框行数变化时调用 */
  onLineChange?: CommonEventFunction<{ height: number, heightRpx: number, lineCount: number }>
  /** 键盘输入时触发 */
  onInput?: CommonEventFunction<{ value: string, cursor?: number, keyCode?: number }>
  /** 输入值变更时触发 */
  onChange?: CommonEventFunction<{ value: string }>
  /** 点击完成按钮时触发 */
  onConfirm?: CommonEventFunction<{ value: string }>
  /** 键盘高度发生变化时触发 */
  onKeyboardHeightChange?: CommonEventFunction<{ height: number, duration: number }>
}

/**
 * `Image` 图片组件属性。
 */
export interface ImageProps extends StandardProps {
  /** 图片资源地址 */
  src: string
  /** 图片裁剪、缩放的模式 */
  mode?:
    | 'scaleToFill'
    | 'aspectFit'
    | 'aspectFill'
    | 'widthFix'
    | 'heightFix'
    | 'top'
    | 'bottom'
    | 'center'
    | 'left'
    | 'right'
    | 'top left'
    | 'top right'
    | 'bottom left'
    | 'bottom right'
  /** 默认不解析 webP 格式，只支持网络资源 */
  webp?: boolean
  /** 图片懒加载 */
  lazyLoad?: boolean
  /** 开启长按图片显示识别小程序码菜单 */
  showMenuByLongpress?: boolean
  /** 图片显示动画效果 */
  fadeIn?: boolean
  /** 支持 SVG */
  svg?: boolean
  /** 当错误发生时触发 */
  onError?: CommonEventFunction<{ errMsg: string }>
  /** 当图片载入完毕时触发 */
  onLoad?: CommonEventFunction<{ width: number, height: number }>
}

/**
 * `ScrollView` 可滚动视图区域组件属性。
 */
export interface ScrollViewProps extends StandardProps {
  /** 允许横向滚动 */
  scrollX?: boolean
  /** 允许纵向滚动 */
  scrollY?: boolean
  /** 距顶部/左边多远时触发 scrolltoupper 事件 */
  upperThreshold?: number | string
  /** 距底部/右边多远时触发 scrolltolower 事件 */
  lowerThreshold?: number | string
  /** 设置竖向滚动条位置 */
  scrollTop?: number | string
  /** 设置横向滚动条位置 */
  scrollLeft?: number | string
  /** 值应为某子元素 id */
  scrollIntoView?: string
  /** 在设置滚动条位置时使用动画过渡 */
  scrollWithAnimation?: boolean
  /** iOS 点击顶部状态栏、安卓双击标题栏时，滚动条返回顶部 */
  enableBackToTop?: boolean
  /** 启用 flexbox 布局 */
  enableFlex?: boolean
  /** 开启 scroll anchoring 特性 */
  scrollAnchoring?: boolean
  /** 开启自定义下拉刷新 */
  refresherEnabled?: boolean
  /** 设置自定义下拉刷新阈值 */
  refresherThreshold?: number
  /** 设置自定义下拉刷新默认样式 */
  refresherDefaultStyle?: 'black' | 'white' | 'none'
  /** 设置自定义下拉刷新区域背景颜色 */
  refresherBackground?: string
  /** 设置当前下拉刷新状态 */
  refresherTriggered?: boolean
  /** 启用 scroll-view 增强特性 */
  enhanced?: boolean
  /** iOS 下 scroll-view 边界弹性控制 */
  bounces?: boolean
  /** 滚动条显隐控制 */
  showScrollbar?: boolean
  /** 分页滑动效果 */
  pagingEnabled?: boolean
  /** 滑动减速速率控制 */
  fastDeceleration?: boolean
  /** 滚动到顶部/左边时触发 */
  onScrollToUpper?: CommonEventFunction<{ direction: 'top' | 'left' }>
  /** 滚动到底部/右边时触发 */
  onScrollToLower?: CommonEventFunction<{ direction: 'bottom' | 'right' }>
  /** 滚动时触发 */
  onScroll?: CommonEventFunction<{
    scrollLeft: number
    scrollTop: number
    scrollHeight: number
    scrollWidth: number
    deltaX?: number
    deltaY?: number
  }>
  /** 自定义下拉刷新控件被下拉 */
  onRefresherPulling?: CommonEventFunction
  /** 自定义下拉刷新被触发 */
  onRefresherRefresh?: CommonEventFunction
  /** 自定义下拉刷新被复位 */
  onRefresherRestore?: CommonEventFunction
  /** 自定义下拉刷新被中止 */
  onRefresherAbort?: CommonEventFunction
}

/**
 * `Swiper` 滑块视图容器组件属性。
 */
export interface SwiperProps extends StandardProps {
  /** 是否显示面板指示点 */
  indicatorDots?: boolean
  /** 指示点颜色 */
  indicatorColor?: string
  /** 当前选中的指示点颜色 */
  indicatorActiveColor?: string
  /** 是否自动切换 */
  autoplay?: boolean
  /** 当前所在滑块的 index */
  current?: number
  /** 自动切换时间间隔 */
  interval?: number
  /** 滑动动画时长 */
  duration?: number
  /** 是否采用衔接滑动 */
  circular?: boolean
  /** 滑动方向是否为纵向 */
  vertical?: boolean
  /** 前边距，可用于露出前一项的一小部分 */
  previousMargin?: string
  /** 后边距，可用于露出后一项的一小部分 */
  nextMargin?: string
  /** 当 swiper-item 的个数大于等于 2，关闭 circular 并且开启 previous-margin 或 next-margin 的时候，可以指定这个边距是否应用到第一个、最后一个元素 */
  snapToEdge?: boolean
  /** 同时显示的滑块数量 */
  displayMultipleItems?: number
  /** 是否跳过未显示的滑块布局 */
  skipHiddenItemLayout?: boolean
  /** 指定 swiper 切换缓动动画类型 */
  easingFunction?: 'default' | 'linear' | 'easeInCubic' | 'easeOutCubic' | 'easeInOutCubic'
  /** current 改变时会触发 change 事件 */
  onChange?: CommonEventFunction<{ current: number, currentItemId?: string, source?: string }>
  /** swiper-item 的位置发生改变时会触发 transition 事件 */
  onTransition?: CommonEventFunction<{ dx: number, dy: number }>
  /** 动画结束时会触发 animationfinish 事件 */
  onAnimationFinish?: CommonEventFunction<{ current: number, currentItemId?: string, source?: string }>
}

/**
 * `SwiperItem` 滑块项组件属性。
 */
export interface SwiperItemProps extends StandardProps {
  /** 该 swiper-item 的标识符 */
  itemId?: string
  /** 是否跳过未显示的滑块布局 */
  skipHiddenItemLayout?: boolean
}

/**
 * `Navigator` 页面链接组件属性。
 */
export interface NavigatorProps extends StandardProps {
  /** 在哪个目标上发生跳转 */
  target?: 'self' | 'miniProgram'
  /** 当前小程序内的跳转链接 */
  url?: string
  /** 跳转方式 */
  openType?: 'navigate' | 'redirect' | 'switchTab' | 'reLaunch' | 'navigateBack' | 'exit'
  /** 当 open-type 为 `navigateBack` 时有效，表示回退的层数 */
  delta?: number
  /** 当 `target="miniProgram"` 时有效，要打开的小程序 appId */
  appId?: string
  /** 当 `target="miniProgram"` 时有效，打开的页面路径 */
  path?: string
  /** 当 `target="miniProgram"` 时有效，需要传递给目标小程序的数据 */
  extraData?: Record<string, unknown>
  /** 当 `target="miniProgram"` 时有效，要打开的小程序版本 */
  version?: 'develop' | 'trial' | 'release'
  /** 跳转成功回调 */
  onSuccess?: CommonEventFunction
  /** 跳转失败回调 */
  onFail?: CommonEventFunction
  /** 跳转完成回调 */
  onComplete?: CommonEventFunction
}

/**
 * `Form` 表单组件属性。
 */
export interface FormProps extends StandardProps {
  /** 是否返回 formId 用于发送模板消息 */
  reportSubmit?: boolean
  /** 等待一段时间（毫秒数）以确认 formId 是否生效 */
  reportSubmitTimeout?: number
  /** 携带 form 中的数据触发 submit 事件 */
  onSubmit?: CommonEventFunction<{ value: Record<string, unknown>, formId?: string }>
  /** 表单重置时会触发 reset 事件 */
  onReset?: CommonEventFunction
}

/**
 * `Switch` 开关选择器组件属性。
 */
export interface SwitchProps extends StandardProps {
  /** 是否选中 */
  checked?: boolean
  /** 样式，有效值：`switch`, `checkbox` */
  type?: 'switch' | 'checkbox'
  /** switch 的颜色 */
  color?: string
  /** 表单字段名 */
  name?: string
  /** checked 改变时触发 change 事件 */
  onChange?: CommonEventFunction<{ value: boolean }>
}

/**
 * `Checkbox` 多选项目组件属性。
 */
export interface CheckboxProps extends StandardProps {
  /** checkbox 标识，选中时触发 checkbox-group 的 change 事件并携带此值 */
  value?: string
  /** 当前是否选中，可用来设置默认选中 */
  checked?: boolean
  /** checkbox 的颜色 */
  color?: string
  /** 表单字段名 */
  name?: string
  /** 选中状态改变时触发 */
  onChange?: CommonEventFunction<{ value: boolean }>
}

/**
 * `CheckboxGroup` 多项选择器组件属性。
 */
export interface CheckboxGroupProps extends StandardProps {
  /** 表单字段名 */
  name?: string
  /** checkbox-group 中选中项发生改变时触发 change 事件 */
  onChange?: CommonEventFunction<{ value: string[] }>
}

/**
 * `Radio` 单选项目组件属性。
 */
export interface RadioProps extends StandardProps {
  /** radio 标识 */
  value?: string
  /** 当前是否选中 */
  checked?: boolean
  /** radio 的颜色 */
  color?: string
  /** 表单字段名 */
  name?: string
  /** 选中状态改变时触发 */
  onChange?: CommonEventFunction<{ value: boolean }>
}

/**
 * `RadioGroup` 单项选择器组件属性。
 */
export interface RadioGroupProps extends StandardProps {
  /** 表单字段名 */
  name?: string
  /** radio-group 中选中项发生改变时触发 change 事件 */
  onChange?: CommonEventFunction<{ value: string }>
}

/**
 * `Slider` 滑动选择器组件属性。
 */
export interface SliderProps extends StandardProps {
  /** 最小值 */
  min?: number
  /** 最大值 */
  max?: number
  /** 步长，取值必须大于 0，并且可被 (max - min) 整除 */
  step?: number
  /** 当前取值 */
  value?: number
  /** 背景条的颜色 */
  color?: string
  /** 已选择的颜色 */
  selectedColor?: string
  /** 已选择的颜色 */
  activeColor?: string
  /** 背景条的颜色 */
  backgroundColor?: string
  /** 滑块的大小，取值范围为 12 - 28 */
  blockSize?: number
  /** 滑块的颜色 */
  blockColor?: string
  /** 是否显示当前 value */
  showValue?: boolean
  /** 表单字段名 */
  name?: string
  /** 完成一次拖动后触发的事件 */
  onChange?: CommonEventFunction<{ value: number }>
  /** 拖动过程中触发的事件 */
  onChanging?: CommonEventFunction<{ value: number }>
}

/**
 * `Picker` 滚动选择器组件属性。
 */
export interface PickerProps extends StandardProps {
  /** 选择器类型 */
  mode?: 'selector' | 'multiSelector' | 'time' | 'date' | 'region'
  /** mode 为 selector 或 multiSelector 时，range 有效 */
  range?: unknown[]
  /** 当 range 是一个 Object Array 时，通过 range-key 来指定 Object 中 key 的值作为选择器显示内容 */
  rangeKey?: string
  /** 当前选中的值 */
  value?: number | string | number[] | string[]
  /** 表示有效时间/日期范围的开始 */
  start?: string
  /** 表示有效时间/日期范围的结束 */
  end?: string
  /** 有效值 year, month, day，表示选择器的粒度 */
  fields?: 'year' | 'month' | 'day'
  /** 可为每一列的顶部添加一个自定义的项 */
  customItem?: string
  /** 选择器的标题 */
  headerText?: string
  /** 表单字段名 */
  name?: string
  /** value 改变时触发 change 事件 */
  onChange?: CommonEventFunction<{ value: unknown, code?: string[], postcode?: string }>
  /** 取消选择时触发 */
  onCancel?: CommonEventFunction
  /** 列改变时触发（multiSelector） */
  onColumnChange?: CommonEventFunction<{ column: number, value: number }>
}

/**
 * `Icon` 图标组件属性。
 */
export interface IconProps extends StandardProps {
  /** icon 的类型 */
  type:
    | 'success'
    | 'success_no_circle'
    | 'info'
    | 'warn'
    | 'waiting'
    | 'cancel'
    | 'download'
    | 'search'
    | 'clear'
    | (string & {})
  /** icon 的大小，单位 px */
  size?: number | string
  /** icon 的颜色 */
  color?: string
}

/**
 * `Progress` 进度条组件属性。
 */
export interface ProgressProps extends StandardProps {
  /** 百分比 0~100 */
  percent?: number
  /** 在进度条右侧显示百分比 */
  showInfo?: boolean
  /** 圆角大小 */
  borderRadius?: number | string
  /** 右侧百分比字体大小 */
  fontSize?: number | string
  /** 进度条线的宽度 */
  strokeWidth?: number | string
  /** 进度条颜色 */
  color?: string
  /** 已选择的进度条的颜色 */
  activeColor?: string
  /** 未选择的进度条的颜色 */
  backgroundColor?: string
  /** 进度条从左往右的动画 */
  active?: boolean
  /** backwards: 动画从头播；forwards：动画从上次结束点接着播 */
  activeMode?: 'backwards' | 'forwards'
  /** 进度增加 1% 所需毫秒数 */
  duration?: number
  /** 动画完成事件 */
  onActiveEnd?: CommonEventFunction
}

/**
 * `RichText` 富文本节点描述。
 */
export interface RichTextNode {
  /** 节点类型：`node` 或 `text` */
  type?: 'node' | 'text'
  /** 标签名 */
  name?: string
  /** 标签属性 */
  attrs?: Record<string, string>
  /** 子节点列表 */
  children?: RichTextNode[]
  /** 文本内容（`type === 'text'` 时有效） */
  text?: string
}

/**
 * `RichText` 富文本组件属性。
 */
export interface RichTextProps extends StandardProps {
  /** 节点列表或 HTML 字符串 */
  nodes?: string | RichTextNode[]
  /** 显示连续空格 */
  space?: 'ensp' | 'emsp' | 'nbsp'
  /** 文本是否可选 */
  userSelect?: boolean
}

/**
 * `Canvas` 画布组件属性。
 */
export interface CanvasProps extends StandardProps {
  /** 指定 canvas 类型，支持 2d 和 webgl */
  type?: '2d' | 'webgl'
  /** canvas 组件的唯一标识符 */
  canvasId?: string
  /** 当在 canvas 中移动时且有绑定手势事件时，禁止屏幕滚动以及下拉刷新 */
  disableScroll?: boolean
  /** 画布宽度 */
  width?: number | string
  /** 画布高度 */
  height?: number | string
  /** 手指长按 500ms 之后触发 */
  onLongTap?: CommonEventFunction
  /** 当发生错误时触发 error 事件 */
  onError?: CommonEventFunction<{ errMsg: string }>
}

/**
 * `Video` 视频组件属性。
 */
export interface VideoProps extends StandardProps {
  /** 要播放视频的资源地址 */
  src: string
  /** 指定视频时长 */
  duration?: number
  /** 是否显示默认播放控件 */
  controls?: boolean
  /** 弹幕列表 */
  danmuList?: Array<{ text: string, color?: string, time?: number }>
  /** 是否显示弹幕按钮 */
  danmuBtn?: boolean
  /** 是否展示弹幕 */
  enableDanmu?: boolean
  /** 是否自动播放 */
  autoplay?: boolean
  /** 是否循环播放 */
  loop?: boolean
  /** 是否静音播放 */
  muted?: boolean
  /** 指定视频初始播放位置 */
  initialTime?: number
  /** 在非全屏模式下，是否开启亮度与音量调节手势 */
  pageGesture?: boolean
  /** 设置全屏时视频的方向 */
  direction?: 0 | 90 | -90
  /** 若不设置，宽度大于 240 时才会显示 */
  showProgress?: boolean
  /** 是否显示全屏按钮 */
  showFullscreenBtn?: boolean
  /** 是否显示视频底部控制栏的播放按钮 */
  showPlayBtn?: boolean
  /** 是否显示视频中间的播放按钮 */
  showCenterPlayBtn?: boolean
  /** 是否开启控制进度的手势 */
  enableProgressGesture?: boolean
  /** 当视频大小与 video 容器大小不一致时，视频的表现形式 */
  objectFit?: 'contain' | 'fill' | 'cover'
  /** 视频封面的图片网络资源地址或云文件 ID */
  poster?: string
  /** 是否显示静音按钮 */
  showMuteBtn?: boolean
  /** 视频的标题，全屏时在顶部展示 */
  title?: string
  /** 播放按钮的位置 */
  playBtnPosition?: 'bottom' | 'center'
  /** 是否开启播放手势，即双击切换播放/暂停 */
  enablePlayGesture?: boolean
  /** 当跳转到本小程序的其他页面时，是否自动暂停本页面的视频播放 */
  autoPauseIfNavigate?: boolean
  /** 当跳转到其他微信原生页面时，是否自动暂停本页面的视频播放 */
  autoPauseIfOpenNative?: boolean
  /** 在非全屏模式下，是否开启亮度与音量调节手势 */
  vslideGesture?: boolean
  /** 在全屏模式下，是否开启亮度与音量调节手势 */
  vslideGestureInFullscreen?: boolean
  /** 是否展示底部进度条 */
  showBottomProgress?: boolean
  /** 当开始/继续播放时触发 play 事件 */
  onPlay?: CommonEventFunction
  /** 当暂停播放时触发 pause 事件 */
  onPause?: CommonEventFunction
  /** 当播放到末尾时触发 ended 事件 */
  onEnded?: CommonEventFunction
  /** 播放进度变化时触发 */
  onTimeUpdate?: CommonEventFunction<{ currentTime: number, duration: number }>
  /** 视频进入和退出全屏时触发 */
  onFullscreenChange?: CommonEventFunction<{ fullScreen: boolean, direction: 'vertical' | 'horizontal' }>
  /** 视频出现缓冲时触发 */
  onWaiting?: CommonEventFunction
  /** 视频播放出错时触发 */
  onError?: CommonEventFunction<{ errMsg: string }>
  /** 加载进度变化时触发 */
  onProgress?: CommonEventFunction<{ buffered: number }>
  /** 视频元数据加载完成时触发 */
  onLoadedMetaData?: CommonEventFunction<{ width: number, height: number, duration: number }>
}

/**
 * `WebView` 网页容器组件属性。
 */
export interface WebViewProps extends StandardProps {
  /** webview 指向网页的链接 */
  src: string
  /** 进度条颜色 */
  progressbarColor?: string
  /** 网页向小程序 postMessage 时，会在特定时机触发并收到消息 */
  onMessage?: CommonEventFunction<{ data: unknown[] }>
  /** 网页加载成功时候触发此事件 */
  onLoad?: CommonEventFunction<{ src?: string }>
  /** 网页加载失败的时候触发此事件 */
  onError?: CommonEventFunction<{ src?: string, fullUrl?: string }>
}

/**
 * `Label` 表单标签组件属性。
 */
export interface LabelProps extends StandardProps {
  /** 绑定控件的 id */
  for?: string
}

/**
 * `MovableArea` 可移动区域组件属性。
 */
export interface MovableAreaProps extends StandardProps {
  /** 当里面的 movable-view 设置为支持双指缩放时，设置此值可将缩放手势生效区域修改为整个 movable-area */
  scaleArea?: boolean
}

/**
 * `MovableView` 可移动视图容器组件属性。
 */
export interface MovableViewProps extends Omit<StandardProps, 'animation'> {
  /** movable-view 的移动方向，属性值有 all、vertical、horizontal、none */
  direction?: 'all' | 'vertical' | 'horizontal' | 'none'
  /** movable-view 是否带有惯性 */
  inertia?: boolean
  /** 超过可移动区域后，movable-view 是否还可以移动 */
  outOfBounds?: boolean
  /** 定义 x 轴方向的偏移，如果 x 的值不在可移动范围内，会自动移动到可移动范围 */
  x?: number | string
  /** 定义 y 轴方向的偏移，如果 y 的值不在可移动范围内，会自动移动到可移动范围 */
  y?: number | string
  /** 阻尼系数，用于控制 x 或 y 改变时的动画和过界回弹的动画，值越大移动越快 */
  damping?: number
  /** 摩擦系数，用于控制惯性滑动的动画，值越大摩擦力越大，滑动越快停止 */
  friction?: number
  /** 是否支持双指缩放，默认缩放手势生效区域是在 movable-view 内 */
  scale?: boolean
  /** 定义缩放倍数最小值 */
  scaleMin?: number
  /** 定义缩放倍数最大值 */
  scaleMax?: number
  /** 定义缩放倍数，取值范围为 0.5 - 10 */
  scaleValue?: number
  /** 是否使用动画 */
  animation?: boolean
  /** 拖动过程中触发的事件 */
  onChange?: CommonEventFunction<{ x: number, y: number, source: string }>
  /** 缩放过程中触发的事件 */
  onScale?: CommonEventFunction<{ x: number, y: number, scale: number }>
}

/**
 * `OpenData` 微信开放数据展示组件属性。
 */
export interface OpenDataProps extends StandardProps {
  /** 开放数据类型 */
  type?:
    | 'groupName'
    | 'userNickName'
    | 'userAvatarUrl'
    | 'userGender'
    | 'userCity'
    | 'userProvince'
    | 'userCountry'
    | 'userLanguage'
    | (string & {})
  /** 当 `type="groupName"` 时生效，群 id */
  openGid?: string
  /** 当 `type="user*"` 时生效，以哪种语言展示 userInfo */
  lang?: 'en' | 'zh_CN' | 'zh_TW'
  /** 数据为空时的默认文案 */
  defaultText?: string
  /** 用户头像为空时的默认图片 */
  defaultAvatar?: string
  /** 群名称或用户信息为空时触发 */
  onError?: CommonEventFunction
}

/**
 * `Slot` 插槽组件属性。
 */
export interface SlotProps {
  /** 具名插槽名称 */
  name?: string
  /** 默认回退内容 */
  children?: ReactNode
}

/**
 * `Block` 逻辑分组组件属性（映射至 React `Fragment`）。
 */
export interface BlockProps {
  /** 子节点 */
  children?: ReactNode
}

/**
 * `CustomWrapper` 自定义更新包装器组件属性。
 */
export interface CustomWrapperProps {
  /** 组件标识 */
  id?: string
  /** 子节点 */
  children?: ReactNode
}

/**
 * `adaptTaroProps` 适配选项。
 */
export interface AdaptTaroPropsOptions {
  /** 目标宿主组件标签名，用于特殊属性规范化 */
  tag?: string
}
