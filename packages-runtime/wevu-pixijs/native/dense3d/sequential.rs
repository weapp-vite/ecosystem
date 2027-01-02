//! 仅显式启用的紧凑位姿内核。每步冻结一次接触，速度迭代完成后才更新位置。
use super::{add, dot, normalize, relative, sqrt, sub, Body, Contact, Endpoint, V};
use crate::{pair, Real, World, CAPACITY, WORDS};

#[cfg(feature = "incremental")]
#[path = "incremental.rs"]
mod incremental;
#[cfg(feature = "tuned")]
#[path = "reuse.rs"]
mod reuse;
#[cfg(feature = "timed")]
#[path = "stages.rs"]
mod stages;

#[cfg(feature = "voxel")]
#[path = "voxel.rs"]
mod voxel;

const KEYS: u32 = 1;
#[cfg(feature = "tuned")]
const CERTIFICATES: u32 = 2;
const VELOCITY: u32 = 4;
const HEADER: usize = 5;
const POINT: usize = 7;
const TABLE: usize = 1 << 14;
const LIMIT: usize = CAPACITY * 8 - 1 - TABLE;
const BITS: usize = 14;
const SLOW: usize = 0;
const COLLECT: usize = 1;
const REPAIR: usize = 2;
const MEASURE: usize = 3;
const FINAL: usize = 4;
const _: () = assert!(CAPACITY < (1 << BITS) && CAPACITY * 8 / (HEADER + POINT) < TABLE / 2);

#[repr(C)]
#[derive(Default)]
pub(crate) struct Stats {
    steps: u32,
    overflow: u32,
    incompatible: u32,
    pairs: u32,
    points: u32,
    repairs: u32,
    skipped: u32,
    peak_bytes: u32,
    mixed: u32,
    #[cfg(feature = "voxel")]
    grid: voxel::Counters,
    #[cfg(feature = "incremental")]
    refits: u32,
    #[cfg(feature = "incremental")]
    pub refreshed: u32,
    #[cfg(feature = "incremental")]
    reused: u32,
    #[cfg(feature = "incremental")]
    pruned: u32,
    #[cfg(feature = "incremental")]
    deep: u32,
    #[cfg(feature = "timed")]
    pub keys: u32,
    #[cfg(feature = "timed")]
    saved: u32,
    #[cfg(feature = "timed")]
    rejected: u32,
    #[cfg(feature = "timed")]
    skipped_points: u32,
}

#[derive(Default)]
pub(crate) struct Batch {
    pub enabled: bool,
    #[cfg(feature = "voxel")]
    grid: voxel::Options,
    #[cfg(feature = "incremental")]
    plan: incremental::Plan,
    #[cfg(feature = "incremental")]
    deep: bool,
    #[cfg(feature = "timed")]
    next: u32,
    #[cfg(feature = "timed")]
    iterations: i32,
    #[cfg(feature = "timed")]
    options: u32,
    pub stats: Stats,
    phase: usize,
    used: usize,
    groups: usize,
    points: usize,
}

// 只在 step 内访问。此时无接触追踪，求解结束的 pack_stream 会重写整个已订阅位姿。
fn arena(stream: &mut [[f32; 16]; CAPACITY]) -> &mut [Real] {
    // SAFETY: 浮点类型接受所有位模式；独占借用，按对齐结果的实际长度判断容量。
    unsafe { stream.as_flattened_mut().align_to_mut::<Real>().1 }
}

fn key(i: usize, j: usize) -> usize {
    (i.min(j) << BITS) | i.max(j)
}

// 一对刚体只占一个键。0 代表空槽（不会产生自身碰撞），冲突时逐项比较完整键。
// 两个 14 位体号和锚点数共 32 位，不能把它们转成只有 24 位尾数的浮点数。
// 单精度模式只按位搬运整数标记，不做任何浮点运算。
#[inline]
fn encode(word: usize) -> Real {
    #[cfg(feature = "single")]
    {
        Real::from_bits(word as u32)
    }
    #[cfg(not(feature = "single"))]
    {
        word as Real
    }
}

