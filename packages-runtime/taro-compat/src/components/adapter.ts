import type { ReactElement } from 'react'
import type { AdaptTaroPropsOptions, BaseEventOrig, CommonEventFunction } from './types'
import { createElement } from 'react'

/**
 * React 内部保留字段，不应透传到小程序宿主节点。
 */
const REACT_INTERNAL_PROPS = new Set([
  'key',
  '__self',
  '__source',
])

/**
 * Taro 驼峰属性名到小程序标准属性名的映射表。
 */
const TARO_PROP_NAME_MAP: Record<string, string> = {
  activeColor: 'active-color',
  activeMode: 'active-mode',
  adjustPosition: 'adjust-position',
  alwaysEmbed: 'always-embed',
  appId: 'app-id',
  appParameter: 'app-parameter',
  autoFocus: 'auto-focus',
  autoHeight: 'auto-height',
  autoPauseIfNavigate: 'auto-pause-if-navigate',
  autoPauseIfOpenNative: 'auto-pause-if-open-native',
  backgroundColor: 'background-color',
  blockColor: 'block-color',
  blockSize: 'block-size',
  borderRadius: 'border-radius',
  canvasId: 'canvas-id',
  catchMove: 'catch-move',
  confirmHold: 'confirm-hold',
  confirmType: 'confirm-type',
  cursorSpacing: 'cursor-spacing',
  customItem: 'custom-item',
  danmuBtn: 'danmu-btn',
  danmuList: 'danmu-list',
  defaultAvatar: 'default-avatar',
  defaultText: 'default-text',
  disableDefaultPadding: 'disable-default-padding',
  disableScroll: 'disable-scroll',
  displayMultipleItems: 'display-multiple-items',
  easingFunction: 'easing-function',
  enableBackToTop: 'enable-back-to-top',
  enableDanmu: 'enable-danmu',
  enableFlex: 'enable-flex',
  enablePlayGesture: 'enable-play-gesture',
  enableProgressGesture: 'enable-progress-gesture',
  extraData: 'extra-data',
  fadeIn: 'fade-in',
  fastDeceleration: 'fast-deceleration',
  fontSize: 'font-size',
  formType: 'form-type',
  headerText: 'header-text',
  holdKeyboard: 'hold-keyboard',
  hoverClass: 'hover-class',
  hoverStartTime: 'hover-start-time',
  hoverStayTime: 'hover-stay-time',
  hoverStopPropagation: 'hover-stop-propagation',
  indicatorActiveColor: 'indicator-active-color',
  indicatorColor: 'indicator-color',
  indicatorDots: 'indicator-dots',
  initialTime: 'initial-time',
  itemId: 'item-id',
  lazyLoad: 'lazy-load',
  lowerThreshold: 'lower-threshold',
  maxLength: 'maxlength',
  nextMargin: 'next-margin',
  numberOfLines: 'number-of-lines',
  objectFit: 'object-fit',
  openGid: 'open-gid',
  openType: 'open-type',
  outOfBounds: 'out-of-bounds',
  pageGesture: 'page-gesture',
  pagingEnabled: 'paging-enabled',
  placeholderClass: 'placeholder-class',
  placeholderStyle: 'placeholder-style',
  playBtnPosition: 'play-btn-position',
  previousMargin: 'previous-margin',
  progressbarColor: 'progressbar-color',
  rangeKey: 'range-key',
  refresherBackground: 'refresher-background',
  refresherDefaultStyle: 'refresher-default-style',
  refresherEnabled: 'refresher-enabled',
  refresherThreshold: 'refresher-threshold',
  refresherTriggered: 'refresher-triggered',
  reportSubmit: 'report-submit',
  reportSubmitTimeout: 'report-submit-timeout',
  scaleArea: 'scale-area',
  scaleMax: 'scale-max',
  scaleMin: 'scale-min',
  scaleValue: 'scale-value',
  scrollAnchoring: 'scroll-anchoring',
  scrollIntoView: 'scroll-into-view',
  scrollLeft: 'scroll-left',
  scrollTop: 'scroll-top',
  scrollWithAnimation: 'scroll-with-animation',
  scrollX: 'scroll-x',
  scrollY: 'scroll-y',
  selectedColor: 'selected-color',
  selectionEnd: 'selection-end',
  selectionStart: 'selection-start',
  sendMessageImg: 'send-message-img',
  sendMessagePath: 'send-message-path',
  sendMessageTitle: 'send-message-title',
  sessionFrom: 'session-from',
  showBottomProgress: 'show-bottom-progress',
  showCenterPlayBtn: 'show-center-play-btn',
  showConfirmBar: 'show-confirm-bar',
  showFullscreenBtn: 'show-fullscreen-btn',
  showInfo: 'show-info',
  showMenuByLongpress: 'show-menu-by-longpress',
  showMessageCard: 'show-message-card',
  showMuteBtn: 'show-mute-btn',
  showPlayBtn: 'show-play-btn',
  showProgress: 'show-progress',
  showScrollbar: 'show-scrollbar',
  showValue: 'show-value',
  skipHiddenItemLayout: 'skip-hidden-item-layout',
  snapToEdge: 'snap-to-edge',
  strokeWidth: 'stroke-width',
  upperThreshold: 'upper-threshold',
  userSelect: 'user-select',
  vslideGesture: 'vslide-gesture',
  vslideGestureInFullscreen: 'vslide-gesture-in-fullscreen',
}

