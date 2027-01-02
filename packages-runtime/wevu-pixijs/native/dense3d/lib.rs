#[cfg(feature = "diagnostic")]
mod diagnostic;
mod dynamics;
mod geometry;
#[cfg(feature = "ordered")]
mod ordered;
#[cfg(feature = "tiered")]
mod tiered;

// 单精度仅供执行效率实验；ABI 3 不与公开的 Float64 状态布局混用。
#[cfg(feature = "single")]
type Real = f32;
#[cfg(not(feature = "single"))]
type Real = f64;

#[cfg(feature = "large")]
#[inline]
fn packed(value: Real) -> f32 {
    #[cfg(feature = "single")]
    {
        value
    }
    #[cfg(not(feature = "single"))]
    {
        value as f32
    }
}

#[inline]
fn sqrt(x: Real) -> Real {
    x.sqrt()
}

use dynamics::Derived;
#[cfg(not(feature = "large"))]
const CAPACITY: usize = 2048;
#[cfg(feature = "large")]
const CAPACITY: usize = 10048; // 10000 动态体和边界，按 64 位对齐。
const WORDS: usize = CAPACITY / 64;
#[cfg(not(feature = "tiered"))]
const BINS: usize = 64;
#[cfg(not(feature = "tiered"))]
const WIDE: usize = u8::MAX as usize;
const CELL: Real = 1.35;
type V = [Real; 3];

// 共享内存中始终保持添加顺序，排序只移动索引。
#[repr(C)]
#[derive(Clone, Copy)]
struct Body {
    position: V,
    velocity: V,
    rotation: V,
    angular_velocity: V,
    half_size: V,
    radius: Real,
    inverse: Real,
    restitution: Real,
    friction: Real,
    axes: [V; 3],
    momentum: V,
    // 复用 ABI 保留槽。旧宿主默认实时导出，只有新宿主会显式请求延迟。
    rotation_mode: Real,
}
const LAZY: Real = 1.;
const DIRTY: Real = 2.;
const _: () = assert!(core::mem::size_of::<Body>() == 32 * core::mem::size_of::<Real>());

#[derive(Default, Clone, Copy)]
struct Contact {
    #[cfg(feature = "tuned")]
    face: usize,
    #[cfg(feature = "tuned")]
    span: Real,
    normal: V,
    point: V,
    points: [V; 9],
    count: usize,
}

#[cfg(not(feature = "tiered"))]
#[derive(Clone, Copy)]
struct Entry {
    low: Real,
    id: usize,
    // 容量不超过 10048，原序号与两个副轴格键合计仍只占四字节。
    rank: u16,
    cells: [u8; 2],
}

// 相邻轮通常只需局部移动；首次排序或主轴改变时限制插入排序的开销。
#[cfg(not(feature = "tiered"))]
fn stable_sort(entries: &mut [Entry]) {
    let mut budget = entries.len() * 4;
    for i in 1..entries.len() {
        let item = entries[i];
        let mut j = i;
        while j > 0 && entries[j - 1].low > item.low {
            entries[j] = entries[j - 1];
            j -= 1;
        }
        entries[j] = item;
        if i - j >= budget {
            entries.sort_unstable_by(|a, b| {
                if a.low == b.low {
                    a.rank.cmp(&b.rank)
                } else {
                    a.low.total_cmp(&b.low)
                }
            });
            break;
        }
        budget -= i - j;
    }
}

#[cfg(not(feature = "tiered"))]
#[repr(transparent)]
struct Grid {
    bits: [[u64; BINS + 1]; WORDS],
}

#[cfg(not(feature = "tiered"))]
impl Grid {
    fn bucket(position: Real, extent: Real) -> usize {
        if extent > CELL * (0.5 - 1e-10) || position.abs() >= (1u64 << 38) as Real {
            return WIDE;
        }
        // 与 disjoint 使用相同容差。低六位为起始格，高两位为超出五格的格数。
        let half = extent * (1. + 1e-12);
        let lo = ((position - half) * (8. / CELL)).floor() as i64;
        let hi = ((position + half) * (8. / CELL)).floor() as i64;
        if hi - lo > 8 {
            return WIDE;
        }
        // 起格 63 且格距 8 时编码与 WIDE 相同，保守走全选，仍用实时 AABB 精筛。
        (lo as usize & (BINS - 1)) | (((hi - lo) as usize).saturating_sub(5) << 6)
    }

