//! SI 三维均匀网格。邻域表覆盖有界平移；超过任一物体的安全边界即重建。
use super::{collect, iterate, project, residual, Body, Contact, World};
use crate::{disjoint, dynamics, geometry, pair, Derived};

#[derive(Default)]
#[repr(C)]
pub(super) struct Counters {
    scans: u32,
    fallbacks: u32,
    special: u32,
    peak: u32,
    matrix_tests: u32,
    reused: u32,
}

#[derive(Default)]
pub(super) struct Options {
    matrix: bool,
    phase: u32,
    prepared: usize,
    rebuild: bool,
}

impl super::Batch {
    pub(crate) fn reset_probe(&mut self) {
        self.grid.phase = 0;
        self.grid.rebuild = true;
    }
}

const PAD: f64 = 0.10;
const CELL: f64 = 1.52;
const EXCEPTIONS: usize = 128;
const MAX_COORD: f64 = (1u64 << 30) as f64;

#[inline]
fn wide(body: &Body, d: &Derived) -> bool {
    body.inverse == 0.
        || d.extent.iter().any(|&r| r + PAD >= CELL * (0.5 - 1e-6))
        || body.position.iter().any(|v| v.abs() >= MAX_COORD)
}

// 每轴用一字节表示差值，不截断绝对坐标。相邻格的相对距离小于两个格宽，
// 加半径后最多三个格宽（96 个子格）。偏置 128 后无跨字节借位，取三轴的符号位。
const BIAS: u32 = 0x0080_8080;

#[inline(always)]
fn overlaps(a: f64, b: f64) -> bool {
    let (u, v) = (a.to_bits(), b.to_bits());
    let forward = ((u >> 32) as u32).wrapping_sub(v as u32);
    let backward = ((v >> 32) as u32).wrapping_sub(u as u32);
    forward & backward & BIAS == BIAS
}

// 高位表示起始物体，其后是该物体连续的邻居。ID 不超过 10047。
const HEAD: u16 = 1 << 15;
const _: () = assert!(crate::CAPACITY < HEAD as usize);
struct Pairs<'a> {
    ids: &'a mut [u16],
    len: usize,
    owner: usize,
}
impl Pairs<'_> {
    #[inline]
    fn append(&mut self, i: usize, j: usize) -> Option<()> {
        if self.owner != i {
            *self.ids.get_mut(self.len)? = HEAD | i as u16;
            self.len += 1;
            self.owner = i;
        }
        *self.ids.get_mut(self.len)? = j as u16;
        self.len += 1;
        Some(())
    }
}

// x 保存原值，另两轴只在邻域表有效性判断中向下量化到 1/16384。
// 坐标超出可编码范围或进入下一边界时保守重建，几何、积分和冲量始终使用 f64。
const SCALE: f64 = 16384.;
fn anchor(p: [f64; 3]) -> f64 {
    let y = (p[1] * SCALE).floor() as i32 as u32;
    let z = (p[2] * SCALE).floor() as i32 as u32;
    f64::from_bits((u64::from(y) << 32) | u64::from(z))
}

