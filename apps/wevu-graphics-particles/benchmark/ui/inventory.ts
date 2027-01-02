import type { Container2D } from '@wevu/pixijs/2d'
import type { UIFrame, UIKeyboardHost, UIModal, UIVirtualList } from '@wevu/pixijs/ui'
import { createGameUI, createVirtualList, layoutUI } from '@wevu/pixijs/ui'

const names = ['星火短刃', '潮汐护盾', '晨星吊坠', '雪原长剑', '余烬圆盾', '月光棱镜', '琥珀佩剑', '岩心甲盾', '深海晶石']
const kinds = ['全部', '武器', '防具', '饰品']
const tints = ['#ffbc75', '#77e2d0', '#bca3ff']
const pale = '#f5f8ff'
const dim = '#a7b9d7'
const panel = '#1b2c49'
const night = '#10192f'
const mint = '#7ee6cf'
const gold = '#ffcc80'
const total = 10000
const rowHeight = 64
const zero: UIFrame = { x: 0, y: 0, width: 0, height: 0 }

function icon(parent: Container2D, kind: number, x: number, y: number) {
  const tile = parent.group({ x, y, pickable: false })
  const color = tints[kind]!
  tile.rect({ width: 44, height: 44, color: night, cornerRadius: 10 })
  if (kind === 0) {
    tile.polygon([13, 26, 28, 9, 36, 7, 34, 16, 19, 31], { color })
    tile.polygon([16, 28, 36, 7, 34, 16, 19, 31], { color: '#ef8756' })
    tile.polygon([7, 34, 16, 24, 20, 28, 11, 38], { color: dim })
    tile.polygon([8, 22, 11, 19, 26, 34, 23, 37], { color: gold })
  }
  else if (kind === 1) {
    tile.polygon([8, 12, 22, 6, 36, 12, 34, 27, 22, 38, 10, 27], { color })
    tile.polygon([12, 15, 22, 11, 32, 15, 30, 25, 22, 33, 14, 25], { color: '#207d88' })
    tile.polygon([22, 11, 32, 15, 30, 25, 22, 33], { color: '#45b4ab' })
    tile.polygon([22, 15, 26, 21, 22, 27, 18, 21], { color: pale })
  }
  else {
    tile.polygon([6, 17, 14, 8, 30, 8, 38, 17, 22, 37], { color })
    tile.polygon([6, 17, 17, 17, 22, 37], { color: '#957de8' })
    tile.polygon([27, 17, 38, 17, 22, 37], { color: '#7959c0' })
    tile.polygon([14, 8, 17, 17, 6, 17], { color: pale })
    tile.polygon([17, 17, 22, 8, 27, 17], { color: '#e3ddff' })
  }
  return tile
}
function nameOf(id: number) {
  return names[id % names.length]!
}
function serial(id: number) {
  return String(id + 1).padStart(5, '0')
}
function power(id: number) {
  return 12 + id * 13 % 89
}