    #[cfg_attr(not(feature = "voxel"), inline(always))]
    #[cfg_attr(feature = "voxel", inline(never))]
    fn mark(&mut self, key: usize, index: usize) {
        let row = &mut self.bits[index / 64];
        let bit = 1u64 << (index % 64);
        if key == WIDE {
            row[BINS] |= bit;
            return;
        }
        // 格距限制在 5..=8，标记间距至多 2。取模碰撞只会增加候选。
        let last = key + (key >> 6) + 5;
        for slot in [key, key + 2, key + 4, last - 2, last] {
            row[slot & (BINS - 1)] |= bit;
        }
    }

    #[cfg_attr(not(feature = "voxel"), inline(always))]
    #[cfg_attr(feature = "voxel", inline(never))]
    fn mask(&self, key: usize, word: usize) -> u64 {
        if key == WIDE {
            return u64::MAX;
        }
        let row = &self.bits[word];
        // 两端各读两格：端点在对方区间内必命中；若完全包含对方，
        // 中间未读部分最多 5 格，装不下对方至少占用的 6 格。
        let last = key + (key >> 6) + 5;
        [key, key + 1, last - 1, last]
            .into_iter()
            .fold(row[BINS], |bits, slot| bits | row[slot & (BINS - 1)])
    }
}

#[repr(C)]
struct World {
    bodies: [Body; CAPACITY],
    derived: [Derived; CAPACITY],
    #[cfg(not(feature = "tiered"))]
    order: [Entry; CAPACITY],
    #[cfg(not(feature = "tiered"))]
    high: [Real; CAPACITY],
    #[cfg(not(feature = "tiered"))]
    grids: [Grid; 2],
    #[cfg(feature = "tiered")]
    tiers: tiered::Tiers,
    count: usize,
    contacts: i32,
    candidates: i32,
    ready: bool,
    last_axis: usize,
    touched: [u64; WORDS],
    #[cfg(feature = "large")]
    stream: [[f32; 16]; CAPACITY],
    #[cfg(feature = "large")]
    stream_start: usize,
    #[cfg(feature = "large")]
    compact: bool,
    #[cfg(feature = "large")]
    inspect: bool,
    #[cfg(feature = "large")]
    hits: [u16; CAPACITY],
    #[cfg(feature = "large")]
    trace_contacts: bool,
    #[cfg(feature = "large")]
    gravity_y: Real,
    #[cfg(feature = "large")]
    strict_sweep: bool,
    #[cfg(feature = "diagnostic")]
    probe: diagnostic::Probe,
    #[cfg(feature = "sequential")]
    si: dynamics::sequential::Batch,
}

#[cfg(not(feature = "tiered"))]
#[cfg_attr(feature = "sequential", inline(never))]
fn keys(body: &Body, extent: V, u: usize, v: usize) -> [u8; 2] {
    [
        Grid::bucket(body.position[u], extent[u]) as u8,
        Grid::bucket(body.position[v], extent[v]) as u8,
    ]
}

#[inline(always)]
fn disjoint(a: &Body, b: &Body, ea: V, eb: V, k: usize) -> bool {
    (a.position[k] - b.position[k]).abs() > (ea[k] + eb[k]) * (1. + 1e-12)
}

fn pair(bodies: &mut [Body], a: usize, b: usize) -> (&mut Body, &mut Body) {
    let (left, right) = bodies.split_at_mut(a.max(b));
    let lo = &mut left[a.min(b)];
    let hi = &mut right[0];
    if a < b {
        (lo, hi)
    } else {
        (hi, lo)
    }
}
#[cfg(not(feature = "tiered"))]
impl World {
    #[inline(never)]
    fn index(&mut self) -> (usize, Real) {
        let mut low = [Real::INFINITY; 3];
        let mut high = [Real::NEG_INFINITY; 3];
        for b in &self.bodies[..self.count] {
            for k in 0..3 {
                if b.position[k] < low[k] {
                    low[k] = b.position[k];
                }
                if b.position[k] > high[k] {
                    high[k] = b.position[k];
                }
            }
        }
        let mut axis = 0;
        for k in 1..3 {
            if high[k] - low[k] > high[axis] - low[axis] {
                axis = k;
            }
        }
        (axis, self.sort_intervals(axis))
    }