#[inline]
fn decode(value: Real) -> usize {
    #[cfg(feature = "single")]
    {
        value.to_bits() as usize
    }
    #[cfg(not(feature = "single"))]
    {
        value as usize
    }
}

fn slot(table: &[Real], id: usize) -> usize {
    let mut at = (id as u32).wrapping_mul(2_654_435_769) as usize >> 18;
    while decode(table[at]) != 0 && decode(table[at]) != id {
        at = (at + 1) & (TABLE - 1);
    }
    at
}

fn store_header(
    data: &mut [Real],
    (i, j): (usize, usize),
    delta: V,
    hit: &Contact,
    depth: Real,
    points: usize,
) {
    data[0] = encode(((i << BITS | j) << 4) | points);
    data[1..4].copy_from_slice(&hit.normal);
    data[4] = dot(delta, hit.normal) + depth;
}

impl Batch {
    #[inline(always)]
    fn uses(&self, flag: u32) -> bool {
        #[cfg(feature = "timed")]
        {
            self.options & flag != 0
        }
        #[cfg(not(feature = "timed"))]
        {
            cfg!(feature = "tuned") && flag != 0
        }
    }

    pub fn reusing_keys(&self) -> bool {
        self.uses(KEYS) && matches!(self.phase, REPAIR | FINAL)
    }

    pub fn profile_fallback(&mut self) {
        self.stats.incompatible += u32::from(self.enabled);
    }

    pub fn measuring(&self) -> bool {
        self.phase == MEASURE
    }

    pub fn collecting(&self) -> bool {
        self.phase == COLLECT
    }

    #[cfg_attr(feature = "voxel", inline(never))]
    pub fn seen(&mut self, stream: &mut [[f32; 16]; CAPACITY], i: usize, j: usize) -> bool {
        if self.phase != REPAIR && self.phase != FINAL {
            return false;
        }
        let table = &arena(stream)[LIMIT..LIMIT + TABLE];
        let known = decode(table[slot(table, key(i, j))]) != 0;
        self.stats.skipped += u32::from(known);
        known
    }

    #[cfg_attr(feature = "voxel", inline(never))]
    pub fn late_contact(
        &mut self,
        stream: &mut [[f32; 16]; CAPACITY],
        ids: (usize, usize),
        delta: V,
        hit: &Contact,
        depth: Real,
    ) {
        if self.phase == FINAL {
            self.stats.repairs += 1;
        } else if self.phase == REPAIR {
            self.stats.repairs += 1;
            if self.used > LIMIT - HEADER {
                self.used = usize::MAX;
                return;
            }
            let (data, tail) = arena(stream).split_at_mut(LIMIT);
            let id = key(ids.0, ids.1);
            let table = &mut tail[..TABLE];
            table[slot(table, id)] = encode(id);
            store_header(&mut data[self.used..], ids, delta, hit, depth, 0);
            self.used += HEADER;
        }
    }

    #[inline(never)]
    pub fn push(
        &mut self,
        stream: &mut [[f32; 16]; CAPACITY],
        bodies: &[Body],
        ids: (usize, usize),
        hit: &Contact,
        depth: Real,
    ) -> bool {
        let (i, j) = ids;
        let slots = arena(stream);
        // 质心承受恢复冲量；额外流形点只参与支撑和摩擦。整组要么全部写入，要么整步回退。
        let vertices = if hit.count > 1 { hit.count } else { 0 };
        let end = self.used + HEADER + (1 + vertices) * POINT;
        if end > slots.len().min(CAPACITY * 8) {
            self.used = usize::MAX;
            return false;
        }
        let data = &mut slots[self.used..end];
        let delta = sub(bodies[i].position, bodies[j].position);
        store_header(data, ids, delta, hit, depth, 1 + vertices);
        for (row, point) in data[HEADER..]
            .as_chunks_mut::<POINT>()
            .0
            .iter_mut()
            .zip(core::iter::once(&hit.point).chain(hit.points[..vertices].iter()))
        {
            row[..3].copy_from_slice(point);
            row[3..].fill(0.);
        }
        self.used = end;
        self.groups += 1;
        self.points += vertices + 1;
        true
    }
}

