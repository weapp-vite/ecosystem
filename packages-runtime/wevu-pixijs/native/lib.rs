#![no_std]

mod geometry;
mod grid;
mod joints;
mod motion;
mod sequential;
mod sleep;
use geometry::{collide, resolve};
use grid::Grid;
use sleep::Sleep;

const MAX: usize = 5004;
const CONTACT_CAPACITY: usize = 65536;

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}

extern "C" {
    #[link_name = "sqrt"]
    fn square_root(value: f64) -> f64;
}
#[inline]
fn sqrt(value: f64) -> f64 {
    unsafe { square_root(value) }
}

// ABI 1：固定步内由内核独占状态。只有调用返回后宿主才能改写槽位。
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Body {
    x: f64,
    y: f64,
    vx: f64,
    vy: f64,
    angle: f64,
    omega: f64,
    width: f64,
    height: f64,
    inverse: f64,
    inertia_inverse: f64,
    restitution: f64,
    friction: f64,
    c: f64,
    s: f64,
    hx: f64,
    hy: f64,
    idle: f64,
    category: u32,
    mask: u32,
    flags: u32,
    group: u32,
}
impl Body {
    fn circle(&self) -> bool {
        self.flags & 1 != 0
    }
    fn sensor(&self) -> bool {
        self.flags & 2 != 0
    }
    fn bullet(&self) -> bool {
        self.flags & 4 != 0
    }
    fn sleeping(&self) -> bool {
        self.flags & 8 != 0
    }
    fn active(&self) -> bool {
        self.inverse != 0. && !self.sleeping()
    }
    fn orient(&mut self) {
        (self.s, self.c) = libm::sincos(self.angle);
        if self.circle() {
            self.hx = self.width * 0.5;
            self.hy = self.hx;
            return;
        }
        self.hx = (self.c.abs() * self.width + self.s.abs() * self.height) * 0.5;
        self.hy = (self.s.abs() * self.width + self.c.abs() * self.height) * 0.5;
    }
}
#[repr(C)]
#[derive(Clone, Copy)]
struct Joint {
    a: u32,
    b: u32,
    kind: u32,
    reserved: u32,
    ax: f64,
    ay: f64,
    bx: f64,
    by: f64,
    length: f64,
    stiffness: f64,
    damping: f64,
}
#[derive(Clone, Copy, Default)]
struct Hit {
    nx: f64,
    ny: f64,
    depth: f64,
    x: f64,
    y: f64,
}

struct Contacts {
    enabled: bool,
    used: usize,
    data: [u32; CONTACT_CAPACITY],
}
impl Contacts {
    fn enabled(&self) -> bool {
        self.enabled
    }
    fn touch(&mut self, i: usize, j: usize) {
        if self.enabled {
            if self.used < CONTACT_CAPACITY {
                self.data[self.used] = ((i as u32) << 16) | j as u32;
            }
            self.used += 1;
        }
    }
}
fn accepts(a: &Body, b: &Body) -> bool {
    (a.inverse != 0. || b.inverse != 0.) && a.category & b.mask != 0 && b.category & a.mask != 0
}
fn two(b: &mut [Body], i: usize, j: usize) -> (&mut Body, &mut Body) {
    if i < j {
        let (l, r) = b.split_at_mut(j);
        (&mut l[i], &mut r[0])
    } else {
        let (l, r) = b.split_at_mut(i);
        (&mut r[0], &mut l[j])
    }
}
fn wake(bodies: &mut [Body], i: usize) {
    let group = bodies[i].group;
    bodies[i].idle = 0.;
    if group != 0 {
        for b in bodies {
            if b.group == group {
                b.flags &= !8;
                b.idle = 0.;
                b.group = 0;
            }
        }
    }
}