// 只在收集前或两次位置修正结束时调用。与主轴扫掠串行、互斥，复用其高端点和两张格位表。
impl World {
    fn grid_candidates(&mut self) -> Option<usize> {
        let n = self.count;
        let mut lo = [f64::INFINITY; 3];
        let mut hi = [f64::NEG_INFINITY; 3];
        let mut outside = [0u16; EXCEPTIONS];
        let mut excluded = 0;
        for (i, b) in self.bodies[..n].iter().enumerate() {
            if wide(b, &self.derived[i]) {
                *outside.get_mut(excluded)? = i as u16;
                excluded += 1;
            } else {
                for k in 0..3 {
                    lo[k] = lo[k].min(b.position[k]);
                    hi[k] = hi[k].max(b.position[k]);
                }
            }
        }
        // SAFETY: high 和透明 Grid 都是无填充数值数组，任意位模式有效；独占借用，
        // 放弃本次建格时 sweep 强制重建两块数据，不更改原排序和刚体。
        let scratch = unsafe { self.high.align_to_mut::<u16>().1 };
        let ids = unsafe { self.grids.align_to_mut::<u16>().1 };
        let (links, rest) = scratch.split_at_mut(n);
        let mut pairs = Pairs {
            owner: usize::MAX,
            ids,
            len: 0,
        };
        if excluded != n {
            // 六面各留一个空格，线性偏移不会进入下一行。严格小于半格的包围盒最多跨一格。
            let size: [usize; 3] =
                core::array::from_fn(|k| ((hi[k] - lo[k]) / CELL).floor() as usize + 3);
            let width = size[0];
            let layer = width.checked_mul(size[1])?;
            let cells = rest.get_mut(..layer.checked_mul(size[2])?)?;
            cells.fill(0);
            let mut end = excluded;
            for i in (0..n).rev() {
                if end > 0 && outside[end - 1] as usize == i {
                    end -= 1;
                    continue;
                }
                let p = self.bodies[i].position;
                let d = self.derived[i].extent;
                let local: [f64; 3] = core::array::from_fn(|k| (p[k] - lo[k]) / CELL);
                let cell = |k: usize| local[k] as usize + 1;
                // 下上界都向外扩，整数筛选仅允许误收，最终仍用原 f64 AABB 判定。
                let encode = |sign: f64| {
                    let q = |k: usize| {
                        (32. + local[k] * 32. + sign * ((d[k] + PAD) * (32. / CELL) + 1e-5)) as u32
                    };
                    q(0).wrapping_add(q(1) << 8).wrapping_add(q(2) << 16)
                };
                let high = encode(1.).wrapping_add(BIAS);
                self.order[i].low = f64::from_bits((high as u64) << 32 | encode(-1.) as u64);
                let head = &mut cells[cell(0) + cell(1) * width + cell(2) * layer];
                links[i] = *head;
                *head = (i + 1) as u16;
            }
            let offsets = [
                1,
                width - 1,
                width,
                width + 1,
                layer - width - 1,
                layer - width,
                layer - width + 1,
                layer - 1,
                layer,
                layer + 1,
                layer + width - 1,
                layer + width,
                layer + width + 1,
            ];
            for (index, &first) in cells.iter().enumerate() {
                if first == 0 {
                    continue;
                }
                let mut a = first;
                while a != 0 {
                    let i = a as usize - 1;
                    a = links[i];
                    for mut b in
                        core::iter::once(a).chain(offsets.iter().map(|k| cells[index + *k]))
                    {
                        while b != 0 {
                            let j = b as usize - 1;
                            if overlaps(self.order[i].low, self.order[j].low) {
                                pairs.append(i, j)?;
                            }
                            b = links[j];
                        }
                    }
                }
            }
        }
        // 静态墙、超大体和越界体单列。双例外只处理较小体号，静态之间不响应。
        for &id in &outside[..excluded] {
            let i = id as usize;
            let fixed = self.bodies[i].inverse == 0.;
            let mut next = 0;
            for j in 0..n {
                if next < excluded && outside[next] as usize == j {
                    next += 1;
                    if j <= i || (fixed && self.bodies[j].inverse == 0.) {
                        continue;
                    }
                }
                let a = &self.bodies[i];
                let b = &self.bodies[j];
                let ea = self.derived[i].extent;
                let eb = self.derived[j].extent;
                if (0..3).all(|k| {
                    (a.position[k] - b.position[k]).abs()
                        <= (ea[k] + eb[k]) * (1. + 1e-12) + 2. * PAD
                }) {
                    pairs.append(i, j)?;
                }
            }
        }
        self.si.grid.rebuild = false;
        for i in 0..n {
            let p = self.bodies[i].position;
            self.si.grid.rebuild |= p[1].abs() >= 131071. || p[2].abs() >= 131071.;
            self.high[i] = p[0];
            self.order[i].low = anchor(p);
        }
        self.si.grid.prepared = pairs.len;
        self.si.stats.grid.special += excluded as u32;
        self.si.stats.grid.scans += 1;
        self.si.stats.grid.peak = self.si.stats.grid.peak.max(pairs.len as u32);
        Some(pairs.len)
    }

    fn within_skin(&self) -> bool {
        for i in 0..self.count {
            if (self.touched[i / 64] >> (i % 64)) & 1 == 0 {
                continue;
            }
            let stamp = self.order[i].low.to_bits();
            let p = self.bodies[i].position;
            let y = (stamp >> 32) as i32 as f64 / SCALE;
            let z = stamp as i32 as f64 / SCALE;
            let guard = PAD - 2. / SCALE;
            if (p[0] - self.high[i]).abs() > guard
                || (p[1] - y).abs() > guard
                || (p[2] - z).abs() > guard
            {
                return false;
            }
        }
        true
    }