fn velocity(a: &mut Endpoint, b: &mut Endpoint, normal: V, row: &mut [Real], bounce: Real) -> bool {
    let point = [row[0], row[1], row[2]];
    a.arm = sub(point, a.body.position);
    b.arm = sub(point, b.body.position);
    let speed = dot(relative(a, b), normal);
    let old = row[3];
    if speed >= 0. && (old == 0. || bounce > 0.) {
        return false;
    }
    // B 指向 A。弹性主点只在第一次闭合时反弹，后续不撤销已经传给邻体的冲量。
    let e = if old == 0. { bounce } else { 0. };
    let mass = a.inverse_mass(normal) + b.inverse_mass(normal);
    let next = (old - (1. + e) * speed / mass).max(0.);
    let delta = next - old;
    row[3] = next;
    if delta != 0. {
        a.apply(normal, delta);
        b.apply(normal, -delta);
    }
    let friction = a.body.friction * b.body.friction;
    if friction == 0. {
        return delta != 0.;
    }
    // 世界坐标保存切平面上的二维合冲量，滑动方向变化时仍按圆锥而非逐轴限幅。
    let mut tangent = relative(a, b);
    let vn = dot(tangent, normal);
    add(&mut tangent, normal, -vn);
    let slip = normalize(&mut tangent);
    let prior = [row[4], row[5], row[6]];
    let mut impulse = prior;
    if slip > 1e-12 {
        let k = a.inverse_mass(tangent) + b.inverse_mass(tangent);
        add(&mut impulse, tangent, -slip / k);
    }
    let limit2 = friction * next * next;
    let norm2 = dot(impulse, impulse);
    if norm2 > limit2 {
        let scale = sqrt(limit2 / norm2);
        impulse = impulse.map(|v| v * scale);
    }
    let applied = sub(impulse, prior);
    if applied != [0.; 3] {
        a.apply(applied, 1.);
        b.apply(applied, -1.);
        row[4..].copy_from_slice(&impulse);
        return true;
    }
    delta != 0.
}

fn mark(touched: &mut [u64; WORDS], id: usize) {
    touched[id / 64] |= 1 << (id % 64);
}

fn iterate(w: &mut World, iterations: i32) {
    let data = arena(&mut w.stream);
    let prune = w.si.uses(VELOCITY);
    #[cfg(feature = "incremental")]
    let prune = prune || w.si.prunes();
    // 时间戳同时表示上轮变化和本轮已变化，省去交替位图与每组四次位运算。
    let mut touched = [0u8; CAPACITY];
    for pass in 0..iterations as u8 {
        let mut at = 0;
        while at < w.si.used {
            let header = decode(data[at]);
            let i = header >> (BITS + 4);
            let j = (header >> 4) & ((1 << BITS) - 1);
            let normal = [data[at + 1], data[at + 2], data[at + 3]];
            let end = at + HEADER + (header & 15) * POINT;
            // 上轮变化或本轮前序邻居已施加冲量，都要唤醒整个流形。
            if prune && touched[i] < pass && touched[j] < pass {
                #[cfg(feature = "timed")]
                {
                    w.si.stats.skipped_points += (header & 15) as u32;
                }
                #[cfg(feature = "incremental")]
                {
                    w.si.stats.pruned += (header & 15) as u32;
                }
                at = end;
                continue;
            }
            let (a, b) = pair(&mut w.bodies, i, j);
            let mut bounce = a.restitution.min(b.restitution);
            let mut left = Endpoint {
                body: a,
                derived: &w.derived[i],
                arm: [0.; 3],
            };
            let mut right = Endpoint {
                body: b,
                derived: &w.derived[j],
                arm: [0.; 3],
            };
            let mut changed = false;
            for row in data[at + HEADER..end].as_chunks_mut::<POINT>().0.iter_mut() {
                changed |= velocity(&mut left, &mut right, normal, row, bounce);
                bounce = 0.;
            }
            if prune && changed {
                if a.inverse > 0. {
                    touched[i] = pass + 1;
                }
                if b.inverse > 0. {
                    touched[j] = pass + 1;
                }
            }
            at = end;
        }
    }
    // 丢弃速度约束，按原顺序压紧法线和目标距离；任何写入都不会覆盖下一组。
    let mut from = 0;
    for group in 0..w.si.groups {
        let count = decode(data[from]) & 15;
        data.copy_within(from..from + HEADER, group * HEADER);
        from += HEADER + count * POINT;
    }
    w.si.used = w.si.groups * HEADER;
}