struct Solver {
    contacts: Contacts,
    sleep: Sleep,
    stats: [u32; 3],
    threshold: f64,
    sleeping: bool,
    first: bool,
    sequential: bool,
    collecting: bool,
    batch: sequential::Batch,
    gravity: sequential::Gravity,
}
impl Solver {
    #[inline(always)]
    fn visit<const SIMPLE: bool>(&mut self, bodies: &mut [Body], i: usize, j: usize) -> bool {
        let a = &bodies[i];
        let b = &bodies[j];
        if !accepts(a, b) {
            return false;
        }
        let idle = !SIMPLE && self.sleeping && !a.active() && !b.active();
        if idle && !self.contacts.enabled {
            return false;
        }
        if self.first {
            self.stats[0] += 1;
        }
        if (a.x - b.x).abs() > a.hx + b.hx || (a.y - b.y).abs() > a.hy + b.hy {
            return false;
        }
        let Some(hit) = collide(a, b) else {
            return false;
        };
        if self.first {
            self.stats[1] += 1;
        }
        if !SIMPLE {
            self.contacts.touch(i, j);
        }
        if idle || a.sensor() || b.sensor() {
            return false;
        }
        if !SIMPLE && self.sleeping {
            if a.inverse != 0. && b.inverse != 0. {
                self.sleep.connect(i, j)
            }
            if bodies[i].sleeping() {
                wake(bodies, i)
            }
            if bodies[j].sleeping() {
                wake(bodies, j)
            }
        }
        if SIMPLE && self.collecting {
            self.batch.push(bodies, i, j, hit);
            return false;
        }
        let (a, b) = two(bodies, i, j);
        let changed = resolve(a, b, hit, self.threshold);
        if SIMPLE && self.gravity.dt > 0. && (a.inverse == 0. || b.inverse == 0.) && hit.depth > 0.
        {
            let body = if a.inverse == 0. { &*b } else { &*a };
            let arm = (hit.x - body.x) * hit.ny - (hit.y - body.y) * hit.nx;
            self.gravity.project(a, b, hit.nx, hit.ny, hit.depth, arm);
        }
        changed
    }
}
struct World {
    bodies: [Body; MAX],
    grid: Grid,
    motion: motion::Motion,
    solver: Solver,
    results: [u16; MAX],
    ray: [f64; 3],
    dirty: bool,
}
// 所有字段均为可取零的数值/布尔值和固定长度数组。模块无导入、无回调，实例不共用。
static mut WORLD: World = unsafe { core::mem::zeroed() };
fn world() -> &'static mut World {
    unsafe { &mut *core::ptr::addr_of_mut!(WORLD) }
}

#[no_mangle]
pub extern "C" fn enable_sequential() {
    world().solver.sequential = true;
}
#[no_mangle]
pub extern "C" fn abi() -> u32 {
    1
}
#[no_mangle]
pub extern "C" fn ptr(kind: u32) -> usize {
    let w = world();
    match kind {
        0 => w.bodies.as_ptr() as usize,
        1 => core::ptr::addr_of_mut!(w.solver.batch.arena) as usize,
        2 => w.solver.contacts.data.as_ptr() as usize,
        3 => w.solver.stats.as_ptr() as usize,
        4 => w.results.as_ptr() as usize,
        5 => w.ray.as_ptr() as usize,
        6 => core::mem::size_of::<Body>(),
        7 => core::mem::size_of::<Joint>(),
        8 => MAX,
        9 => CONTACT_CAPACITY,
        _ => 0,
    }
}
#[no_mangle]
pub extern "C" fn pose(i: usize) {
    let w = world();
    w.dirty = true;
    if i < MAX {
        w.bodies[i].orient()
    }
}
#[no_mangle]
pub extern "C" fn disturb(n: usize, m: usize, i: usize, neighbors: u32) {
    let w = world();
    w.dirty = true;
    let bodies = &mut w.bodies[..n];
    wake(bodies, i);
    if neighbors == 0 {
        return;
    }
    let b = bodies[i];
    if !b.sensor() {
        for j in 0..n {
            let other = &bodies[j];
            if other.sleeping()
                && (other.x - b.x).abs() <= other.hx + b.hx + 1e-7
                && (other.y - b.y).abs() <= other.hy + b.hy + 1e-7
            {
                wake(bodies, j)
            }
        }
    }
    for joint in unsafe { &w.solver.batch.arena.joints[..m] } {
        let (a, b) = (joint.a as usize, joint.b as usize);
        if a == i || b == i {
            wake(bodies, a);
            wake(bodies, b)
        }
    }
}