    pub(super) fn grid_pass(&mut self, first: bool) {
        let count = if first && self.si.grid.phase == 1 {
            Some(self.si.grid.prepared)
        } else if !first && !self.si.grid.rebuild && self.within_skin() {
            self.si.stats.grid.reused += 1;
            Some(self.si.grid.prepared)
        } else {
            self.grid_candidates()
        };
        let Some(n) = count else {
            self.si.stats.grid.fallbacks += 1;
            self.si.grid.rebuild = true;
            self.last_axis = usize::MAX;
            self.sweep(first);
            return;
        };

        let mut active = self.touched;
        self.touched.fill(0);
        // SAFETY: 与 grid_candidates 相同；只读本轮已写入的连续前缀。
        let ids = unsafe { self.grids.align_to::<u16>().1 };
        let mut hit = Contact::default();
        let mut owner = 0;
        for &code in &ids[..n] {
            if code & HEAD != 0 {
                owner = (code ^ HEAD) as usize;
                continue;
            }
            let (i, j) = (owner.min(code as usize), owner.max(code as usize));
            // 先看活动位，再访问大结构。补检中新受力的端点仍会唤醒后面的邻居。
            if !first && ((active[i / 64] >> (i % 64)) | (active[j / 64] >> (j % 64))) & 1 == 0 {
                continue;
            }
            let a = &self.bodies[i];
            let b = &self.bodies[j];
            let da = self.derived[i].extent;
            let db = self.derived[j].extent;
            if disjoint(a, b, da, db, 0) || disjoint(a, b, da, db, 1) || disjoint(a, b, da, db, 2) {
                continue;
            }
            if first {
                self.candidates += 1;
            } else if self.si.seen(&mut self.stream, i, j) {
                continue;
            }
            let (a, b) = pair(&mut self.bodies, i, j);
            let depth = if self.si.grid.matrix && a.radius == 0. && b.radius == 0. {
                hit.count = 0;
                self.si.stats.grid.matrix_tests += 1;
                geometry::boxes(a, b, &mut hit, true)
            } else {
                geometry::collide(a, b, &mut hit)
            };
            if depth < 0. {
                continue;
            }
            if first {
                self.contacts += 1;
                if !self
                    .si
                    .push(&mut self.stream, &self.bodies, (i, j), &hit, depth)
                {
                    break;
                }
            } else {
                self.si.late_contact(
                    &mut self.stream,
                    (i, j),
                    super::sub(a.position, b.position),
                    &hit,
                    depth,
                );
                if dynamics::solve(a, b, &self.derived[i], &self.derived[j], &hit, depth) {
                    for (id, inv) in [(i, a.inverse), (j, b.inverse)] {
                        if inv > 0. {
                            super::mark(&mut active, id);
                            super::mark(&mut self.touched, id);
                        }
                    }
                }
            }
        }
    }
}

#[export_name = "setVoxelMatrix"]
pub extern "C" fn matrix(enabled: i32) {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(crate::WORLD) };
    w.si.grid.matrix = enabled != 0;
}

// 独立诊断：先调用 profileIntegrate，按序测建格、窄相、四轮速度与位置，不做两次补检。
// 返回候选区可供外部在冻结现场逐对复核。诊断后必须恢复同一实例快照，不续跑残缺物理步。
#[export_name = "voxelStage"]
pub extern "C" fn stage(index: u32) -> i32 {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(crate::WORLD) };
    if !w.ready
        || !w.si.enabled
        || !w.compact
        || w.inspect
        || w.trace_contacts
        || w.strict_sweep
        || w.si.grid.phase != index
    {
        return -1;
    }
    match index {
        0 => {
            if w.grid_candidates().is_none() {
                return -2;
            }
        }
        1 => {
            if !collect(w, 4) {
                return -3;
            }
        }
        2 => iterate(w, 4),
        3 => {
            project(w, true);
            residual(w, 4);
        }
        _ => return -1,
    }
    w.si.grid.phase = (index + 1) % 4;
    0
}

#[export_name = "voxelPairs"]
pub extern "C" fn candidates() -> i32 {
    unsafe { core::ptr::addr_of!(crate::WORLD.grids) as i32 }
}