/**
 * 合并 `className` 与 `class`，自动去除空白并保留有效类名。
 */
function mergeClassNames(className: unknown, rawClass: unknown): string | undefined {
  const parts: string[] = []
  if (typeof className === 'string' && className.trim()) {
    parts.push(className.trim())
  }
  if (typeof rawClass === 'string' && rawClass.trim()) {
    parts.push(rawClass.trim())
  }
  return parts.length > 0 ? parts.join(' ') : undefined
}

/**
 * 将宿主事件对象规范化为 Taro 兼容事件对象。
 * 保留 `detail`、`currentTarget`、`target`、`stopPropagation`、`type`、`nativeEvent` 等核心字段。
 */
export function normalizeTaroEvent(rawEvent: unknown, fallbackType = 'tap'): BaseEventOrig {
  if (rawEvent && typeof rawEvent === 'object') {
    const source = rawEvent as Record<string, unknown>
    const rawStopPropagation = typeof source.stopPropagation === 'function'
      ? (source.stopPropagation as () => void)
      : undefined
    const detail = source.detail && typeof source.detail === 'object'
      ? (source.detail as Record<string, unknown>)
      : {}
    const target = source.target && typeof source.target === 'object'
      ? (source.target as BaseEventOrig['target'])
      : (source.target as BaseEventOrig['target'])
    const currentTarget = source.currentTarget && typeof source.currentTarget === 'object'
      ? (source.currentTarget as BaseEventOrig['currentTarget'])
      : (source.currentTarget as BaseEventOrig['currentTarget'])

    return {
      ...source,
      currentTarget,
      detail,
      nativeEvent: source.nativeEvent ?? source,
      stopPropagation: () => {
        rawStopPropagation?.call(source)
      },
      target,
      type: typeof source.type === 'string' && source.type ? source.type : fallbackType,
    }
  }

  return {
    currentTarget: {},
    detail: {},
    nativeEvent: rawEvent,
    stopPropagation: () => {},
    target: {},
    type: fallbackType,
  }
}

/**
 * 包装 Taro 事件回调，确保接收规范化的事件对象。
 */
function wrapTaroEventHandler(handler: CommonEventFunction, fallbackType: string): CommonEventFunction {
  return (rawEvent: unknown) => {
    return handler(normalizeTaroEvent(rawEvent, fallbackType))
  }
}

/**
 * 组合两个事件回调（如同时传入 `onTap` 与 `onClick` 时均触发）。
 */
function composeEventHandlers(
  primary: CommonEventFunction | undefined,
  secondary: CommonEventFunction | undefined,
  fallbackType: string,
): CommonEventFunction | undefined {
  if (!primary && !secondary) {
    return undefined
  }
  if (primary && !secondary) {
    return wrapTaroEventHandler(primary, fallbackType)
  }
  if (!primary && secondary) {
    return wrapTaroEventHandler(secondary, fallbackType)
  }
  return (rawEvent: unknown) => {
    const normalized = normalizeTaroEvent(rawEvent, fallbackType)
    primary!(normalized)
    return secondary!(normalized)
  }
}

