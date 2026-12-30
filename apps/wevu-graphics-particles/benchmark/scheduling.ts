type Tick = (timestamp?: number) => void

export interface Driver {
  name: string
  start: (frame: Tick) => () => void
  /** 由位姿流驱动的节拍器每收到一张新快照获得一次绘制机会。 */
  offer?: () => void
}

interface FrameHost {
  requestAnimationFrame?: (callback: Tick) => number
  cancelAnimationFrame?: (handle: number) => void
}

export function frameDrivers(canvas: FrameHost, now: () => number, page?: Driver) {
  const drivers: Driver[] = []
  function pair(prefix: string, host: FrameHost) {
    if (typeof host.requestAnimationFrame !== 'function' || typeof host.cancelAnimationFrame !== 'function') {
      return
    }
    const request = host.requestAnimationFrame.bind(host)
    const cancel = host.cancelAnimationFrame.bind(host)
    for (const early of [false, true]) {
      drivers.push({
        name: prefix + (early ? '首' : '尾'),
        start(frame) {
          let active = true
          let id: number
          function tick(timestamp?: number) {
            if (!active) {
              return
            }
            if (early) {
              id = request(tick)
            }
            frame(timestamp)
            if (active && !early) {
              id = request(tick)
            }
          }
          id = request(tick)
          return () => {
            active = false
            cancel(id)
          }
        },
      })
    }
  }
  if (typeof requestAnimationFrame === 'function' && typeof cancelAnimationFrame === 'function') {
    pair('全局', {
      requestAnimationFrame: tick => requestAnimationFrame(tick),
      cancelAnimationFrame: id => cancelAnimationFrame(id),
    })
  }
  pair('画布', canvas)
  for (const mode of ['尾', '首', '补偿']) {
    drivers.push({
      name: `定时${mode}`,
      start(frame) {
        let active = true
        let id: ReturnType<typeof setTimeout>
        function tick() {
          if (!active) {
            return
          }
          const start = now()
          if (mode === '首') {
            id = setTimeout(tick, 16)
          }
          frame()
          if (active && mode !== '首') {
            const work = mode === '补偿' ? Math.max(0, Math.floor(now() - start)) : 0
            id = setTimeout(tick, Math.max(1, 16 - work))
          }
        }
        id = setTimeout(tick, 16)
        return () => {
          active = false
          clearTimeout(id)
        }
      },
    })
  }
  if (page) {
    drivers.push(page)
  }
  return drivers
}

/** 无新位姿时不空转；迟到的包到达后立即补上一次绘制，不等下一整个周期。 */
export function realtimeFrames(now: () => number): Driver {
  const period = 1000 / 60
  const driver: Driver = {
    name: '墙钟节拍 60 Hz',
    start(frame) {
      let active = true
      let timer: ReturnType<typeof setTimeout> | undefined
      let pending = 0
      let due = now() + period
      function tick() {
        if (!active || !pending) {
          return
        }
        const current = now()
        // 抵消定时抖动。长停顿后从实际时刻重新定锚，不突发追帧。
        due = (Math.abs(current - due) < period / 2 ? due : current) + period
        pending--
        if (pending) {
          timer = setTimeout(tick, Math.round(due - current))
        }
        frame()
        if (!pending) {
          timer = undefined
        }
      }
      driver.offer = () => {
        if (!active) {
          return
        }
        pending++
        const gap = due - now()
        if (gap >= 0.5 && gap <= period * 2) {
          if (pending === 1) {
            timer = setTimeout(tick, Math.round(gap))
          }
          return
        }
        // 到期时消息可能比定时器先被派发。消费队首而不是最新包，并取消原绘制机会。
        if (timer !== undefined) {
          clearTimeout(timer)
        }
        tick()
      }
      return () => {
        active = false
        driver.offer = undefined
        if (timer !== undefined) {
          clearTimeout(timer)
        }
      }
    },
  }
  return driver
}

type Path = 'indexed' | 'instanced' | 'direct' | 'orbit'

export interface Trial {
  amount: number
  driver: Driver
  path: Path
}

