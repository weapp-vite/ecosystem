use crate::{geometry, Body, Solver, MAX};

pub(super) struct Grid {
    head: [u16; 4096],
    next: [u16; MAX * 4],
    seen: [u16; MAX],
    large: [u16; MAX],
    count: usize,
}
const NONE: u16 = u16::MAX;
fn index(x: i64, y: i64) -> usize {
    (((y & 63) << 6) | (x & 63)) as usize
}
fn floor(x: f64) -> i64 {
    if x.abs() < 2147483647. {
        let v = x as i32;
        return (v - (x < v as f64) as i32) as i64;
    }
    libm::floor(x) as i64
}
fn bounds(b: &Body, cell: f64) -> Option<(i64, i64, i64, i64)> {
    let left = floor((b.x - b.hx) / cell);
    let right = floor((b.x + b.hx) / cell);
    let top = floor((b.y - b.hy) / cell);
    let bottom = floor((b.y + b.hy) / cell);
    const LIMIT: i64 = 9007199254740991;
    if left < -LIMIT
        || right > LIMIT
        || top < -LIMIT
        || bottom > LIMIT
        || right - left > 1
        || bottom - top > 1
    {
        None
    } else {
        Some((left, right, top, bottom))
    }
}
impl Grid {
    // 与 TS Grid 相同的插入顺序、格内链表和跨格去重；每轮位置修正后重新计算范围。
    pub(super) fn rebuild<const SIMPLE: bool>(
        &mut self,
        bodies: &mut [Body],
        cell: f64,
        mut solver: Option<&mut Solver>,
    ) -> bool {
        self.head.fill(NONE);
        self.seen[..bodies.len()].fill(NONE);
        self.count = 0;
        let mut changed = false;
        // 首轮保留候选统计，后续轮只把包围盒相交的物体送入求解器。
        let margin = if solver.as_ref().is_some_and(|s| s.first) {
            cell
        } else {
            0.
        };
        for i in 0..bodies.len() {
            let Some((left, right, top, bottom)) = bounds(&bodies[i], cell) else {
                self.large[self.count] = i as u16;
                self.count += 1;
                continue;
            };
            // 每个小物体至多占四格，节点高位即物体编号，射线查询也沿用该编码。
            let mut nodes = i * 4;
            for y in top..bottom + 1 {
                for x in left..right + 1 {
                    let key = index(x, y);
                    let previous = self.head[key];
                    if let Some(s) = solver.as_mut() {
                        let mut k = previous;
                        while k != NONE {
                            let j = (k >> 2) as usize;
                            k = self.next[k as usize];
                            if self.seen[j] == i as u16 {
                                continue;
                            }
                            self.seen[j] = i as u16;
                            let (a, b) = (&bodies[i], &bodies[j]);
                            if (a.x - b.x).abs() <= a.hx + b.hx + margin
                                && (a.y - b.y).abs() <= a.hy + b.hy + margin
                            {
                                changed |= s.visit::<SIMPLE>(bodies, j, i);
                            }
                        }
                    }
                    self.next[nodes] = previous;
                    self.head[key] = nodes as u16;
                    nodes += 1;
                }
            }
        }
        if let Some(s) = solver {
            for k in 0..self.count {
                let i = self.large[k] as usize;
                let horizontal = bodies[i].hx > bodies[i].hy;
                let mut cursor = 0;
                for j in 0..bodies.len() {
                    if cursor <= k && self.large[cursor] as usize == j {
                        cursor += 1;
                        continue;
                    }
                    let (a, b) = (&bodies[i], &bodies[j]);
                    let near = if horizontal {
                        (b.y - a.y).abs() <= b.hy + a.hy
                    } else {
                        (b.x - a.x).abs() <= b.hx + a.hx
                    };
                    if near {
                        changed |= s.visit::<SIMPLE>(bodies, i, j)
                    }
                }
            }
        }
        changed
    }
    pub(super) fn cast(
        &mut self,
        bodies: &[Body],
        x: f64,
        y: f64,
        dx: f64,
        dy: f64,
        mask: u32,
        sensors: bool,
        cell: f64,
        out: &mut [f64; 3],
    ) -> i32 {
        let mut nearest = -1;
        let mut best = f64::INFINITY;
        let mut test = |i: usize| {
            let b = &bodies[i];
            if mask & b.category != 0 && (sensors || !b.sensor()) {
                if let Some((t, nx, ny)) = geometry::ray(b, x, y, dx, dy) {
                    if t < best || (t == best && (i as i32) < nearest) {
                        nearest = i as i32;
                        best = t;
                        *out = [t, nx, ny];
                    }
                }
            }
            best
        };
        let mut col = floor(x / cell);
        let mut row = floor(y / cell);
        let limit = libm::ceil(dx.abs() / cell) + libm::ceil(dy.abs() / cell) + 2.;
        if !(limit <= 4096.)
            || col.unsigned_abs() > 9007199254740991
            || row.unsigned_abs() > 9007199254740991
        {
            for i in 0..bodies.len() {
                test(i);
            }
            return nearest;
        }
        let mut bound: f64 = 1.;
        for &i in &self.large[..self.count] {
            bound = bound.min(test(i as usize));
        }
        self.seen[..bodies.len()].fill(0);
        let tx = cell / dx.abs();
        let ty = cell / dy.abs();
        let mut nx = if dx == 0. {
            f64::INFINITY
        } else {
            ((col + if dx > 0. { 1 } else { 0 }) as f64 * cell - x) / dx
        };
        let mut ny = if dy == 0. {
            f64::INFINITY
        } else {
            ((row + if dy > 0. { 1 } else { 0 }) as f64 * cell - y) / dy
        };
        for k in 0..limit as usize {
            let mut node = self.head[index(col, row)];
            while node != NONE {
                let i = (node >> 2) as usize;
                node = self.next[node as usize];
                if self.seen[i] == 0 {
                    self.seen[i] = 1;
                    bound = bound.min(test(i));
                }
            }
            if nx.min(ny) > bound + f64::EPSILON * (k + 2) as f64 {
                break;
            }
            if nx < ny || (nx == ny && dx > 0.) {
                col += if dx > 0. { 1 } else { -1 };
                nx += tx;
            } else {
                row += if dy > 0. { 1 } else { -1 };
                ny += ty;
            }
        }
        nearest
    }
}
