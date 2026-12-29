import {
  ScrollView,
  Button as TaroButton,
  Text,
  View,
  WebView,
} from '@tarojs/components'
import Taro, { eventCenter, getEnv, pxTransform } from '@tarojs/taro'
import { useEffect, useState } from 'react'
import {
  AtButton,
  AtDivider,
  AtInput,
  AtList,
  AtListItem,
  AtNoticebar,
  AtTag,
} from 'taro-ui'
import 'taro-ui/dist/style/index.css'

export function TaroUiCompatDemoPage() {
  const [count, setCount] = useState(0)
  const [keyword, setKeyword] = useState('')
  const [lastEvent, setLastEvent] = useState('none')
  const [showWebView, setShowWebView] = useState(false)
  const env = getEnv()
  const cardPadding = pxTransform(24)

  useEffect(() => {
    const handler = (payload: unknown) => {
      setLastEvent(String(payload ?? 'triggered'))
    }
    eventCenter.on('taro-ui-compat:ping', handler)
    return () => {
      eventCenter.off('taro-ui-compat:ping', handler)
    }
  }, [])

  const handlePing = () => {
    const next = count + 1
    setCount(next)
    eventCenter.trigger('taro-ui-compat:ping', `ping-${next}`)
    void Taro.showToast?.({ title: `Taro UI ${next}`, icon: 'none' })
  }

  return (
    <ScrollView scrollY className="page">
      <AtNoticebar marquee>
        weapp-vite + @weapp-vite/taro-compat + taro-ui 3.4.2 兼容探针
      </AtNoticebar>

      <View className="section" catchMove style={{ padding: cardPadding }}>
        <Text className="title">weapp-vite Taro UI Compat Probe</Text>
        <Text className="meta">{`env=${env} padding=${cardPadding} lastEvent=${lastEvent}`}</Text>
        <TaroButton id="taro-share" openType="share" onClick={handlePing}>
          {`Taro Share Button (${count})`}
        </TaroButton>
      </View>

      <AtDivider content="Taro UI Components" />

      <View className="section">
        <AtInput
          name="keyword"
          title="关键字"
          type="text"
          placeholder="请输入内容"
          value={keyword}
          onChange={value => setKeyword(String(value))}
        />
        <AtList>
          <AtListItem title="Runtime Env" extraText={env} />
          <AtListItem title="Event Counter" extraText={String(count)} />
          <AtListItem title="Keyword" extraText={keyword || '-'} />
        </AtList>
        <View className="tag-row">
          <AtTag type="primary" active>
            taro-ui
          </AtTag>
          <AtTag type="primary" circle onClick={() => setShowWebView(prev => !prev)}>
            {showWebView ? 'Hide WebView' : 'Show WebView'}
          </AtTag>
        </View>
        <AtButton type="primary" onClick={handlePing}>
          AtButton Primary
        </AtButton>
      </View>

      {showWebView && <WebView src="https://vite.weapp.dev" />}
    </ScrollView>
  )
}