fn project(w: &mut World, initial: bool) {
    let (data, tail) = arena(&mut w.stream).split_at_mut(LIMIT);
    let table = &mut tail[..TABLE];
    if initial {
        // 采集后高端点不再被使用，下一轮一定重算。临时复用以累计投影路径长度。
        #[cfg(feature = "incremental")]
        if w.si.merged() {
            w.high[..w.count].fill(0.);
        }
        table.fill(0.);
    }
    for item in data[..w.si.used].as_chunks::<HEADER>().0 {
        let header = decode(item[0]);
        let i = header >> (BITS + 4);
        let j = (header >> 4) & ((1 << BITS) - 1);
        if initial {
            let id = key(i, j);
            table[slot(table, id)] = encode(id);
        }
        let normal = [item[1], item[2], item[3]];
        let (a, b) = pair(&mut w.bodies, i, j);
        let depth = item[4] - dot(sub(a.position, b.position), normal);
        if depth > 1e-7 {
            let scale = (depth - 1e-7) * 0.9 / (a.inverse + b.inverse);
            #[cfg(feature = "incremental")]
            if initial && w.si.merged() {
                w.high[i] += scale * a.inverse;
                w.high[j] += scale * b.inverse;
                w.si.deep |= w.high[i] > crate::CELL / 8. || w.high[j] > crate::CELL / 8.;
            }
            if a.inverse > 0. {
                add(&mut a.position, normal, scale * a.inverse);
                mark(&mut w.touched, i);
            }
            if b.inverse > 0. {
                add(&mut b.position, normal, -scale * b.inverse);
                mark(&mut w.touched, j);
            }
        }
    }
}

fn collect(w: &mut World, iterations: i32) -> bool {
    if !w.si.enabled {
        return false;
    }
    if !w.compact || w.inspect || w.trace_contacts || w.strict_sweep || iterations < 2 {
        w.si.stats.incompatible += 1;
        return false;
    }
    let counts = (w.contacts, w.candidates);
    w.si.phase = COLLECT;
    w.si.used = 0;
    w.si.groups = 0;
    #[cfg(feature = "incremental")]
    {
        w.si.deep = false;
    }
    w.si.points = 0;
    #[cfg(feature = "voxel")]
    w.grid_pass(true);
    #[cfg(not(feature = "voxel"))]
    w.sweep(true);
    w.si.phase = SLOW;
    if w.si.used == usize::MAX {
        (w.contacts, w.candidates) = counts;
        w.si.stats.overflow += 1;
        return false;
    }
    w.si.stats.steps += 1;
    w.si.stats.pairs += w.si.groups as u32;
    w.si.stats.points += w.si.points as u32;
    w.si.stats.peak_bytes =
        w.si.stats
            .peak_bytes
            .max((w.si.used * core::mem::size_of::<Real>()) as u32);
    true
}
fn correction_scan(w: &mut World, phase: usize) {
    w.si.phase = phase;
    #[cfg(feature = "incremental")]
    let refit = w.si.refitting();
    #[cfg(not(feature = "incremental"))]
    let refit = false;
    if !refit && !w.si.reusing_keys() {
        w.last_axis = usize::MAX;
    }
    #[cfg(feature = "voxel")]
    w.grid_pass(false);
    #[cfg(not(feature = "voxel"))]
    w.sweep(false);
    w.si.phase = SLOW;
}