    fn sort_intervals(&mut self, axis: usize) -> Real {
        let order = &mut self.order[..self.count];
        let mut widest = 0.;
        for (rank, entry) in order.iter_mut().enumerate() {
            entry.rank = rank as u16;
            let center = self.bodies[entry.id].position[axis];
            let extent = self.derived[entry.id].extent[axis];
            entry.low = center - extent;
            self.high[entry.id] = center + extent;
            if extent > widest {
                widest = extent;
            }
        }
        stable_sort(order);
        // 已存储的旧录像依赖严格的主轴截断；不可用新版容差重算其接触轨迹。
        #[cfg(feature = "large")]
        if self.strict_sweep {
            return 0.;
        }
        // 保留精确左端点排序。右端点须覆盖任意一对半径之和的窄相容差。
        widest * 2e-12
    }

    #[inline(never)]
    fn sweep(&mut self, first: bool) -> bool {
        // 在循环外确定三个轴，避免每个候选对重复做动态下标寻址。
        #[cfg(feature = "incremental")]
        let (axis, margin) = if self.si.refitting() {
            self.refit()
        } else {
            self.index()
        };
        #[cfg(not(feature = "incremental"))]
        let (axis, margin) = self.index();
        match axis {
            0 => self.scan::<0, 1, 2>(first, margin),
            1 => self.scan::<1, 2, 0>(first, margin),
            _ => self.scan::<2, 0, 1>(first, margin),
        }
    }

