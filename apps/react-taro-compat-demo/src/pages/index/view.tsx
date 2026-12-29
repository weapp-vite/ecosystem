import {
  Cell,
  ConfigProvider,
  Divider,
  Button as NutButton,
  Tag,
} from '@nutui/nutui-react-taro'
import {
  Image,
  ScrollView,
  Button as TaroButton,
  Text,
  View,
} from '@tarojs/components'
import Taro, { eventCenter, getEnv, pxTransform } from '@tarojs/taro'
import { useEffect, useState } from 'react'
import '@nutui/nutui-react-taro/dist/style.css'

export function TaroCompatDemoPage() {
  const [count, setCount] = useState(0)
  const [lastEvent, setLastEvent] = useState('none')
  const env = getEnv()
  const cardPadding = pxTransform(16)

  useEffect(() => {
    const handler = (payload: unknown) => {
      setLastEvent(String(payload ?? 'triggered'))
    }
    eventCenter.on('taro-compat:ping', handler)
    return () => {
      eventCenter.off('taro-compat:ping', handler)
    }
  }, [])

  const handlePing = () => {
    const next = count + 1
    setCount(next)
    eventCenter.trigger('taro-compat:ping', `ping-${next}`)
    void Taro.showToast?.({ title: `Count ${next}`, icon: 'none' })
  }

  return (
    <ConfigProvider>
      <ScrollView scrollY className="page">
        <View className="section" style={{ padding: cardPadding }}>
          <Text className="title">weapp-vite Taro Compat + NutUI Probe</Text>
          <Text className="meta">{`env=${env} padding=${cardPadding} lastEvent=${lastEvent}`}</Text>
          <Image
            className="hero"
            src="https://img14.360buyimg.com/imagetools/jfs/t1/167902/2/8762/791358/603742d7E9b4275e3/e09d8f9a8bf4c0ef.png"
            mode="aspectFit"
          />
          <TaroButton id="taro-ping" onClick={handlePing}>
            {`Taro Button (${count})`}
          </TaroButton>
        </View>

        <Divider>NutUI Tier 1 Components</Divider>

        <View className="section">
          <Cell title="Runtime Env" extra={env} />
          <Cell title="Event Counter" extra={String(count)} />
          <View className="tag-row">
            <Tag type="primary">Tier 1</Tag>
            <Tag type="success">taro-compat</Tag>
          </View>
          <NutButton type="primary" block onClick={handlePing}>
            NutUI Primary Button
          </NutButton>
        </View>
      </ScrollView>
    </ConfigProvider>
  )
}
