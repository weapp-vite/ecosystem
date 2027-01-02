//! 补检冻结首轮顺序，不冻结几何。移动体只补标新格，旧位最多增加粗筛。
use super::{Body, Contact, World, FINAL, REPAIR};

const REFIT: u32 = 1;
const PRUNE: u32 = 2;
const PERSIST: u32 = 4;
const REBUILD: u32 = 8;

#[derive(Default)]
struct Manifold {
    key: usize,
    centers: [[f64; 3]; 2],
    halves: [[f64; 3]; 2],
    axes: [[[f64; 3]; 3]; 2],
    aligned: bool,
    hit: Contact,
    depth: f64,
}

// 仅跨步持有几何，不复用冲量。ID 和形状在 init 之间固定；重建世界时立即失效。
#[derive(Default)]
pub(super) struct Plan {
    mode: u32,
    previous: [Manifold; 3],
}

impl super::Batch {
    pub(super) fn prunes(&self) -> bool {
        self.plan.mode & PRUNE != 0
    }
    pub(super) fn merged(&self) -> bool {
        self.plan.mode & REFIT != 0
    }
    pub(crate) fn refitting(&self) -> bool {
        matches!(self.phase, REPAIR | FINAL) && self.merged() && !self.deep
    }
    pub(crate) fn rebuilding(&self) -> bool {
        self.plan.mode & REBUILD != 0
    }
    pub(crate) fn clear_manifolds(&mut self) {
        for slot in &mut self.plan.previous {
            slot.key = 0;
        }
    }

    #[inline(never)]
    pub(crate) fn persistent(
        &mut self,
        i: usize,
        j: usize,
        a: &Body,
        b: &Body,
        hit: &mut Contact,
    ) -> f64 {
        let key = (i << super::BITS) | j;
        let line = &mut self.plan.previous[(i ^ (j * 31)) % 3];
        let aligned = a.rotation_mode != crate::DIRTY
            && b.rotation_mode != crate::DIRTY
            && a.rotation == [0.; 3]
            && b.rotation == [0.; 3];
        if line.key == key
            && line.centers == [a.position, b.position]
            && line.halves == [a.half_size, b.half_size]
            && line.axes == [a.axes, b.axes]
            && line.aligned == aligned
        {
            self.stats.reused += 1;
            *hit = line.hit;
            return line.depth;
        }
        let depth = crate::geometry::collide(a, b, hit);
        if depth >= 0. {
            *line = Manifold {
                key,
                centers: [a.position, b.position],
                halves: [a.half_size, b.half_size],
                axes: [a.axes, b.axes],
                aligned,
                hit: *hit,
                depth,
            };
        }
        depth
    }

    #[inline]
    pub(crate) fn cacheable(&self, a: &Body, b: &Body) -> bool {
        self.collecting()
            && self.plan.mode & PERSIST != 0
            && a.radius == 0.
            && b.radius == 0.
            && a.angular_velocity == [0.; 3]
            && b.angular_velocity == [0.; 3]
    }
}

impl World {
    // 后缀最小低端点是从当前位置往后所有候选的下界；即使某物体跨过任意多名也不会早停。
    pub(crate) fn refit(&mut self) -> (usize, f64) {
        let axis = self.last_axis;
        let mut minimum = f64::INFINITY;
        let mut widest: f64 = 0.;
        for entry in self.order[..self.count].iter_mut().rev() {
            let id = entry.id;
            let center = self.bodies[id].position[axis];
            let extent = self.derived[id].extent[axis];
            minimum = minimum.min(center - extent);
            entry.low = minimum;
            self.high[id] = center + extent;
            widest = widest.max(extent);
        }
        self.si.stats.refits += 1;
        (axis, widest * 2e-12)
    }
}

#[export_name = "setIncremental"]
pub extern "C" fn set_incremental(mode: u32) -> i32 {
    if mode > 15 || (mode & (REBUILD | PERSIST) != 0 && mode & REFIT == 0) {
        return -1;
    }
    let w = unsafe { &mut *core::ptr::addr_of_mut!(crate::WORLD) };
    w.si.plan.mode = mode;
    w.si.clear_manifolds();
    0
}