    fn scan<const AXIS: usize, const FIRST: usize, const SECOND: usize>(
        &mut self,
        first: bool,
        margin: Real,
    ) -> bool {
        let (axis, u, v) = (AXIS, FIRST, SECOND);
        // 单步内只有平移修正，双方格键随修正更新并随排序移动；换主轴则不能沿用。
        let rebuild = first || self.last_axis != axis;
        self.last_axis = axis;
        let [gx, gy] = &mut self.grids;
        let words = self.count.div_ceil(64);
        #[cfg(feature = "incremental")]
        let refit = self.si.refitting();
        #[cfg(not(feature = "incremental"))]
        let refit = false;
        #[cfg(feature = "incremental")]
        let reuse = refit && !self.si.rebuilding();
        #[cfg(not(feature = "incremental"))]
        let reuse = false;
        if !reuse {
            gx.bits[..words].fill([0; BINS + 1]);
            gy.bits[..words].fill([0; BINS + 1]);
        }
        let order = &mut self.order[..self.count];
        // 首轮全检；后续轮只跳过双方自上轮以来均未改变的对，位图随排序重映射。
        #[cfg(feature = "ordered")]
        let (mut side, trace) =
            ordered::scratch(&mut self.stream, self.compact && !self.trace_contacts);
        let mut active = [0u64; WORDS];
        for (i, entry) in order.iter_mut().enumerate() {
            let id = entry.id;
            if !first {
                let bit = (self.touched[id / 64] >> (id % 64)) & 1;
                active[i / 64] |= bit << (i % 64);
                if reuse && bit == 0 {
                    continue;
                }
            }
            #[cfg(feature = "ordered")]
            if let Some(slots) = side.as_deref_mut() {
                slots[i].set::<FIRST, SECOND>(&self.bodies[id], self.derived[id].extent);
            }
            #[cfg(feature = "tuned")]
            let rebuild = rebuild
                || (self.si.reusing_keys() && (self.touched[id / 64] >> (id % 64)) & 1 != 0);
            if rebuild || refit {
                entry.cells = keys(&self.bodies[id], self.derived[id].extent, u, v);
            }
            #[cfg(feature = "timed")]
            if !rebuild && self.si.reusing_keys() {
                self.si.stats.keys += 1;
            }
            #[cfg(feature = "incremental")]
            if refit {
                self.si.stats.refreshed += 1;
            }
            let [x, y] = entry.cells;
            gx.mark(x as usize, i);
            gy.mark(y as usize, i);
        }
        #[cfg(feature = "diagnostic")]
        {
            self.probe.axis = axis as u32;
            if self.probe.build_only() {
                return false;
            }
        }
        self.touched.fill(0);
        let mut changed = false;
        let mut hit = Contact::default();
        for i in 0..order.len() {
            let ia = order[i].id;
            let da = &self.derived[ia];
            let mut cell = order[i].cells;
            // 主轴区间冻结到轮末，副轴中心和相交测试始终用实时位置。
            let end = self.high[ia] + margin;
            let mut next = i + 1;
            // 用整字掩码表示 A 是否活跃：全 1 扫描所有 B，全 0 只扫描活跃 B。
            let mut scan_all = if first || active[i / 64] & (1 << (i % 64)) != 0 {
                u64::MAX
            } else {
                0
            };
            'words: while next < order.len() && order[next].low <= end {
                let word = next / 64;
                #[cfg(feature = "diagnostic")]
                {
                    self.probe.words += 1;
                }
                let mut mask = gx.mask(cell[0] as usize, word)
                    & gy.mask(cell[1] as usize, word)
                    & (u64::MAX << (next % 64))
                    & (scan_all | active[word]);
                next = (word + 1) * 64;
                while mask != 0 {
                    let j = word * 64 + mask.trailing_zeros() as usize;
                    if j >= order.len() || order[j].low > end {
                        break 'words;
                    }
                    mask &= mask - 1;
                    #[cfg(feature = "diagnostic")]
                    {
                        self.probe.visits += 1;
                    }
                    let ib = order[j].id;
                    let db = &self.derived[ib];
                    let a = &self.bodies[ia];
                    let b = &self.bodies[ib];
                    let outside = || {
                        disjoint(a, b, da.extent, db.extent, u)
                            | disjoint(a, b, da.extent, db.extent, v)
                    };
                    #[cfg(feature = "ordered")]
                    let separated = match &side {
                        Some(slots) => slots[j].disjoint::<FIRST, SECOND>(a, da.extent),
                        None => outside(),
                    };
                    #[cfg(not(feature = "ordered"))]
                    let separated = outside();
                    if separated || (a.inverse == 0. && b.inverse == 0.) {
                        continue;
                    }
                    if first {
                        self.candidates += 1;
                    }
                    #[cfg(feature = "diagnostic")]
                    {
                        self.probe.candidates += 1;
                    }
                    if (refit || (a.radius == 0. && b.radius == 0.))
                        && disjoint(a, b, da.extent, db.extent, axis)
                    {
                        continue;
                    }
                    #[cfg(feature = "sequential")]
                    if self.si.seen(&mut self.stream, ia, ib) {
                        continue;
                    }
                    #[cfg(feature = "tuned")]
                    if a.radius == 0.
                        && b.radius == 0.
                        && self.si.separated(&mut self.stream, ia, ib, a, b)
                    {
                        continue;
                    }
                    #[cfg(feature = "diagnostic")]
                    self.probe.narrow(a, b);
                    #[cfg(feature = "incremental")]
                    let depth = if self.si.cacheable(a, b) {
                        self.si.persistent(ia, ib, a, b, &mut hit)
                    } else {
                        geometry::collide(a, b, &mut hit)
                    };
                    #[cfg(not(feature = "incremental"))]
                    let depth = geometry::collide(a, b, &mut hit);
                    if depth < 0. {
                        #[cfg(feature = "tuned")]
                        if a.radius == 0. && b.radius == 0. {
                            self.si.remember(&mut self.stream, ia, ib, &hit);
                        }
                        continue;
                    }
                    if first {
                        self.contacts += 1;
                        #[cfg(feature = "large")]
                        if self.inspect {
                            self.hits[ia] = self.hits[ia].saturating_add(1);
                            self.hits[ib] = self.hits[ib].saturating_add(1);
                        }
                    }
                    #[cfg(feature = "sequential")]
                    if self.si.measuring() {
                        if self.contacts as usize > 9 * CAPACITY {
                            return false;
                        }
                        self.stream.as_flattened_mut()[7 * CAPACITY + self.contacts as usize - 1] =
                            packed(depth);
                        continue;
                    } else if self.si.collecting() {
                        if !self
                            .si
                            .push(&mut self.stream, &self.bodies, (ia, ib), &hit, depth)
                        {
                            return false;
                        }
                        continue;
                    } else {
                        self.si.late_contact(
                            &mut self.stream,
                            (ia, ib),
                            core::array::from_fn(|k| a.position[k] - b.position[k]),
                            &hit,
                            depth,
                        );
                    }
                    #[cfg(feature = "large")]
                    if first && self.trace_contacts {
                        #[cfg(feature = "ordered")]
                        let records = &mut *trace;
                        #[cfg(not(feature = "ordered"))]
                        let records = &mut self.stream.as_flattened_mut()[7 * CAPACITY..];
                        let points = if hit.count > 1 {
                            &hit.points[..hit.count]
                        } else {
                            core::slice::from_ref(&hit.point)
                        };
                        for point in points {
                            let offset = 1 + records[0] as usize * 8;
                            let Some(record) = records.get_mut(offset..offset + 8) else {
                                break;
                            };
                            record[0] = ia as f32;
                            record[1] = ib as f32;
                            record[2..5].copy_from_slice(&point.map(packed));
                            record[5..8].copy_from_slice(&hit.normal.map(packed));
                            records[0] += 1.;
                        }
                    }
                    #[cfg(feature = "diagnostic")]
                    self.probe.response(a, b, da, db, &hit, depth);
                    let (a, b) = pair(&mut self.bodies, ia, ib);
                    if !dynamics::solve(a, b, da, db, &hit, depth) {
                        continue;
                    }
                    changed = true;
                    #[cfg(feature = "diagnostic")]
                    {
                        self.probe.changed += 1;
                    }
                    // 静态端不能被冲量或位置修正移动。不要因一个物体碰墙而
                    // 在后续各轮把整面墙上已分离、双方均未变的邻居全唤醒。
                    if b.inverse != 0. {
                        self.touched[ib / 64] |= 1 << (ib % 64);
                        active[j / 64] |= 1 << (j % 64);
                        if depth > 0. {
                            // 本轮只会再次将 B 作为被扫描端；A 后续总是读取实时位置。
                            #[cfg(feature = "ordered")]
                            if let Some(slots) = side.as_deref_mut() {
                                slots[j].set::<FIRST, SECOND>(b, db.extent);
                            }
                            // B 的旧位保留，补上新格。
                            let [x, y] = keys(b, db.extent, u, v);
                            if x != order[j].cells[0] {
                                gx.mark(x as usize, j);
                            }
                            if y != order[j].cells[1] {
                                gy.mark(y as usize, j);
                            }
                            order[j].cells = [x, y];
                        }
                    }
                    if a.inverse == 0. {
                        continue;
                    }
                    self.touched[ia / 64] |= 1 << (ia % 64);
                    let moved = if depth > 0. {
                        keys(a, da.extent, u, v)
                    } else {
                        cell
                    };
                    // A 跨格或从静止转为活跃后，按原序补检同字未处理的位；
                    // 即使只有速度改变，相切对也可能需要冲量。
                    if scan_all == 0 || cell != moved {
                        scan_all = u64::MAX;
                        cell = moved;
                        order[i].cells = moved;
                        #[cfg(feature = "diagnostic")]
                        {
                            self.probe.rescans += 1;
                        }
                        next = j + 1;
                        continue 'words;
                    }
                }
            }
        }
        changed
    }
}

