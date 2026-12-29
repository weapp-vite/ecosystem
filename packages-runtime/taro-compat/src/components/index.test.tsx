import type { BaseEventOrig } from './types'
import { createRef, Fragment } from 'react'
import { describe, expect, it, vi } from 'vitest'
import {
  adaptTaroProps,
  Block,
  Button,
  Canvas,
  Checkbox,
  CheckboxGroup,
  createTaroHostComponent,
  CustomWrapper,
  Form,
  Icon,
  Image,
  Input,
  Label,
  MovableArea,
  MovableView,
  Navigator,
  normalizeTaroEvent,
  OpenData,
  Picker,
  Progress,
  Radio,
  RadioGroup,
  RichText,
  ScrollView,
  Slider,
  Slot,
  Swiper,
  SwiperItem,
  Switch,
  Text,
  Textarea,
  Video,
  View,
  WebView,
} from './index'

describe('@weapp-vite/taro-compat/components', () => {
  describe('adaptTaroProps', () => {
    it('maps onClick to onTap and preserves event fields and stopPropagation', () => {
      const stopSpy = vi.fn()
      const onClick = vi.fn()
      const adapted = adaptTaroProps({ onClick })

      expect(adapted.onClick).toBeUndefined()
      expect(adapted.onTap).toBeTypeOf('function')

      const nativeEvent = {
        type: 'tap',
        detail: { x: 10, y: 20 },
        target: { id: 'inner', dataset: { role: 'btn' } },
        currentTarget: { id: 'outer', dataset: { role: 'wrap' } },
        stopPropagation: stopSpy,
      }

      ;(adapted.onTap as (event: unknown) => void)(nativeEvent)

      expect(onClick).toHaveBeenCalledTimes(1)
      const received = onClick.mock.calls[0]![0] as BaseEventOrig
      expect(received.type).toBe('tap')
      expect(received.detail).toEqual({ x: 10, y: 20 })
      expect(received.target).toEqual({ id: 'inner', dataset: { role: 'btn' } })
      expect(received.currentTarget).toEqual({ id: 'outer', dataset: { role: 'wrap' } })
      expect(received.nativeEvent).toBe(nativeEvent)

      received.stopPropagation()
      expect(stopSpy).toHaveBeenCalledTimes(1)
    })

    it('maps onClickCapture to onTapCapture and composes when both onTap and onClick exist', () => {
      const calls: string[] = []
      const adapted = adaptTaroProps({
        onTap: () => calls.push('tap'),
        onClick: () => calls.push('click'),
        onTapCapture: () => calls.push('tap-capture'),
        onClickCapture: () => calls.push('click-capture'),
      })

      expect(adapted.onClick).toBeUndefined()
      expect(adapted.onClickCapture).toBeUndefined()
      expect(adapted.onTap).toBeTypeOf('function')
      expect(adapted.onTapCapture).toBeTypeOf('function')

      const event = { type: 'tap', detail: {}, target: {}, currentTarget: {}, stopPropagation: () => {} }
      ;(adapted.onTapCapture as (e: unknown) => void)(event)
      ;(adapted.onTap as (e: unknown) => void)(event)

      expect(calls).toEqual(['tap-capture', 'click-capture', 'tap', 'click'])
    })

    it('preserves common mini-program event handlers', () => {
      const handlers = {
        onInput: vi.fn(),
        onChange: vi.fn(),
        onFocus: vi.fn(),
        onBlur: vi.fn(),
        onConfirm: vi.fn(),
        onScroll: vi.fn(),
        onScrollToLower: vi.fn(),
        onScrollToUpper: vi.fn(),
        onLoad: vi.fn(),
        onError: vi.fn(),
        onLongPress: vi.fn(),
        onTouchStart: vi.fn(),
        onTouchMove: vi.fn(),
        onTouchEnd: vi.fn(),
        onTouchCancel: vi.fn(),
        onSubmit: vi.fn(),
        onReset: vi.fn(),
      }

      const adapted = adaptTaroProps(handlers)

      for (const [name, fn] of Object.entries(handlers)) {
        if (name === 'onLongPress') {
          expect(adapted[name]).toBeTypeOf('function')
          ;(adapted[name] as (e: unknown) => void)({ type: 'longpress', detail: {} })
          expect(fn).toHaveBeenCalledTimes(1)
        }
        else {
          expect(adapted[name]).toBe(fn)
        }
      }
    })

    it('merges className and class cleanly', () => {
      expect(adaptTaroProps({ className: 'a b', class: 'c' })).toEqual({ className: 'a b c' })
      expect(adaptTaroProps({ class: 'only-class' })).toEqual({ className: 'only-class' })
      expect(adaptTaroProps({ className: '  foo  ', class: '  bar  ' })).toEqual({ className: 'foo bar' })
      expect(adaptTaroProps({ className: '   ', class: '' })).toEqual({})
    })

    it('passes through standard props, data-* attributes, normalizes Taro camelCase props, and strips undefined/internal props', () => {
      const ref = createRef<unknown>()
      const adapted = adaptTaroProps({
        'id': 'box-1',
        'style': { color: 'red', fontSize: 14 },
        'hidden': false,
        'disabled': true,
        'data-testid': 'taro-view',
        'scrollY': true,
        'scrollWithAnimation': true,
        'hoverClass': 'active',
        'maxLength': 20,
        'defaultValue': 'hello',
        ref,
        'key': 'react-internal-key',
        '__self': {},
        '__source': {},
        'placeholder': undefined,
      })

      expect(adapted).toEqual({
        'id': 'box-1',
        'style': { color: 'red', fontSize: 14 },
        'hidden': false,
        'disabled': true,
        'data-testid': 'taro-view',
        'scroll-y': true,
        'scroll-with-animation': true,
        'hover-class': 'active',
        'maxlength': 20,
        'value': 'hello',
        ref,
      })
      expect('key' in adapted).toBe(false)
      expect('__self' in adapted).toBe(false)
      expect('__source' in adapted).toBe(false)
      expect('placeholder' in adapted).toBe(false)
    })

    it('prefers explicit value and maxlength over defaultValue and maxLength', () => {
      const adapted = adaptTaroProps({
        value: 'actual',
        defaultValue: 'fallback',
        maxlength: 50,
        maxLength: 10,
      })

      expect(adapted.value).toBe('actual')
      expect(adapted.maxlength).toBe(50)
    })

    it('normalizes primitive or missing event payloads safely', () => {
      const event = normalizeTaroEvent(null, 'tap')
      expect(event.type).toBe('tap')
      expect(event.detail).toEqual({})
      expect(event.stopPropagation).toBeTypeOf('function')
      expect(() => event.stopPropagation()).not.toThrow()
    })
  })

  describe('components', () => {
    it('renders host components with expected mini-program tags and adapted props', () => {
      const onClick = vi.fn()
      const ref = createRef<unknown>()
      const viewEl = View({
        id: 'v1',
        className: 'card',
        class: 'shadow',
        hoverClass: 'card-hover',
        onClick,
        ref,
        children: 'Hello',
      })

      expect(viewEl.type).toBe('view')
      expect(viewEl.props).toMatchObject({
        'id': 'v1',
        'className': 'card shadow',
        'hover-class': 'card-hover',
        ref,
        'children': 'Hello',
      })
      expect((viewEl.props as Record<string, unknown>).onTap).toBeTypeOf('function')
      expect((viewEl.props as Record<string, unknown>).onClick).toBeUndefined()
    })

    it('maps Block to React Fragment and renders CustomWrapper children transparently', () => {
      expect(Block).toBe(Fragment)

      const wrapped = CustomWrapper({
        id: 'cw-1',
        children: View({ id: 'child' }),
      })
      expect(wrapped.type).toBe(Fragment)
      expect((wrapped.props as { children: { type: string } }).children.type).toBe('view')
    })

    it('exports all standard Taro mini-program host components with matching tag names', () => {
      const expectedTags: Array<[((props: never) => { type: unknown }) & { displayName?: string }, string]> = [
        [View, 'view'],
        [Text, 'text'],
        [Button, 'button'],
        [Input, 'input'],
        [Textarea, 'textarea'],
        [Image, 'image'],
        [ScrollView, 'scroll-view'],
        [Swiper, 'swiper'],
        [SwiperItem, 'swiper-item'],
        [Navigator, 'navigator'],
        [Form, 'form'],
        [Switch, 'switch'],
        [Checkbox, 'checkbox'],
        [CheckboxGroup, 'checkbox-group'],
        [Radio, 'radio'],
        [RadioGroup, 'radio-group'],
        [Slider, 'slider'],
        [Picker, 'picker'],
        [Icon, 'icon'],
        [Progress, 'progress'],
        [RichText, 'rich-text'],
        [Canvas, 'canvas'],
        [Video, 'video'],
        [WebView, 'web-view'],
        [Label, 'label'],
        [MovableArea, 'movable-area'],
        [MovableView, 'movable-view'],
        [OpenData, 'open-data'],
        [Slot, 'slot'],
      ]

      for (const [Comp, tag] of expectedTags) {
        const el = (Comp as (props: Record<string, unknown>) => { type: unknown })({})
        expect(el.type).toBe(tag)
        expect(Comp.displayName).toBeTruthy()
      }
    })

    it('supports creating custom Taro host components via createTaroHostComponent', () => {
      const CustomTag = createTaroHostComponent<{ className?: string, onClick?: () => void }>('my-widget', 'MyWidget')
      const el = CustomTag({ className: 'w', onClick: vi.fn() })
      expect(CustomTag.displayName).toBe('MyWidget')
      expect(el.type).toBe('my-widget')
      expect((el.props as Record<string, unknown>).className).toBe('w')
      expect((el.props as Record<string, unknown>).onTap).toBeTypeOf('function')
    })

    it('supports JSX composition with View, Text, Button, Block, and CustomWrapper', () => {
      const onClick = vi.fn()
      const tree = (
        <View className="page" onClick={onClick}>
          <Block>
            <Text userSelect>Hello Taro</Text>
          </Block>
          <CustomWrapper id="section">
            <Button type="primary" formType="submit">Submit</Button>
          </CustomWrapper>
        </View>
      )

      expect(tree.type).toBe(View)
      const renderedView = View(tree.props)
      expect(renderedView.type).toBe('view')
      expect((renderedView.props as Record<string, unknown>).className).toBe('page')
      expect((renderedView.props as Record<string, unknown>).onTap).toBeTypeOf('function')

      const textEl = Text({ userSelect: true, children: 'Hello Taro' })
      expect(textEl.type).toBe('text')
      expect((textEl.props as Record<string, unknown>)['user-select']).toBe(true)

      const buttonEl = Button({ type: 'primary', formType: 'submit', children: 'Submit' })
      expect(buttonEl.type).toBe('button')
      expect((buttonEl.props as Record<string, unknown>)['form-type']).toBe('submit')
    })

    it('supports WebView, Button openType, and catchMove prop normalization', () => {
      const onMessage = vi.fn()
      const onLoad = vi.fn()
      const onError = vi.fn()
      const webViewEl = WebView({
        src: 'https://example.com',
        progressbarColor: '#07c160',
        onMessage,
        onLoad,
        onError,
      })

      expect(webViewEl.type).toBe('web-view')
      expect(webViewEl.props).toMatchObject({
        'src': 'https://example.com',
        'progressbar-color': '#07c160',
        onMessage,
        onLoad,
        onError,
      })

      const onGetPhoneNumber = vi.fn()
      const onGetUserInfo = vi.fn()
      const onContact = vi.fn()
      const onOpenSetting = vi.fn()
      const onLaunchApp = vi.fn()
      const onChooseAvatar = vi.fn()
      const onAgreePrivacyAuthorization = vi.fn()
      const openButtonEl = Button({
        openType: 'getPhoneNumber',
        onGetPhoneNumber,
        onGetUserInfo,
        onContact,
        onOpenSetting,
        onLaunchApp,
        onChooseAvatar,
        onAgreePrivacyAuthorization,
      })

      expect(openButtonEl.type).toBe('button')
      expect(openButtonEl.props).toMatchObject({
        'open-type': 'getPhoneNumber',
        onGetPhoneNumber,
        onGetUserInfo,
        onContact,
        onOpenSetting,
        onLaunchApp,
        onChooseAvatar,
        onAgreePrivacyAuthorization,
      })

      const catchViewEl = View({
        catchMove: true,
        className: 'modal-mask',
      })
      expect(catchViewEl.type).toBe('view')
      expect(catchViewEl.props).toMatchObject({
        'catch-move': true,
        'className': 'modal-mask',
      })
    })

    it('supports Label, MovableArea, MovableView, and OpenData components with prop normalization', () => {
      const labelEl = Label({ for: 'agree-checkbox', children: 'Agree' })
      expect(labelEl.type).toBe('label')
      expect(labelEl.props).toMatchObject({ for: 'agree-checkbox', children: 'Agree' })

      const areaEl = MovableArea({ scaleArea: true })
      expect(areaEl.type).toBe('movable-area')
      expect(areaEl.props).toMatchObject({ 'scale-area': true })

      const onChange = vi.fn()
      const onScale = vi.fn()
      const movableEl = MovableView({
        direction: 'horizontal',
        inertia: true,
        outOfBounds: true,
        x: 10,
        y: 0,
        damping: 20,
        friction: 2,
        scale: true,
        scaleMin: 0.5,
        scaleMax: 3,
        scaleValue: 1,
        animation: true,
        onChange,
        onScale,
      })
      expect(movableEl.type).toBe('movable-view')
      expect(movableEl.props).toMatchObject({
        'direction': 'horizontal',
        'inertia': true,
        'out-of-bounds': true,
        'x': 10,
        'y': 0,
        'damping': 20,
        'friction': 2,
        'scale': true,
        'scale-min': 0.5,
        'scale-max': 3,
        'scale-value': 1,
        'animation': true,
        onChange,
        onScale,
      })

      const onError = vi.fn()
      const openDataEl = OpenData({
        type: 'userAvatarUrl',
        openGid: 'gid-1',
        lang: 'zh_CN',
        defaultText: 'Guest',
        defaultAvatar: '/avatar.png',
        onError,
      })
      expect(openDataEl.type).toBe('open-data')
      expect(openDataEl.props).toMatchObject({
        'type': 'userAvatarUrl',
        'open-gid': 'gid-1',
        'lang': 'zh_CN',
        'default-text': 'Guest',
        'default-avatar': '/avatar.png',
        onError,
      })
    })
  })
})
