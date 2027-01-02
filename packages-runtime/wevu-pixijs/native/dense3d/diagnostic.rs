//! 仅供独立诊断产物。原地求解照常进行，额外探针不修改参与求解的刚体和流形。
use super::{dynamics, geometry, Body, Contact, Derived, WORLD};
use core::hint::black_box;

const REPEAT: usize = 4;
const INDEX: i32 = 1;
const SAT: i32 = 2;
const BOX: i32 = 3;
const SPHERE: i32 = 4;
const COPY: i32 = 5;
const IMPULSE: i32 = 6;

#[repr(C)]
pub(super) struct Probe {
    mode: i32,
    pub axis: u32,
    pub pairs: u32,
    pub boxes: u32,
    pub manifolds: u32,
    pub contacts: u32,
    pub rescans: u32,
    pub words: u32,
    pub visits: u32,
    pub candidates: u32,
    pub points: u32,
    pub positive: u32,
    pub changed: u32,
}

impl Probe {
    pub fn build_only(&self) -> bool {
        self.mode == INDEX
    }

    pub fn narrow(&mut self, a: &Body, b: &Body) {
        self.pairs += 1;
        let boxes = a.radius == 0. && b.radius == 0.;
        if boxes {
            self.boxes += 1;
        }
        if !(boxes && matches!(self.mode, SAT | BOX) || !boxes && self.mode == SPHERE) {
            return;
        }
        let mut scratch = Contact::default();
        for _ in 0..REPEAT {
            let depth = if boxes {
                geometry::boxes(black_box(a), black_box(b), &mut scratch, self.mode == SAT)
            } else {
                geometry::collide(black_box(a), black_box(b), &mut scratch)
            };
            black_box((depth, &scratch));
        }
    }

    pub fn response(
        &mut self,
        a: &Body,
        b: &Body,
        da: &Derived,
        db: &Derived,
        hit: &Contact,
        depth: f64,
    ) {
        self.contacts += 1;
        self.points += hit.count.max(1) as u32;
        self.positive += u32::from(depth > 0.);
        if a.radius == 0. && b.radius == 0. {
            self.manifolds += 1;
        }
        if !matches!(self.mode, COPY | IMPULSE) {
            return;
        }
        for _ in 0..REPEAT {
            let (mut left, mut right) = (*black_box(a), *black_box(b));
            if self.mode == IMPULSE {
                dynamics::solve(&mut left, &mut right, da, db, hit, depth);
            }
            black_box((&left, &right));
        }
    }
}

// 只做主轴选择和区间排序。宿主必须恢复本轮输入之后再执行建格或真实扫描。
#[export_name = "probeSort"]
pub extern "C" fn probe_sort() -> i32 {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(WORLD) };
    if !w.ready {
        return -1;
    }
    black_box(w.index()).0 as i32
}

#[export_name = "probeStats"]
pub extern "C" fn probe_stats() -> i32 {
    unsafe { core::ptr::addr_of!(WORLD.probe.axis) as i32 }
}

#[export_name = "probeRepeats"]
pub extern "C" fn probe_repeats() -> usize {
    REPEAT
}

// 第一次扫描前已经由 profileIntegrate 完成积分。返回值沿用真实求解的提前结束条件。
#[export_name = "probeRound"]
pub extern "C" fn probe_round(mode: i32, first: i32) -> i32 {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(WORLD) };
    if !w.ready || !(0..=IMPULSE).contains(&mode) {
        return -1;
    }
    w.probe = Probe {
        mode,
        axis: 0,
        pairs: 0,
        boxes: 0,
        manifolds: 0,
        contacts: 0,
        rescans: 0,
        words: 0,
        visits: 0,
        candidates: 0,
        points: 0,
        positive: 0,
        changed: 0,
    };
    let changed = w.sweep(first != 0);
    w.probe.mode = 0;
    i32::from(changed)
}