// 只用于单线程 wasm 实例。无宿主导入，入口不会重入；状态指针只在调用之间读写。
// World 只含数字、布尔值及其数组，全零是有效的未初始化世界。
static mut WORLD: World = unsafe { core::mem::zeroed() };

#[no_mangle]
pub extern "C" fn abi() -> i32 {
    if cfg!(feature = "single") {
        3
    } else {
        1 + cfg!(feature = "joints") as i32
    }
}

#[no_mangle]
pub extern "C" fn capacity() -> i32 {
    CAPACITY as i32
}

#[no_mangle]
pub extern "C" fn state() -> i32 {
    unsafe { core::ptr::addr_of_mut!(WORLD.bodies) as i32 }
}

#[cfg_attr(not(feature = "joints"), no_mangle)]
pub extern "C" fn init(count: i32) -> i32 {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(WORLD) };
    w.ready = false;
    #[cfg(feature = "voxel")]
    w.si.reset_probe();
    #[cfg(feature = "incremental")]
    w.si.clear_manifolds();
    w.contacts = 0;
    w.candidates = 0;
    if !(0..=capacity()).contains(&count) {
        return 1;
    }
    w.count = count as usize;
    #[cfg(feature = "large")]
    {
        w.stream_start = w.count;
        w.inspect = false;
        w.trace_contacts = false;
        w.gravity_y = 0.;
        w.strict_sweep = false;
    }
    for id in 0..w.count {
        let Some(data) = dynamics::initialize(&mut w.bodies[id]) else {
            return 2;
        };
        w.derived[id] = data;
        #[cfg(not(feature = "tiered"))]
        {
            w.order[id].id = id;
        }
    }
    #[cfg(feature = "tiered")]
    w.reset_tiers();
    w.ready = true;
    0
}