fn repair(w: &mut World, iterations: i32) -> bool {
    if w.touched.iter().any(|&bits| bits != 0) {
        #[cfg(feature = "tuned")]
        w.si.reset_cache(&mut w.stream);
        correction_scan(w, REPAIR);
        if w.si.used == usize::MAX {
            // 新邻居已逐一响应；压缩区耗尽后，剩余轮走精确扫描。
            w.si.stats.mixed += 1;
            w.si.stats.steps -= 1;
            let counts = (w.contacts, w.candidates);
            crate::solve(w, iterations - 1);
            (w.contacts, w.candidates) = counts;
            return false;
        }
    }
    true
}

fn residual(w: &mut World, iterations: i32) {
    // 有阻尼的投影会留下残差，位置轮始终包含全部约束与新增邻居。
    for _ in 1..iterations {
        project(w, false);
    }
}

fn finish(w: &mut World) {
    if w.touched.iter().any(|&bits| bits != 0) {
        correction_scan(w, FINAL);
    }
}

pub(crate) fn run(w: &mut World, iterations: i32) -> bool {
    if !collect(w, iterations) {
        return false;
    }
    if w.si.used != 0 {
        iterate(w, iterations);
        project(w, true);
        #[cfg(feature = "incremental")]
        if w.si.merged() && w.si.deep {
            // 首轮累计位移超过一个副轴子格时，保留首轮与末轮两次检测，避免深挤压延迟传力。
            w.si.stats.deep += 1;
        }
        #[cfg(feature = "incremental")]
        if w.si.merged() && !w.si.deep {
            // 中途补入新约束；末轮投影还可能推到另一侧的邻居，必须再次检查。
            let before = iterations / 2;
            let remaining = iterations - before + 1;
            residual(w, before);
            if repair(w, remaining) {
                residual(w, remaining);
                finish(w);
            }
            return true;
        }
        if repair(w, iterations) {
            residual(w, iterations);
            finish(w);
        }
    }
    true
}

#[export_name = "setSequential"]
pub extern "C" fn set_sequential(enabled: i32) {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(crate::WORLD) };
    w.si.enabled = enabled != 0;
}

#[export_name = "sequentialStats"]
pub extern "C" fn sequential_stats() -> i32 {
    unsafe { core::ptr::addr_of!(crate::WORLD.si.stats) as i32 }
}

// 独立实验的终态审计。只写入不再使用的接触尾区，不执行求解，不改变刚体或位姿。
// 排序与计数会重建，若需继续演化应先恢复本实例完整快照。
#[export_name = "measureDepths"]
pub extern "C" fn measure_depths() -> i32 {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(crate::WORLD) };
    if !w.ready || !w.compact || w.trace_contacts || w.inspect {
        return -1;
    }
    let counts = (w.contacts, w.candidates);
    w.contacts = 0;
    w.candidates = 0;
    w.si.phase = MEASURE;
    w.sweep(true);
    w.si.phase = SLOW;
    let contacts = w.contacts;
    (w.contacts, w.candidates) = counts;
    if contacts > (9 * CAPACITY) as i32 {
        -1
    } else {
        contacts
    }
}

#[export_name = "depths"]
pub extern "C" fn depths() -> i32 {
    unsafe {
        core::ptr::addr_of!(crate::WORLD.stream)
            .cast::<f32>()
            .add(7 * CAPACITY) as i32
    }
}
