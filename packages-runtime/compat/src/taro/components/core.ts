import type { ReactElement } from 'react'
import type {
  ButtonProps,
  CanvasProps,
  CheckboxGroupProps,
  CheckboxProps,
  CustomWrapperProps,
  FormProps,
  IconProps,
  ImageProps,
  InputProps,
  LabelProps,
  MovableAreaProps,
  MovableViewProps,
  NavigatorProps,
  OpenDataProps,
  PickerProps,
  ProgressProps,
  RadioGroupProps,
  RadioProps,
  RichTextProps,
  ScrollViewProps,
  SliderProps,
  SlotProps,
  SwiperItemProps,
  SwiperProps,
  SwitchProps,
  TextareaProps,
  TextProps,
  VideoProps,
  ViewProps,
  WebViewProps,
} from './types'
import { createElement, Fragment } from 'react'
import { createTaroHostComponent } from './adapter'

/** Taro `View` 视图容器组件 */
export const View = createTaroHostComponent<ViewProps>('view', 'TaroView')

/** Taro `Text` 文本组件 */
export const Text = createTaroHostComponent<TextProps>('text', 'TaroText')

/** Taro `Button` 按钮组件 */
export const Button = createTaroHostComponent<ButtonProps>('button', 'TaroButton')

/** Taro `Input` 单行输入框组件 */
export const Input = createTaroHostComponent<InputProps>('input', 'TaroInput')

/** Taro `Textarea` 多行输入框组件 */
export const Textarea = createTaroHostComponent<TextareaProps>('textarea', 'TaroTextarea')

/** Taro `Image` 图片组件 */
export const Image = createTaroHostComponent<ImageProps>('image', 'TaroImage')

/** Taro `ScrollView` 可滚动视图容器组件 */
export const ScrollView = createTaroHostComponent<ScrollViewProps>('scroll-view', 'TaroScrollView')

/** Taro `Swiper` 滑块视图容器组件 */
export const Swiper = createTaroHostComponent<SwiperProps>('swiper', 'TaroSwiper')

/** Taro `SwiperItem` 滑块项组件 */
export const SwiperItem = createTaroHostComponent<SwiperItemProps>('swiper-item', 'TaroSwiperItem')

/** Taro `Navigator` 页面链接组件 */
export const Navigator = createTaroHostComponent<NavigatorProps>('navigator', 'TaroNavigator')

/** Taro `Form` 表单组件 */
export const Form = createTaroHostComponent<FormProps>('form', 'TaroForm')

/** Taro `Switch` 开关选择器组件 */
export const Switch = createTaroHostComponent<SwitchProps>('switch', 'TaroSwitch')

/** Taro `Checkbox` 多选项目组件 */
export const Checkbox = createTaroHostComponent<CheckboxProps>('checkbox', 'TaroCheckbox')

/** Taro `CheckboxGroup` 多项选择器组件 */
export const CheckboxGroup = createTaroHostComponent<CheckboxGroupProps>('checkbox-group', 'TaroCheckboxGroup')

/** Taro `Radio` 单选项目组件 */
export const Radio = createTaroHostComponent<RadioProps>('radio', 'TaroRadio')

/** Taro `RadioGroup` 单项选择器组件 */
export const RadioGroup = createTaroHostComponent<RadioGroupProps>('radio-group', 'TaroRadioGroup')

/** Taro `Slider` 滑动选择器组件 */
export const Slider = createTaroHostComponent<SliderProps>('slider', 'TaroSlider')

/** Taro `Picker` 滚动选择器组件 */
export const Picker = createTaroHostComponent<PickerProps>('picker', 'TaroPicker')

/** Taro `Icon` 图标组件 */
export const Icon = createTaroHostComponent<IconProps>('icon', 'TaroIcon')

/** Taro `Progress` 进度条组件 */
export const Progress = createTaroHostComponent<ProgressProps>('progress', 'TaroProgress')

/** Taro `RichText` 富文本组件 */
export const RichText = createTaroHostComponent<RichTextProps>('rich-text', 'TaroRichText')

/** Taro `Canvas` 画布组件 */
export const Canvas = createTaroHostComponent<CanvasProps>('canvas', 'TaroCanvas')

/** Taro `Video` 视频组件 */
export const Video = createTaroHostComponent<VideoProps>('video', 'TaroVideo')

/** Taro `WebView` 网页容器组件 */
export const WebView = createTaroHostComponent<WebViewProps>('web-view', 'TaroWebView')

/** Taro `Label` 表单标签组件 */
export const Label = createTaroHostComponent<LabelProps>('label', 'TaroLabel')

/** Taro `MovableArea` 可移动区域组件 */
export const MovableArea = createTaroHostComponent<MovableAreaProps>('movable-area', 'TaroMovableArea')

/** Taro `MovableView` 可移动视图容器组件 */
export const MovableView = createTaroHostComponent<MovableViewProps>('movable-view', 'TaroMovableView')

/** Taro `OpenData` 微信开放数据组件 */
export const OpenData = createTaroHostComponent<OpenDataProps>('open-data', 'TaroOpenData')

/** Taro `Slot` 插槽组件 */
export const Slot = createTaroHostComponent<SlotProps>('slot', 'TaroSlot')

/** Taro `Block` 逻辑分组组件，直接映射为 React `Fragment` */
export const Block = Fragment

/**
 * Taro `CustomWrapper` 兼容组件。
 * 在 `@weapp-vite/react` 中直接透传渲染子节点，不额外引入多余宿主层级。
 */
export function CustomWrapper(props: CustomWrapperProps): ReactElement {
  return createElement(Fragment, null, props.children)
}
CustomWrapper.displayName = 'TaroCustomWrapper'