// 在独立的回放实例建场之后、执行第一条指令之前恢复旧版扫掠语义。
#[cfg(feature = "large")]
#[export_name = "useStrictSweep"]
pub extern "C" fn use_strict_sweep() {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(WORLD) };
    w.strict_sweep = true;
}

#[export_name = "observeRotation"]
pub extern "C" fn observe_rotation(id: usize) {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(WORLD) };
    if let Some(b) = w.bodies.get_mut(id) {
        if w.ready && id < w.count && b.rotation_mode == DIRTY {
            dynamics::euler(b);
        }
        b.rotation_mode = 0.;
    }
}

#[cfg_attr(not(feature = "joints"), no_mangle)]
pub extern "C" fn step(dt: Real, iterations: i32) -> i32 {
    advance(dt, iterations, None, 1)
}

#[cfg(feature = "large")]
#[export_name = "stepDriven"]
pub extern "C" fn step_driven(dt: Real, iterations: i32, x: Real, y: Real, z: Real) -> i32 {
    if ![x, y, z].iter().all(|v| v.is_finite()) {
        return 1;
    }
    advance(dt, iterations, Some([x * dt, y * dt, z * dt]), 1)
}

// 每次最多 32 步，最坏 10048 体全重叠的首轮计数之和仍小于 i32::MAX。
#[cfg(feature = "large")]
#[export_name = "stepBatch"]
pub extern "C" fn step_batch(
    dt: Real,
    iterations: i32,
    x: Real,
    y: Real,
    z: Real,
    steps: i32,
) -> i32 {
    if !(2..=32).contains(&steps) || ![x, y, z].iter().all(|v| v.is_finite()) {
        return 1;
    }
    let impulse = (x != 0. || y != 0. || z != 0.).then_some([x * dt, y * dt, z * dt]);
    advance(dt, iterations, impulse, steps)
}

fn advance(dt: Real, iterations: i32, impulse: Option<V>, steps: i32) -> i32 {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(WORLD) };
    if !w.ready || !dt.is_finite() || dt <= 0. || !(1..=64).contains(&iterations) {
        return 1;
    }
    reset_stats(w);
    for _ in 0..steps {
        #[cfg(not(feature = "tiered"))]
        integrate(w, dt, impulse);
        #[cfg(feature = "tiered")]
        w.integrate_due(dt, impulse);
        #[cfg(feature = "sequential")]
        if dynamics::sequential::run(w, iterations) {
            #[cfg(feature = "tiered")]
            w.finish_tiers();
            continue;
        }
        solve(w, iterations);
        #[cfg(feature = "tiered")]
        w.finish_tiers();
    }
    #[cfg(feature = "large")]
    pack_stream(w);
    0
}

