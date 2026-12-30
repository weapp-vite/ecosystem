use super::{add, bounds, cross, dot, euler, initialize, integrate, normalize, rotate, solve, sqrt, sub, tensor, Body, Derived, V};
use crate::{geometry, pair, Contact, World, CAPACITY, WORDS, WORLD};

#[path = "constraints.rs"]
mod constraints;
#[path = "islands.rs"]
mod islands;
use constraints::{Joint, HINGE, ROPE};
use islands::Islands;

struct Links {
    sleep: Islands,
    joints: [Joint; 2 * CAPACITY],
    count: usize,
    disabled: [[u64; WORDS]; CAPACITY],
    inertia: [V; CAPACITY],
}

// 与 WORLD 相同的单实例、零宿主回调约束。只在导出入口取得独占引用。
static mut LINKS: Links = unsafe { core::mem::zeroed() };
static mut BOUNCE: f64 = 0.;

fn state() -> (&'static mut World, &'static mut Links) {
    unsafe { (&mut *core::ptr::addr_of_mut!(WORLD), &mut *core::ptr::addr_of_mut!(LINKS)) }
}

pub(super) fn threshold() -> f64 {
    unsafe { BOUNCE }
}

#[export_name = "initJoints"]
pub extern "C" fn init_joints(x: f64, y: f64, z: f64, speed: f64, spin: f64, delay: f64, threshold: f64) -> i32 {
    let (w, l) = state();
    if w.ready || ![x, y, z, speed, spin, delay, threshold].iter().all(|n| n.is_finite())
        || speed < 0. || spin < 0. || threshold < 0. || (delay < 0. && delay != -1.) {
        return 1;
    }
    w.ready = true;
    l.sleep.gravity = [x, y, z];
    l.sleep.speed2 = speed * speed;
    l.sleep.spin2 = spin * spin;
    l.sleep.delay = delay;
    unsafe { BOUNCE = threshold; }
    0
}

#[no_mangle]
pub extern "C" fn sleeping() -> i32 {
    unsafe { core::ptr::addr_of!(LINKS.sleep.asleep) as i32 }
}

#[no_mangle]
pub extern "C" fn inertia() -> i32 {
    unsafe { core::ptr::addr_of!(LINKS.inertia) as i32 }
}

impl Links {
    fn notify(&mut self, w: &World, id: usize) {
        if self.sleep.delay < 0. {
            return;
        }
        if w.bodies[id].inverse != 0. {
            self.sleep.wake(w, id);
            return;
        }
        // 固定体不参与并查集；移动前后都要检查旧支撑、新接触及其关联负载。
        for j in &self.joints[..self.count] {
            if j.a == id || j.b == id {
                self.sleep.wake(w, if j.a == id { j.b } else { j.a });
            }
        }
        let mut hit = Contact::default();
        for e in &w.order[..w.count] {
            if self.sleep.asleep[e.id] != 0 && geometry::collide(&w.bodies[id], &w.bodies[e.id], &mut hit) >= 0. {
                self.sleep.wake(w, e.id);
            }
        }
    }

    fn filter(&mut self, a: usize, b: usize, disabled: bool) {
        let (i, j) = (a.min(b), a.max(b));
        let bits = &mut self.disabled[i][j / 64];
        let mask = 1 << (j % 64);
        if disabled { *bits |= mask; } else { *bits &= !mask; }
    }

    fn detach(&mut self, w: &World, index: usize) {
        let j = self.joints[index];
        self.joints.copy_within(index + 1..self.count, index);
        self.count -= 1;
        if j.filter && !self.joints[..self.count].iter().any(|x| x.filter && ((x.a == j.a && x.b == j.b) || (x.b == j.a && x.a == j.b))) {
            self.filter(j.a, j.b, false);
        }
        self.sleep.wake(w, j.a);
        self.sleep.wake(w, j.b);
    }

