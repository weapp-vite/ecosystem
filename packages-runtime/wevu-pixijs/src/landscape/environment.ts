export type IslandWeather = 'clear' | 'cloudy' | 'rain' | 'snow' | 'fog'

export interface IslandClimate {
  /** 当地时刻，0（含）到 24（不含）。 */
  readonly hour: number
  /** 一天的实际秒数；0 表示固定时刻。 */
  readonly daySeconds: number
  readonly weather: IslandWeather
  /** 风速系数 0–2；同时驱动云、植被和水波。 */
  readonly wind: number
}

export interface IslandWater {
  /** 世界 Y 坐标，静水位用于岸线和植被可见性判断。 */
  readonly level: number
  readonly amplitude: number
  readonly speed: number
}

export interface SkySample {
  hour: number
  daylight: number
  dusk: number
  cloud: number
  fog: number
  rain: number
  snow: number
  wind: number
  /** 指向太阳的单位向量，Y 朝上。 */
  sun: [number, number, number]
  /** 海面振幅与波相，渲染与游戏侧查询共享。 */
  amplitude: number
  phase: number
}

/** 由绝对秒数重建时刻，允许复用输出；切换天气不改变当前太阳角。 */
export function sampleIslandSky(climate: IslandClimate, water: IslandWater, seconds: number, out?: SkySample): SkySample {
  if (!Number.isFinite(seconds) || seconds < 0) {
    throw new RangeError('Invalid landscape time')
  }
  const { weather, daySeconds } = climate
  const hour = (climate.hour + (daySeconds ? seconds % daySeconds / daySeconds * 24 : 0)) % 24
  const angle = (hour - 6) / 12 * Math.PI
  const h = Math.sin(angle)
  const dawn = Math.max(0, Math.min(1, (h + 0.18) / 0.5))
  const daylight = dawn * dawn * (3 - 2 * dawn)
  const dusk = Math.max(0, 1 - Math.abs(h) * 2.4)
  const sun: SkySample['sun'] = out?.sun ?? [0, 0, 0]
  sun[0] = -Math.cos(angle) * 0.52
  sun[1] = h
  sun[2] = -0.93
  const length = Math.hypot(...sun)
  sun[0] /= length
  sun[1] /= length
  sun[2] /= length
  const rain = Number(weather === 'rain')
  const snow = Number(weather === 'snow')
  const wind = climate.wind * (1 + 0.55 * rain)
  const cloud = weather === 'clear' ? 0.16 : weather === 'fog' ? 0.6 : rain ? 1 : 0.82
  const fog = weather === 'fog' ? 0.065 : rain ? 0.024 : snow ? 0.027 : weather === 'cloudy' ? 0.012 : 0.003
  const amplitude = water.amplitude * (1 + rain * 0.5) * (0.65 + 0.35 * wind)
  const phase = seconds * water.speed * (1 + wind * 0.4)
  const result = out ?? { hour, daylight, dusk, sun, wind, rain, snow, cloud, fog, amplitude, phase }
  if (out) {
    out.hour = hour
    out.daylight = daylight
    out.dusk = dusk
    out.wind = wind
    out.rain = rain
    out.snow = snow
    out.cloud = cloud
    out.fog = fog
    out.amplitude = amplitude
    out.phase = phase
  }
  return result
}

/** 与水面顶点着色器同一波函数；三角形内部的实际绘制高度为顶点的线性插值。 */
export function islandWave(sky: SkySample, x: number, z: number) {
  if (sky.amplitude === 0) {
    return 0
  }
  return sky.amplitude * (0.6 * Math.sin(x * 1.8 + z * 0.8 + sky.phase) + 0.4 * Math.sin(z * 2.4 - x * 0.6 - sky.phase * 1.35))
}