#[inline]
fn reset_stats(w: &mut World) {
    #[cfg(feature = "sequential")]
    {
        w.si.stats = dynamics::sequential::Stats::default();
        #[cfg(feature = "voxel")]
        w.si.reset_probe();
    }
    w.contacts = 0;
    w.candidates = 0;
    #[cfg(feature = "large")]
    if w.inspect {
        w.hits[..w.count].fill(0);
    }
}

#[cfg(not(feature = "tiered"))]
#[inline]
fn integrate(w: &mut World, dt: Real, impulse: Option<V>) {
    #[cfg(feature = "large")]
    let gravity = w.gravity_y * dt;
    #[cfg(feature = "large")]
    if w.trace_contacts {
        w.stream.as_flattened_mut()[7 * CAPACITY] = 0.;
    }
    for i in 0..w.count {
        let body = &mut w.bodies[i];
        #[cfg(feature = "large")]
        if gravity != 0. && body.inverse != 0. {
            body.velocity[1] += gravity;
        }
        if let Some(delta) = impulse {
            if body.inverse != 0. {
                for (axis, value) in delta.iter().enumerate() {
                    body.velocity[axis] += if i & (1 << axis) == 0 {
                        *value
                    } else {
                        -*value
                    };
                }
            }
        }
        dynamics::integrate(body, &mut w.derived[i], dt);
    }
}

#[inline]
fn solve(w: &mut World, iterations: i32) {
    for pass in 0..iterations {
        if !w.sweep(pass == 0) {
            break;
        }
    }
}

#[cfg(feature = "large")]
fn pack_stream(w: &mut World) {
    if w.stream_start < w.count {
        w.pack();
    }
}

// 分析路径只在阶段边界返回宿主读时钟；常规步进仍单次调用、零导入。
#[cfg(feature = "large")]
#[export_name = "profileIntegrate"]
pub extern "C" fn profile_integrate(dt: Real, x: Real, y: Real, z: Real, reset: i32) -> i32 {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(WORLD) };
    if !w.ready || dt <= 0. || ![dt, x, y, z].iter().all(|v| v.is_finite()) {
        return 1;
    }
    if reset != 0 {
        reset_stats(w);
    }
    let impulse = (x != 0. || y != 0. || z != 0.).then_some([x * dt, y * dt, z * dt]);
    #[cfg(not(feature = "tiered"))]
    integrate(w, dt, impulse);
    #[cfg(feature = "tiered")]
    w.integrate_due(dt, impulse);
    0
}

#[cfg(feature = "large")]
#[export_name = "profileSolve"]
pub extern "C" fn profile_solve(iterations: i32) -> i32 {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(WORLD) };
    if !w.ready || !(1..=64).contains(&iterations) {
        return 1;
    }
    // 分段接口在 profilePack 之前允许宿主读取上一帧，不能复用其位姿区。
    #[cfg(feature = "sequential")]
    w.si.profile_fallback();
    solve(w, iterations);
    #[cfg(feature = "tiered")]
    w.finish_tiers();
    0
}

#[cfg(feature = "large")]
#[export_name = "profilePack"]
pub extern "C" fn profile_pack() {
    pack_stream(unsafe { &mut *core::ptr::addr_of_mut!(WORLD) });
}

// 局部基向量是矩阵的列。选最大分量解四元数，避免半周旋转时除以接近零的 w。
#[cfg(feature = "large")]
fn quaternion([x, y, z]: [V; 3]) -> [f32; 4] {
    let trace = x[0] + y[1] + z[2];
    let q = if trace > 0. {
        [y[2] - z[1], z[0] - x[2], x[1] - y[0], 1. + trace]
    } else if x[0] >= y[1] && x[0] >= z[2] {
        [
            1. + x[0] - y[1] - z[2],
            x[1] + y[0],
            x[2] + z[0],
            y[2] - z[1],
        ]
    } else if y[1] >= z[2] {
        [
            x[1] + y[0],
            1. + y[1] - x[0] - z[2],
            y[2] + z[1],
            z[0] - x[2],
        ]
    } else {
        [
            x[2] + z[0],
            y[2] + z[1],
            1. + z[2] - x[0] - y[1],
            x[1] - y[0],
        ]
    };
    let inv = 1. / sqrt(q.iter().map(|v| v * v).sum());
    q.map(|v| packed(v * inv))
}