#[no_mangle]
pub extern "C" fn step(
    n: usize,
    m: usize,
    dt: f64,
    gx: f64,
    gy: f64,
    cell: f64,
    iterations: usize,
    threshold: f64,
    speed2: f64,
    angular: f64,
    delay: f64,
    events: u32,
) -> u32 {
    let w = world();
    let s = &mut w.solver;
    let bodies = &mut w.bodies[..n];
    s.stats = [0; 3];
    s.contacts.used = 0;
    s.contacts.enabled = events != 0;
    s.threshold = threshold;
    s.sleeping = delay >= 0.;
    let mut moving = false;
    let mut bullets = false;
    for b in bodies.iter_mut() {
        bullets |= b.bullet();
        if b.active() {
            moving = true;
            b.vx += gx * dt;
            b.vy += gy * dt;
            if b.omega != 0. {
                b.angle += b.omega * dt;
                // 圆的碰撞包围盒不随角度变化，但关节的局部锚点会随其旋转。
                if !b.circle() || m != 0 {
                    b.orient()
                }
            }
        }
    }
    if !moving && !s.contacts.enabled {
        return 1;
    }
    w.dirty = true;
    if s.sleeping {
        s.sleep.reset(n)
    }
    let si = s.sequential && m == 0 && !bullets && !s.sleeping && !s.contacts.enabled;
    s.gravity = sequential::Gravity::default();
    if si && (gx != 0. || gy != 0.) {
        // 速度已在整步末端，位移用首末速度的平均值。碰撞后不再追加重力。
        let half_x = gx * dt * 0.5;
        let half_y = gy * dt * 0.5;
        for b in bodies.iter_mut() {
            if b.active() {
                b.x += (b.vx - half_x) * dt;
                b.y += (b.vy - half_y) * dt;
            }
        }
    } else if !bullets {
        motion::translate(bodies, dt);
    } else if !motion::advance(bodies, dt, threshold, &mut s.contacts, &mut w.motion) {
        return 2;
    }
    if si {
        s.batch.begin(threshold);
        s.first = true;
        s.collecting = true;
        w.grid.rebuild::<true>(bodies, cell, Some(s));
        s.collecting = false;
        let gravity = if threshold == 0. && (gx != 0. || gy != 0.) {
            sequential::Gravity { x: gx, y: gy, dt }
        } else {
            sequential::Gravity::default()
        };
        if s.batch.solve(bodies, iterations, gravity) {
            s.gravity = gravity;
            s.first = false;
            w.grid.rebuild::<true>(bodies, cell, Some(s));
            w.dirty = true;
            return 4;
        }
        // 约束容量不足时还未施加冲量，恢复常规路径使用的末速度位移。
        if gx != 0. || gy != 0. {
            for b in bodies.iter_mut() {
                if b.active() {
                    b.x += gx * dt * 0.5 * dt;
                    b.y += gy * dt * 0.5 * dt;
                }
            }
        }
        s.stats = [0; 3];
    }
    for pass in 0..iterations {
        s.first = pass == 0;
        for j in unsafe { &s.batch.arena.joints[..m] } {
            let (i, k) = (j.a as usize, j.b as usize);
            if s.sleeping && s.first && bodies[i].inverse != 0. && bodies[k].inverse != 0. {
                s.sleep.connect(i, k)
            }
            if bodies[i].active() || bodies[k].active() {
                if bodies[i].sleeping() {
                    wake(bodies, i)
                }
                if bodies[k].sleeping() {
                    wake(bodies, k)
                }
                let (a, b) = two(bodies, i, k);
                joints::solve(a, b, j, dt, pass);
            }
        }
        let changed = if !s.sleeping && !s.contacts.enabled {
            w.grid.rebuild::<true>(bodies, cell, Some(s))
        } else {
            w.grid.rebuild::<false>(bodies, cell, Some(s))
        };
        w.dirty = changed;
        if !changed && m == 0 {
            break;
        }
    }
    if s.contacts.used > CONTACT_CAPACITY {
        return 3;
    }
    s.stats[2] = s.contacts.used as u32;
    if s.sleeping {
        s.sleep.finish(bodies, dt, speed2, angular, delay)
    }
    1
}
#[no_mangle]
pub extern "C" fn intersects(i: usize, j: usize) -> u32 {
    let w = world();
    collide(&w.bodies[i], &w.bodies[j]).is_some() as u32
}
#[no_mangle]
pub extern "C" fn query(n: usize, x: f64, y: f64, width: f64, height: f64) -> usize {
    let w = world();
    let area = Body {
        x: x + width / 2.,
        y: y + height / 2.,
        width,
        height,
        c: 1.,
        hx: width / 2.,
        hy: height / 2.,
        ..Body::default()
    };
    let mut count = 0;
    for (i, b) in w.bodies[..n].iter().enumerate() {
        if collide(&area, b).is_some() {
            w.results[count] = i as u16;
            count += 1
        }
    }
    count
}
#[no_mangle]
pub extern "C" fn raycast(
    n: usize,
    x: f64,
    y: f64,
    dx: f64,
    dy: f64,
    mask: u32,
    sensors: u32,
    cell: f64,
) -> i32 {
    let w = world();
    let bodies = &mut w.bodies[..n];
    if n == 0 {
        return -1;
    }
    if w.dirty {
        w.grid.rebuild::<false>(bodies, cell, None);
        w.dirty = false
    }
    w.grid
        .cast(bodies, x, y, dx, dy, mask, sensors != 0, cell, &mut w.ray)
}
