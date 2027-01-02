import type { StepSummary } from './tierScene'

export const population = 10000
export const modeLabel = (full: boolean) => full ? 'P20-3 全量' : 'P20-8 分级'
const fmt = (value: number) => value.toFixed(2)

/** 空间层在两个时刻之间会变动，按每层体步数 / 该层实际驻留体秒计频。 */
export function tierStats(start: number, full: boolean) {
  let previous = start
  let offered = start
  let count = 0
  let frames = 0
  let interpolated = 0
  let repeated = 0
  let lastPhase = 1
  let uploads = 0
  let slow = 0
  let active = 0
  let peak = 0
  let wakes = 0
  let promoted = 0
  let contacts = 0
  let fallback = 0
  let cost = 0
  let last: StepSummary | undefined
  const integrated = new Float64Array(3)
  const exposure = new Float64Array(4)
  const intervals: number[] = []
  return {
    receive(row: StepSummary, now: number) {
      const v = row.levels
      if (row.tick !== count + 1 || now < offered || v.length !== 11
        || v[0]! + v[1]! + v[2]! + v[3]! !== population || v[7]! > population
        || v[4]! + v[5]! + v[6]! + v[8]! !== v[7]!) {
        throw new Error('物理帧次序或分层计数异常')
      }
      const span = now - offered
      for (let i = 0; i < 4; i++) {
        exposure[i] = exposure[i]! + span * v[i]!
        if (i < 3) {
          integrated[i] = integrated[i]! + v[i + 4]!
        }
      }
      active += v[7]!
      peak = Math.max(peak, v[7]!)
      wakes += v[8]!
      promoted += v[10]!
      fallback += row.fallback
      cost += row.cost
      contacts += row.contacts
      offered = now
      last = row
      count++
    },
    draw(now: number, alpha: number, fresh: boolean) {
      if (now < previous) {
        throw new Error('画布时钟回退')
      }
      const interval = now - previous
      if (interval > 100 / 3) {
        slow++
      }
      intervals.push(interval)
      frames++
      if (fresh) {
        uploads++
      }
      if (fresh ? alpha === 0 && lastPhase === 1 : alpha === lastPhase) {
        repeated++
      }
      else if (alpha > 0 && alpha < 1) {
        interpolated++
      }
      lastPhase = alpha
      previous = now
    },
    read(now: number, final = false) {
      const duration = now - start
      const seconds = duration / 1000
      if (!last || seconds <= 0 || !frames) {
        return undefined
      }
      const hz = Array.from(integrated, (steps, i) => {
        // 最后一个物理回包之后的等待也属于测量窗口，不能抹去停顿。
        const resident = exposure[i]! + (now - offered) * last!.levels[i]!
        return resident ? fmt(steps * 1000 / resident) : '—'
      })
      const [near, mid, far, sleeping, , , , live, , islands] = last.levels
      const fps = fmt(frames / seconds)
      const rate = fmt(count / seconds)
      const layers = full ? `全量 ${population} · 每步均参与积分` : `近 ${near} · 中 ${mid} · 远 ${far} · 眠 ${sleeping}`
      const levels = full ? `全量物理 ${rate} Hz` : `实测 Hz · 近 ${hz[0]} / 中 ${hz[1]} / 远 ${hz[2]}`
      const status = full ? `活跃 ${live}` : `活跃 ${live} · 活跃岛 ${islands} · 焦点 Z ${last.focus.toFixed(1)}`
      const details = `${layers}\n${levels}\n${status}`
      let report = ''
      if (final) {
        const sorted = intervals.sort((a, b) => a - b)
        const percentile = (q: number) => sorted[Math.ceil(frames * q) - 1]
        report = `${modeLabel(full)} · ${population} 体 · 精确预热 60 步 · 固定 1/60 秒 · 4 轮 SI · 渲染目标 60 Hz
采样 ${duration} ms · 渲染提交 ${fps} FPS · 新物理快照 ${rate} Hz
${details}
提交 ${frames} 帧 · 中间插值 ${interpolated} · 重复 ${repeated} · 上传 ${uploads} · 快照 ${count}
提交间隔 P95/P99 ${percentile(0.95)}/${percentile(0.99)} ms · 慢帧 ${slow}（${fmt(100 * slow / frames)}%）
Worker 均值 ${fmt(cost / count)} ms/步 · 接触 ${fmt(contacts / count)}/步 · SI 回退 ${fallback}
活跃均值/峰值 ${fmt(active / count)}/${peak} · 输入 ${last.input} 次${full ? '' : ` · 碰撞唤醒 ${wakes} 体次 · 升级 ${promoted} 体次`}
${full ? '全场持续施力。' : '焦点带持续施力，近中场深度回正，中远场慢时钟，远场阻尼休眠。分层 Hz 按驻留体秒计，人数为最后一步积分前分布。'}渲染含插值和重复提交，不是屏幕刷新率。`
      }
      return { fps, rate, details, report, active: live!, tick: count, seconds }
    },
  }
}