/**
 * 将 Taro 组件 Props 适配为 `@weapp-vite/react` 小程序宿主组件 Props。
 *
 * - 将 `onClick` / `onClickCapture` 映射至 `onTap` / `onTapCapture`（保留完整事件字段与 `stopPropagation`）
 * - 将 `onLongClick` 映射至 `onLongPress`
 * - 透传常见小程序事件（`onInput`、`onChange`、`onFocus`、`onBlur`、`onConfirm`、`onScroll` 等）
 * - 合并 `className` 与 `class`
 * - 规范化常见 Taro 驼峰属性为小程序属性名，过滤 `undefined` 与 React 内部字段
 */
export function adaptTaroProps<T extends object>(
  props: T | null | undefined,
  _options?: AdaptTaroPropsOptions,
): Record<string, unknown> {
  if (!props) {
    return {}
  }

  const source = props as Record<string, unknown>
  const adapted: Record<string, unknown> = {}

  const mergedClass = mergeClassNames(source.className, source.class)
  if (mergedClass !== undefined) {
    adapted.className = mergedClass
  }

  const onClick = typeof source.onClick === 'function' ? (source.onClick as CommonEventFunction) : undefined
  const onTap = typeof source.onTap === 'function' ? (source.onTap as CommonEventFunction) : undefined
  const resolvedOnTap = composeEventHandlers(onTap, onClick, 'tap')
  if (resolvedOnTap) {
    adapted.onTap = resolvedOnTap
  }

  const onClickCapture = typeof source.onClickCapture === 'function'
    ? (source.onClickCapture as CommonEventFunction)
    : undefined
  const onTapCapture = typeof source.onTapCapture === 'function'
    ? (source.onTapCapture as CommonEventFunction)
    : undefined
  const resolvedOnTapCapture = composeEventHandlers(onTapCapture, onClickCapture, 'tap')
  if (resolvedOnTapCapture) {
    adapted.onTapCapture = resolvedOnTapCapture
  }

  const onLongClick = typeof source.onLongClick === 'function'
    ? (source.onLongClick as CommonEventFunction)
    : undefined
  const onLongPress = typeof source.onLongPress === 'function'
    ? (source.onLongPress as CommonEventFunction)
    : undefined
  const resolvedOnLongPress = composeEventHandlers(onLongPress, onLongClick, 'longpress')
  if (resolvedOnLongPress) {
    adapted.onLongPress = resolvedOnLongPress
  }

  for (const [key, value] of Object.entries(source)) {
    if (value === undefined || REACT_INTERNAL_PROPS.has(key)) {
      continue
    }

    if (
      key === 'className'
      || key === 'class'
      || key === 'onClick'
      || key === 'onTap'
      || key === 'onClickCapture'
      || key === 'onTapCapture'
      || key === 'onLongClick'
      || key === 'onLongPress'
    ) {
      continue
    }

    if (key === 'defaultValue') {
      if (source.value === undefined) {
        adapted.value = value
      }
      continue
    }

    if (key === 'maxLength') {
      if (source.maxlength === undefined) {
        adapted.maxlength = value
      }
      continue
    }

    const mappedKey = TARO_PROP_NAME_MAP[key]
    if (mappedKey) {
      if (adapted[mappedKey] === undefined) {
        adapted[mappedKey] = value
      }
      continue
    }

    adapted[key] = value
  }

  return adapted
}

/**
 * 创建 Taro 兼容的小程序宿主组件包装器。
 * 使用 React 19 `createElement` 渲染目标小程序原生标签，天然支持 `ref` prop 透传。
 */
export function createTaroHostComponent<P extends object = Record<string, unknown>>(
  tag: string,
  displayName: string,
): ((props: P) => ReactElement) & { displayName?: string } {
  function TaroHostComponent(props: P): ReactElement {
    return createElement(tag, adaptTaroProps(props, { tag }))
  }
  TaroHostComponent.displayName = displayName
  return TaroHostComponent
}