/** 场景图由调用方挂载到渲染器；不依赖页面或具体画布宿主。 */
export function createInventory(width: number, height: number, keyboard?: UIKeyboardHost) {
  const ui = createGameUI({ width, height, keyboard })
  const { content } = ui
  const header = content.group()
  const title = header.text('星港行囊', { y: 17, font: 'bold 25px sans-serif', color: pale, baseline: 'middle' })
  const subtitle = header.text('', { y: 47, font: '13px sans-serif', color: dim, baseline: 'middle' })
  const score = header.text('', { y: 18, font: 'bold 16px sans-serif', color: gold, align: 'right', baseline: 'middle' })
  const capacity = header.text('', { y: 47, font: '12px sans-serif', color: mint, align: 'right', baseline: 'middle' })
  let category = 0
  let dialog: UIModal | undefined
  let preview = -1
  let feedback = '点选装备，查看属性'
  let list: UIVirtualList
  const equipped = [-1, -1, -1]
  const results: number[] = []
  let filtered = false
  let count = total
  let search: ReturnType<typeof ui.input>
  const clear = ui.button(content, zero, { label: '清空', disabled: true, onPress() {
    search.field.setValue('')
  } })
  function createTabs(select: (index: number) => void) {
    return kinds.map((label, i) => {
      const tab = ui.button(content, zero, { label, onPress() {
        select(i)
      } })
      const bar = tab.view.rect({ x: 8, y: 32, width: 32, height: 3, color: mint, pickable: false })
      return { tab, bar }
    })
  }
  let tabs: ReturnType<typeof createTabs>
  const footer = content.group()
  const previous = ui.button(footer, zero, { label: '回顶部', onPress: () => list.scroll.scrollTo(0) })
  const bottom = ui.button(footer, zero, { label: '到末尾', onPress() {
    if (count) {
      list.scrollToIndex(count - 1, 'end')
    }
  } })
  const range = footer.text('', { color: dim, align: 'center', baseline: 'middle', font: '12px sans-serif' })
  const empty = content.text('没有匹配的装备', { color: dim, align: 'center', baseline: 'middle', font: '15px sans-serif' })

  function updateLoadout() {
    capacity.text = `装备 ${equipped.filter(id => id >= 0).length} / 3`
    score.text = `战力  ${equipped.reduce((sum, id) => id < 0 ? sum : sum + power(id), 0)}`
  }
  function status() {
    const start = list.first + 1
    const end = list.last + 1
    const panelText = count ? `${start}–${end} / ${count}` : '0 件'
    if (range.text !== panelText) {
      range.text = panelText
    }
    subtitle.text = feedback
    previous.setDisabled(list.scroll.offset <= 0)
    bottom.setDisabled(list.scroll.offset >= list.scroll.maxOffset)
    clear.setDisabled(!search.field.value)
    empty.visible = !count
  }
  function applyFilter(text: string) {
    const keyword = text.trim()
    filtered = !!keyword || category !== 0
    results.length = 0
    if (filtered) {
      for (let id = 0; id < total; id++) {
        if ((!category || id % 3 === category - 1) && (!keyword || nameOf(id).includes(keyword) || serial(id).includes(keyword))) {
          results.push(id)
        }
      }
    }
    count = filtered ? results.length : total
    list.scroll.scrollTo(0)
    list.setCount(count)
    list.refresh()
    for (let i = 0; i < tabs.length; i++) {
      const { tab, bar } = tabs[i]!
      bar.visible = i === category
      tab.label.color = i === category ? mint : dim
    }
    feedback = filtered ? `找到 ${count} 件装备` : '点选装备，查看属性'
    status()
  }

  function open(id: number) {
    const slot = id % 3
    const old = equipped[slot]!
    const remove = old === id
    const w = Math.min(314, width - 22)
    const h = 248
    const box = ui.modal({ x: (width - w) / 2, y: (height - h) / 2, width: w, height: h }, {
      panel,
      dismissOnBackdrop: true,
      onClose() {
        preview = -1
        dialog = undefined
      },
    })
    preview = id
    dialog = box
    const pane = box.content
    pane.text(`${kinds[slot + 1]}    /    ${serial(id)}`, { x: 20, y: 28, color: mint, font: 'bold 13px sans-serif' })
    icon(pane, slot, 20, 48)
    pane.text(nameOf(id), { x: 78, y: 67, color: pale, font: 'bold 18px sans-serif' })
    pane.text(`战力  +${power(id)}`, { x: 78, y: 90, color: gold, font: 'bold 14px sans-serif' })
    pane.rect({ x: 20, y: 112, width: w - 40, height: 1, color: '#385575' })
    pane.text(remove ? '卸下后该栏位将空置' : old < 0 ? '当前栏位空闲' : `将替换 ${nameOf(old)} · ${serial(old)}`, { x: 20, y: 141, color: pale, font: '14px sans-serif', maxWidth: w - 40 })
    const diff = remove ? -power(id) : power(id) - (old < 0 ? 0 : power(old))
    pane.text(`战力变化  ${diff > 0 ? '+' : ''}${diff}`, { x: 20, y: 165, color: diff < 0 ? '#ffaaa0' : mint, font: '14px sans-serif' })
    ui.button(pane, { x: 20, y: 187, width: (w - 50) / 2, height: 42 }, { label: '取消', color: '#314767', onPress: box.close })
    ui.button(pane, { x: (w + 10) / 2, y: 187, width: (w - 50) / 2, height: 42 }, {
      label: remove ? '确认卸下' : old < 0 ? '确认装备' : '替换装备',
      color: gold,
      pressedColor: '#e7a959',
      textColor: '#382912',
      onPress() {
        equipped[slot] = remove ? -1 : id
        updateLoadout()
        feedback = `${remove ? '已卸下' : '已装备'} ${nameOf(id)}`
        box.close()
        list.refresh()
        status()
      },
    })
  }
  tabs = createTabs((i) => {
    category = i
    applyFilter(search.field.value)
  })
  search = ui.input(content, zero, { placeholder: '搜索名称或编号', maxLength: 18, font: '14px sans-serif', onChange: applyFilter })
  list = createVirtualList(content, zero, {
    count,
    rowHeight,
    overscan: 1,
    create(parent, scroll) {
      let id = 0
      const row = ui.button(parent, zero, { scroll, color: panel, pressedColor: '#314767', onPress: () => open(id) })
      const icons = tints.map((_, i) => icon(row.view, i, 8, 7))
      const heading = row.view.text('', { x: 64, y: 23, font: 'bold 15px sans-serif', color: pale })
      const code = row.view.text('', { x: 64, y: 44, font: '12px sans-serif', color: dim })
      const rating = row.view.text('', { y: 23, font: 'bold 14px sans-serif', color: gold, align: 'right' })
      const badge = row.view.text('', { y: 44, font: '12px sans-serif', align: 'right' })
      return {
        bind(index, rowWidth) {
          id = filtered ? results[index]! : index
          const slot = id % 3
          const worn = equipped[slot] === id
          for (let i = 0; i < icons.length; i++) {
            icons[i]!.visible = i === slot
          }
          row.setFrame({ x: 0, y: 0, width: rowWidth, height: rowHeight - 6 })
          heading.text = nameOf(id)
          heading.maxWidth = Math.max(1, rowWidth - 144)
          code.text = `${kinds[slot + 1]} · ${serial(id)}`
          rating.x = badge.x = rowWidth - 14
          rating.text = `+${power(id)}`
          badge.color = worn ? mint : dim
          badge.text = worn ? '已装备' : '查看 ›'
        },
        dispose: row.dispose,
      }
    },
  })
  const release = ui.attachScroll(list.scroll)
  function resize(w: number, h: number) {
    if (!Number.isFinite(w + h) || w < 240 || h < 340) {
      throw new RangeError('Inventory needs at least 240 × 340 logical pixels')
    }
    width = w
    height = h
    dialog?.close()
    ui.resize(w, h)
    layoutUI({ x: 0, y: 0, width: w, height: h }, {
      gap: 10,
      children: [
        { height: 58, apply(frame) {
          title.maxWidth = frame.width - 112
          subtitle.maxWidth = frame.width - 96
          score.x = capacity.x = frame.width - 4
        } },
        { height: 42, direction: 'row', gap: 8, children: [{ grow: 1, apply: search.setFrame }, { width: 66, apply: clear.setFrame }] },
        { height: 36, direction: 'row', gap: 6, children: tabs.map(({ tab, bar }) => ({ grow: 1, apply(frame) {
          tab.setFrame(frame)
          bar.width = frame.width - 16
        } })) },
        { grow: 1, apply(frame) {
          list.scroll.setFrame(frame)
          empty.x = frame.width / 2
          empty.y = frame.y + frame.height / 2
        } },
        { height: 42, apply(frame) {
          previous.setFrame({ ...frame, width: 68 })
          bottom.setFrame({ ...frame, x: frame.width - 68, width: 68 })
          range.x = frame.width / 2
          range.y = frame.y + frame.height / 2
          range.maxWidth = frame.width - 146
        } },
      ],
    })
    status()
  }
  updateLoadout()
  resize(width, height)
  applyFilter('')
  return {
    ui,
    list,
    search,
    resize,
    get preview() { return preview },
    get category() { return category },
    get count() { return count },
    get equipped(): readonly number[] { return equipped },
    get power() { return score.text },
    get message() { return feedback },
    pointer(...args: Parameters<typeof ui.pointer>) {
      const consumed = ui.pointer(...args)
      status()
      return consumed
    },
    dispose() {
      release()
      list.dispose()
      ui.dispose()
    },
  }
}