export function planTrials(version: string, drivers: Driver[]): Trial[] {
  const loads = [1000, 5000, 10000, 16384]
  if (version === 'P3-0') {
    return loads.flatMap((amount, stage) => drivers.map((_, i): Trial => ({
      amount,
      driver: drivers[(i + stage) % drivers.length]!,
      path: 'indexed',
    })))
  }
  if (version === 'P3-1') {
    const clocks = drivers.filter(d => d.name === '画布尾' || d.name === '页面')
    return loads.flatMap((amount, stage) => clocks.flatMap((driver, i): Trial[] => {
      const first = (stage + i) % 2 === 0
      return [
        { amount, driver, path: first ? 'instanced' : 'indexed' },
        { amount, driver, path: first ? 'indexed' : 'instanced' },
      ]
    }))
  }
  const driver = drivers.find(d => d.name === '画布尾') ?? drivers.find(d => d.name === '页面')!
  const paths: Path[] = ['instanced', 'direct', 'orbit']
  return loads.flatMap((amount, stage) => paths.map((_, i) => ({
    amount,
    driver,
    path: paths[(stage + i) % paths.length]!,
  })))
}

export function pathLabel(path: Path, backend: string) {
  if (path === 'indexed') {
    return '索引'
  }
  if (path === 'instanced') {
    return backend === 'instanced' ? '实例' : '实例回退'
  }
  if (path === 'direct') {
    return backend === 'instanced' ? '直写' : '直写回退'
  }
  return backend === 'instanced' ? 'GPU轨道' : '轨道回退'
}

export interface Sample {
  orbit: number
  apply: number
  pack: number
  submit: number
  work: number
}

// 每次回调只结算上一帧，确保分段耗时与对应帧间隔一一匹配。
export function measure(now: () => number, draw: (time: number, sample: Sample) => void, warmup: number, duration: number, physics?: { readonly steps: number, readonly candidatePairs: number, readonly contacts: number }) {
  let steps = 0
  let pairs = 0
  let contacts = 0
  const intervals = new Float64Array(4096)
  const sample: Sample = { orbit: 0, apply: 0, pack: 0, submit: 0, work: 0 }
  let origin: number | undefined
  let previous = 0
  let elapsed = 0
  let count = 0
  let slow = 0
  let orbit = 0
  let apply = 0
  let pack = 0
  let submit = 0
  let work = 0
  let time = 0
  return () => {
    const start = now()
    origin ??= start
    const delta = start - previous
    if (!Number.isFinite(start) || delta < 0) {
      throw new Error('时钟异常')
    }
    if (previous >= origin + warmup && delta > 0) {
      if (count === intervals.length) {
        throw new Error('超过采样容量')
      }
      intervals[count++] = delta
      elapsed += delta
      if (delta > 33.3) {
        slow++
      }
      orbit += sample.orbit
      apply += sample.apply
      pack += sample.pack
      submit += sample.submit
      work += sample.work
      if (physics) {
        steps += physics.steps
        pairs += physics.candidatePairs
        contacts += physics.contacts
      }
      if (elapsed >= duration) {
        const ordered = intervals.subarray(0, count).sort()
        const quantile = (p: number) => ordered[Math.ceil(count * p) - 1]!.toFixed(1)
        const means = [orbit, apply, pack, submit, work, elapsed - work].map(ms => (ms / count).toFixed(2))
        const result = [(1000 * count / elapsed).toFixed(1), quantile(0.5), quantile(0.95), quantile(0.99), `${(100 * slow / count).toFixed(1)}%`, ...means, count]
        if (physics) {
          result.push((steps / count).toFixed(2), ...[pairs, contacts, apply].map(value => steps ? (value / steps).toFixed(2) : '—'))
          // 用实际经过时间作分母，暴露长帧被动画时钟截断后的模拟降速。
          result.push((1000 * steps / elapsed).toFixed(1))
        }
        return result.join(' / ')
      }
    }
    if (start !== origin) {
      time += Math.min(0.05, delta / 1000)
    }
    previous = start
    draw(time, sample)
    sample.work = now() - start
  }
}