    fn contacts(&mut self, w: &mut World, first: bool) -> bool {
        // 与旋转世界同序：每轮冻结主轴区间。移除后槽位可能不连续，遍历存活索引。
        let order = &mut w.order[..w.count];
        let mut lo = [f64::INFINITY; 3];
        let mut hi = [f64::NEG_INFINITY; 3];
        for e in order.iter() {
            let p = w.bodies[e.id].position;
            for k in 0..3 {
                lo[k] = lo[k].min(p[k]);
                hi[k] = hi[k].max(p[k]);
            }
        }
        let mut axis = 0;
        for k in 1..3 {
            if hi[k] - lo[k] > hi[axis] - lo[axis] { axis = k; }
        }
        let margin = w.sort_intervals(axis);
        let mut changed = false;
        let mut hit = Contact::default();
        for i in 0..w.count {
            let a = w.order[i].id;
            let end = w.high[a] + margin;
            for e in &w.order[i + 1..w.count] {
                if e.low > end { break; }
                let b = e.id;
                if !self.sleep.active(w, a) && !self.sleep.active(w, b) { continue; }
                w.candidates += first as i32;
                let (u, v) = (a.min(b), a.max(b));
                if self.disabled[u][v / 64] & (1 << (v % 64)) != 0 { continue; }
                let depth = geometry::collide(&w.bodies[a], &w.bodies[b], &mut hit);
                if depth >= 0. {
                    w.contacts += first as i32;
                    self.sleep.connect(w, a, b, Some(hit.normal));
                    let (left, right) = pair(&mut w.bodies, a, b);
                    changed |= solve(left, right, &w.derived[a], &w.derived[b], &hit, depth);
                }
            }
        }
        changed
    }
}

#[export_name = "addBody"]
pub extern "C" fn add_body(id: usize) -> i32 {
    let (w, l) = state();
    if id >= CAPACITY || w.count == CAPACITY { return 1; }
    let Some(d) = initialize(&mut w.bodies[id]) else { return 1; };
    w.derived[id] = d;
    l.inertia[id] = d.inverse_inertia.map(|x| if x == 0. { 0. } else { 1. / x });
    l.sleep.reset(id);
    w.order[w.count].id = id;
    w.count += 1;
    if w.bodies[id].inverse == 0. { l.notify(w, id); }
    0
}

#[export_name = "removeBody"]
pub extern "C" fn remove_body(id: usize) {
    let (w, l) = state();
    if let Some(i) = w.order[..w.count].iter().position(|e| e.id == id) {
        l.notify(w, id);
        for k in (0..l.count).rev() {
            if l.joints[k].a == id || l.joints[k].b == id { l.detach(w, k); }
        }
        w.order.copy_within(i + 1..w.count, i);
        w.count -= 1;
    }
}

#[no_mangle]
pub extern "C" fn clear() {
    let (w, l) = state();
    for i in 0..l.count {
        let j = l.joints[i];
        if j.filter { l.filter(j.a, j.b, false); }
    }
    l.count = 0;
    w.count = 0;
}

#[export_name = "addJoint"]
pub extern "C" fn add_joint(a: usize, b: usize, kind: usize, filter: i32, length: f64, stiffness: f64, damping: f64,
    ax: f64, ay: f64, az: f64, bx: f64, by: f64, bz: f64,
    ux: f64, uy: f64, uz: f64, vx: f64, vy: f64, vz: f64) -> i32 {
    let (w, l) = state();
    if l.count == l.joints.len() || a >= CAPACITY || b >= CAPACITY || a == b
        || (w.bodies[a].inverse == 0. && w.bodies[b].inverse == 0.) || kind > ROPE
        || ![length, stiffness, damping].iter().all(|n| *n >= 0. && n.is_finite()) {
        return 1;
    }
    let mut axes = [[ux, uy, uz], [vx, vy, vz]];
    if kind == HINGE {
        for axis in &mut axes {
            let length = libm::hypot(libm::hypot(axis[0], axis[1]), axis[2]);
            if length == 0. || !length.is_finite() { return 1; }
            for x in axis { *x /= length; }
        }
    }
    l.joints[l.count] = Joint { a, b, kind, filter: filter != 0, length, stiffness, damping, axes, anchors: [[ax, ay, az], [bx, by, bz]] };
    l.count += 1;
    if filter != 0 { l.filter(a, b, true); }
    l.sleep.wake(w, a);
    l.sleep.wake(w, b);
    0
}

