//! 到期体查常驻邻域。冻结体留在链中；位置和旋转投影改变后，下一轮扫描前重挂。
use crate::{
    disjoint, dynamics, geometry, packed, pair, Body, Contact, Derived, World, CAPACITY, CELL,
};

const X: usize = 8;
const Y: usize = 8;
const Z: usize = 128;
const LARGE: usize = X * Y * Z;
const NONE: u16 = u16::MAX;

pub(super) struct Neighborhood {
    head: [u16; LARGE + 1],
    cell: [u16; CAPACITY],
    bounds: [Span; CAPACITY],
    prev: [u16; CAPACITY],
    next: [u16; CAPACITY],
}

// 每轴使用 32 个子格。相交时两端差至多 64 个子格，偏移 128 后三个高位都必须为 1。
// 按字节折返产生的误收由原 f64 检测剔除；大小超限的刚体不参加此粗筛。
#[derive(Clone, Copy)]
struct Span {
    low: u32,
    high: u32,
}
const BIAS: u32 = 0x0080_8080;
impl Span {
    fn new(b: &Body, d: &Derived) -> Self {
        let encode = |sign: f64| {
            let q = |k: usize| {
                ((b.position[k] + sign * (d.extent[k] + 1e-6)) * (32. / CELL)).floor() as i64 as u32
            };
            q(0).wrapping_add(q(1) << 8).wrapping_add(q(2) << 16)
        };
        Self {
            low: encode(-1.),
            high: encode(1.).wrapping_add(BIAS),
        }
    }
    #[inline(always)]
    fn overlaps(self, other: Self) -> bool {
        self.high.wrapping_sub(other.low) & other.high.wrapping_sub(self.low) & BIAS == BIAS
    }
}

// 只对格坐标取模。碰撞按真实世界坐标复核，远处哈希冲突只增加候选。
fn bucket(b: &Body, d: &Derived) -> usize {
    if d.extent.iter().any(|&e| e >= CELL * (0.5 - 1e-6))
        || b.position.iter().any(|v| v.abs() >= (1u64 << 30) as f64)
    {
        return LARGE;
    }
    let [x, y, z] = b.position.map(|p| (p / CELL).floor() as i32 as usize);
    (x & (X - 1)) + X * ((y & (Y - 1)) + Y * (z & (Z - 1)))
}

impl Neighborhood {
    pub(super) fn reset(&mut self) {
        self.head.fill(NONE);
    }
    pub(super) fn insert(&mut self, id: usize, b: &Body, d: &Derived) {
        self.bounds[id] = Span::new(b, d);
        self.link(id, bucket(b, d));
    }
    fn link(&mut self, id: usize, cell: usize) {
        let first = self.head[cell];
        self.cell[id] = cell as u16;
        self.prev[id] = NONE;
        self.next[id] = first;
        if first != NONE {
            self.prev[first as usize] = id as u16;
        }
        self.head[cell] = id as u16;
    }
    pub(super) fn update(&mut self, id: usize, b: &Body, d: &Derived) {
        self.bounds[id] = Span::new(b, d);
        let cell = bucket(b, d);
        let old = self.cell[id] as usize;
        if old == cell {
            return;
        }
        let prev = self.prev[id];
        let next = self.next[id];
        if prev == NONE {
            self.head[old] = next;
        } else {
            self.next[prev as usize] = next;
        }
        if next != NONE {
            self.prev[next as usize] = prev;
        }
        self.link(id, cell);
    }
}