#[cfg(feature = "large")]
impl World {
    fn pack(&mut self) {
        if self.compact {
            // 前七个分量属于位姿，后方的接触或副轴暂存区不参与打包。
            let (poses, _) = self.stream.as_flattened_mut()[..7 * CAPACITY].as_chunks_mut::<7>();
            for (body, dst) in self.bodies[self.stream_start..self.count].iter().zip(poses) {
                dst[..3].copy_from_slice(&body.position.map(packed));
                dst[3..].copy_from_slice(&quaternion(body.axes));
            }
            return;
        }
        for (body, dst) in self.bodies[self.stream_start..self.count]
            .iter()
            .zip(&mut self.stream)
        {
            for k in 0..3 {
                let [x, y, z] = body.axes[k];
                let r = body.half_size[k];
                let i = k * 4;
                dst[i] = packed(x * r);
                dst[i + 1] = packed(y * r);
                dst[i + 2] = packed(z * r);
                dst[i + 3] = packed(body.position[k]);
                dst[12 + k] = packed(-0.42 * x + 0.8 * y + 0.42 * z);
            }
            dst[15] = if body.radius > 0. { 1. } else { 0. };
        }
    }
}

// 仅显式订阅时打包连续尾段，初始帧及每次求解后均可直接上传。
#[cfg(feature = "large")]
#[no_mangle]
pub extern "C" fn instances(start: usize) -> i32 {
    subscribe(start, false)
}

#[cfg(feature = "large")]
#[no_mangle]
pub extern "C" fn poses(start: usize) -> i32 {
    subscribe(start, true)
}

#[cfg(feature = "large")]
fn subscribe(start: usize, compact: bool) -> i32 {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(WORLD) };
    if !w.ready
        || start >= w.count
        || (w.stream_start != w.count && (start != w.stream_start || compact != w.compact))
    {
        return 0;
    }
    w.compact = compact;
    w.stream_start = start;
    w.pack();
    w.stream.as_ptr() as i32
}

// 位姿流每体仅需 7 个浮点数，余下的 9 个复用作调试流；矩阵模式不可订阅。
#[cfg(feature = "large")]
#[export_name = "contactPoints"]
pub extern "C" fn contact_points(enabled: i32) -> i32 {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(WORLD) };
    if !w.ready || !w.compact || w.stream_start == w.count {
        return 0;
    }
    w.trace_contacts = enabled != 0;
    let records = &mut w.stream.as_flattened_mut()[7 * CAPACITY..];
    records[0] = 0.;
    records.as_ptr() as i32
}

#[cfg(feature = "large")]
#[export_name = "setDynamics"]
pub extern "C" fn set_dynamics(gravity_y: Real, restitution: Real, friction: Real) -> i32 {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(WORLD) };
    if !w.ready
        || !gravity_y.is_finite()
        || !(0.0..=1.0).contains(&restitution)
        || !friction.is_finite()
        || friction < 0.
    {
        return 1;
    }
    w.gravity_y = gravity_y;
    for body in &mut w.bodies[..w.count] {
        body.restitution = restitution;
        body.friction = friction;
    }
    0
}

// 与 contacts 同口径：每个子步的首轮窄相命中。按原始槽位计数，不改变求解顺序。
#[cfg(feature = "large")]
#[export_name = "contactCounts"]
pub extern "C" fn contact_counts(enabled: i32) -> i32 {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(WORLD) };
    w.inspect = enabled != 0;
    if w.inspect {
        w.hits[..w.count].fill(0);
    }
    w.hits.as_ptr() as i32
}

// 连续两个 i32，宿主可在 step 后直接观测，避免为计数再次跨桥。
#[no_mangle]
pub extern "C" fn stats() -> i32 {
    unsafe { core::ptr::addr_of!(WORLD.contacts) as i32 }
}