#[export_name = "removeJoint"]
pub extern "C" fn remove_joint(index: usize) {
    let (w, l) = state();
    if index < l.count { l.detach(w, index); }
}

#[no_mangle]
pub extern "C" fn intersects(a: usize, b: usize) -> i32 {
    let (w, _) = state();
    (geometry::collide(&w.bodies[a], &w.bodies[b], &mut Contact::default()) >= 0.) as i32
}

#[no_mangle]
pub extern "C" fn wake(id: usize) {
    let (w, l) = state();
    l.notify(w, id);
}

#[export_name = "setPose"]
pub extern "C" fn set_pose(id: usize, rotation: i32, x: f64, y: f64, z: f64) -> i32 {
    let (w, l) = state();
    let mut body = w.bodies[id];
    if rotation != 0 {
        body.rotation = [x, y, z];
        let Some(d) = initialize(&mut body) else { return 1; };
        w.derived[id] = d;
    } else {
        body.position = [x, y, z];
    }
    l.notify(w, id);
    w.bodies[id] = body;
    if body.inverse == 0. { l.notify(w, id); }
    0
}

#[export_name = "setMotion"]
pub extern "C" fn set_motion(id: usize, mode: i32, x: f64, y: f64, z: f64, px: f64, py: f64, pz: f64) -> i32 {
    let (w, l) = state();
    let b = &mut w.bodies[id];
    if b.inverse == 0. { return 0; }
    let value = [x, y, z];
    let (mut v, mut spin, mut momentum) = (b.velocity, b.angular_velocity, b.momentum);
    match mode {
        0 => v = value,
        1 => {
            spin = value;
            momentum = tensor(&b.axes, l.inertia[id], spin);
        }
        _ => {
            add(&mut v, value, b.inverse);
            if mode == 3 {
                let arm = sub([px, py, pz], b.position);
                add(&mut momentum, cross(arm, value), 1.);
                spin = tensor(&b.axes, w.derived[id].inverse_inertia, momentum);
            }
        }
    }
    if !v.iter().chain(&spin).chain(&momentum).all(|n| n.is_finite()) { return 1; }
    b.velocity = v;
    b.angular_velocity = spin;
    b.momentum = momentum;
    l.sleep.wake(w, id);
    0
}

#[export_name = "stepJoints"]
pub extern "C" fn step_joints(dt: f64, iterations: i32, steps: i32) -> i32 {
    let (w, l) = state();
    if !w.ready || !(1..=64).contains(&iterations) || !(1..=32).contains(&steps) || !dt.is_finite() || dt <= 0. { return 1; }
    w.contacts = 0;
    w.candidates = 0;
    for _ in 0..steps {
        let mut active = false;
        for e in &w.order[..w.count] {
            if l.sleep.active(w, e.id) {
                active = true;
                let b = &mut w.bodies[e.id];
                add(&mut b.velocity, l.sleep.gravity, dt);
                integrate(b, &mut w.derived[e.id], dt);
            }
        }
        if !active { break; }
        for pass in 0..iterations {
            let mut changed = false;
            for joint in &l.joints[..l.count] {
                changed |= joint.solve(w, &mut l.sleep, dt, pass == 0);
            }
            if !(l.contacts(w, pass == 0) || changed) { break; }
        }
        l.sleep.finish(w, dt);
    }
    0
}