impl World {
    #[inline(never)]
    pub(crate) fn sweep(&mut self, first: bool) -> bool {
        let audit = self.si.measuring();
        for q in 0..self.tiers.length {
            let id = self.tiers.queue[q] as usize;
            self.tiers
                .index
                .update(id, &self.bodies[id], &self.derived[id]);
            self.tiers.nodes[id].visited = false;
        }
        let mut touched = self.touched;
        self.touched.fill(0);
        let mut hit = Contact::default();
        let mut changed = false;
        let mut cursor = 0;
        // 跨层接触可向队尾追加整个休眠岛，本轮继续检查它与其他未访问体的接触。
        while cursor < if audit { self.count } else { self.tiers.length } {
            let i = if audit {
                cursor
            } else {
                self.tiers.queue[cursor] as usize
            };
            cursor += 1;
            if self.bodies[i].inverse == 0. {
                continue;
            }
            if !audit {
                // 冷岛可能刚在这一轮被激活并跨格。在遍历其链之前按当前坐标重新挂接。
                if !first && self.touched[i / 64] & (1 << (i % 64)) != 0 {
                    self.tiers
                        .index
                        .update(i, &self.bodies[i], &self.derived[i]);
                }
                self.tiers.nodes[i].visited = true;
            }
            let key = self.tiers.index.cell[i] as usize;
            let mut visit = |w: &mut World, j: usize| {
                if i == j
                    || (audit && w.bodies[j].inverse != 0. && i > j)
                    || (!audit && w.tiers.nodes[j].due && w.tiers.nodes[j].visited)
                {
                    return true;
                }
                if !first
                    && ((touched[i / 64] >> (i % 64)) | (touched[j / 64] >> (j % 64))) & 1 == 0
                {
                    return true;
                }
                if key != LARGE
                    && w.tiers.index.cell[j] as usize != LARGE
                    && !w.tiers.index.bounds[i].overlaps(w.tiers.index.bounds[j])
                {
                    return true;
                }
                let a = &w.bodies[i];
                let b = &w.bodies[j];
                let da = &w.derived[i];
                let db = &w.derived[j];
                if disjoint(a, b, da.extent, db.extent, 0)
                    || disjoint(a, b, da.extent, db.extent, 1)
                    || disjoint(a, b, da.extent, db.extent, 2)
                {
                    return true;
                }
                if first {
                    w.candidates += 1;
                } else if w.si.seen(&mut w.stream, i, j) {
                    return true;
                }
                let depth = geometry::collide(a, b, &mut hit);
                if depth < 0. {
                    return true;
                }
                if first {
                    w.contacts += 1;
                }
                if audit {
                    if w.contacts as usize > 9 * CAPACITY {
                        return false;
                    }
                    w.stream.as_flattened_mut()[7 * CAPACITY + w.contacts as usize - 1] =
                        packed(depth);
                    return true;
                }
                if b.inverse > 0. {
                    w.tiers.connect(i, j);
                }
                if w.si.collecting() {
                    return w.si.push(&mut w.stream, &w.bodies, (i, j), &hit, depth);
                }
                w.si.late_contact(
                    &mut w.stream,
                    (i, j),
                    core::array::from_fn(|k| a.position[k] - b.position[k]),
                    &hit,
                    depth,
                );
                let (a, b) = pair(&mut w.bodies, i, j);
                if dynamics::solve(a, b, da, db, &hit, depth) {
                    changed = true;
                    if depth > 0. {
                        w.tiers.index.bounds[i] = Span::new(a, da);
                        w.tiers.index.bounds[j] = Span::new(b, db);
                    }
                    touched[i / 64] |= 1 << (i % 64);
                    w.touched[i / 64] |= 1 << (i % 64);
                    if b.inverse > 0. {
                        touched[j / 64] |= 1 << (j % 64);
                        w.touched[j / 64] |= 1 << (j % 64);
                    }
                }
                true
            };
            if key == LARGE {
                for j in 0..self.count {
                    if !visit(self, j) {
                        return false;
                    }
                }
                continue;
            }
            let mut chain = |w: &mut World, cell: usize| {
                let mut head = w.tiers.index.head[cell];
                while head != NONE {
                    let j = head as usize;
                    head = w.tiers.index.next[j];
                    if !visit(w, j) {
                        return false;
                    }
                }
                true
            };
            for z in 0..3 {
                let base = ((key / (X * Y) + Z - 1 + z) & (Z - 1)) * X * Y;
                for y in 0..3 {
                    let row = base + (((key / X + Y - 1 + y) & (Y - 1)) * X);
                    for x in 0..3 {
                        if !chain(self, row + ((key + X - 1 + x) & (X - 1))) {
                            return false;
                        }
                    }
                }
            }
            if !chain(self, LARGE) {
                return false;
            }
        }
        changed
    }
}
