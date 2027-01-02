//! 显式选择的空间分级。每次到期仍走同一个固定子步，远场不累积欠账或增大 dt。
use super::{dynamics, Body, World, CAPACITY, V};
#[path = "neighborhood.rs"]
mod neighborhood;
use neighborhood::Neighborhood;

const NEAR: u8 = 0;
const MIDDLE: u8 = 1;
const FAR: u8 = 2;
const SLEEP: u8 = 3;
const PERIODS: [u32; 3] = [1, 8, 32];
const HOLD: u8 = 24;

#[repr(C)]
#[derive(Default)]
struct Counts {
    // 本步积分前的分母和实际积分次数。碰撞后才唤醒的体参与响应，不冒充已积分。
    population: [u32; 4],
    integrated: [u32; 3],
    active: u32,
    wakes: u32,
    islands: u32,
    promoted: u32,
}

#[derive(Clone, Copy)]
struct Member {
    parent: u16,
    next: u16,
    hold: u8,
    quiet: u8,
    due: bool,
    visited: bool,
}

pub(super) struct Tiers {
    index: Neighborhood,
    nodes: [Member; CAPACITY],
    level: [u8; CAPACITY],
    priority: [u8; CAPACITY],
    queue: [u16; CAPACITY],
    length: usize,
    origin: [f64; CAPACITY],
    focus: f64,
    tick: u32,
    stats: Counts,
}

fn norm2(v: V) -> f64 {
    v[0] * v[0] + v[1] * v[1] + v[2] * v[2]
}

fn desired(body: &Body, node: &Member, old: u8, z: f64, dt: f64) -> u8 {
    let distance = (body.position[2] - z).abs();
    let speed2 = norm2(body.velocity);
    let radius = if body.radius > 0. {
        body.radius
    } else {
        norm2(body.half_size).sqrt()
    };
    // 触摸与外力保活；跨过四分之一包围球半径的高速体不能减频。
    if node.hold > 0
        || distance < 5.
        || (old == NEAR && distance < 5.5)
        || speed2 * dt * dt * 16. > radius * radius
    {
        NEAR
    } else if distance < 15. || (old == MIDDLE && distance < 16.) {
        MIDDLE
    } else if node.quiet >= 3 && speed2 < 0.0025 && norm2(body.angular_velocity) < 0.0025 {
        SLEEP
    } else {
        FAR
    }
}

impl Tiers {
    fn root(&mut self, mut i: usize) -> usize {
        while self.nodes[i].parent as usize != i {
            let next = self.nodes[i].parent as usize;
            self.nodes[i].parent = self.nodes[next].parent;
            i = next;
        }
        i
    }

    fn enqueue(&mut self, i: usize) {
        self.queue[self.length] = i as u16;
        self.length += 1;
        self.nodes[i].due = true;
        self.nodes[i].visited = false;
    }

    // 冻结岛只保留成员环。整岛入队后再拼接，不能沿静态墙唤醒无关岛。
    fn connect(&mut self, i: usize, j: usize) {
        let x = self.root(i);
        let y = self.root(j);
        if x == y {
            return;
        }
        let level = self.level[x].min(self.level[y]);
        if !self.nodes[j].due {
            let mut k = j;
            loop {
                self.enqueue(k);
                self.nodes[k].quiet = 0;
                self.stats.wakes += 1;
                k = self.nodes[k].next as usize;
                if k == j {
                    break;
                }
            }
        }
        let tail = self.nodes[x].next;
        self.nodes[x].next = self.nodes[y].next;
        self.nodes[y].next = tail;
        self.nodes[y].parent = x as u16;
        self.level[x] = level;
    }
}

impl World {
    pub(super) fn reset_tiers(&mut self) {
        let t = &mut self.tiers;
        t.index.reset();
        t.focus = 50.;
        t.tick = 0;
        t.length = 0;
        t.stats = Counts::default();
        for i in 0..self.count {
            t.nodes[i] = Member {
                parent: i as u16,
                next: i as u16,
                hold: 0,
                quiet: 0,
                due: false,
                visited: false,
            };
            t.level[i] = FAR;
            t.origin[i] = self.bodies[i].position[2];
            t.index.insert(i, &self.bodies[i], &self.derived[i]);
        }
    }

    pub(super) fn integrate_due(&mut self, dt: f64, impulse: Option<V>) {
        let t = &mut self.tiers;
        t.stats = Counts::default();
        t.length = 0;
        t.priority[..self.count].fill(SLEEP);
        // 先用上一轮已压平的根聚合最高优先级，所有成员共享一个时钟相位。
        for i in 0..self.count {
            let body = &self.bodies[i];
            if body.inverse == 0. {
                continue;
            }
            let node = &mut t.nodes[i];
            let target = desired(body, node, t.level[i], t.focus, dt);
            node.hold = node.hold.saturating_sub(1);
            node.due = false;
            let priority = &mut t.priority[node.parent as usize];
            *priority = (*priority).min(target);
        }
        for i in 0..self.count {
            let body = &mut self.bodies[i];
            if body.inverse == 0. {
                continue;
            }
            let parent = t.nodes[i].parent as usize;
            let level = t.priority[parent];
            t.stats.population[level as usize] += 1;
            if level < t.level[i] {
                t.stats.promoted += 1;
            }
            let was = t.level[i];
            t.level[i] = level;
            if level == SLEEP {
                if was != SLEEP {
                    body.velocity = [0.; 3];
                    body.angular_velocity = [0.; 3];
                    body.momentum = [0.; 3];
                }
                continue;
            }
            let period = PERIODS[level as usize];
            if was != SLEEP && (t.tick.wrapping_add(parent as u32) & (period - 1)) != 0 {
                continue;
            }
            t.enqueue(i);
            t.nodes[i].parent = i as u16;
            t.nodes[i].next = i as u16;
            t.stats.integrated[level as usize] += 1;
            if level == NEAR && (body.position[2] - t.focus).abs() < 5.5 {
                // 只向焦点带持续注入能量。岛联动或高速保护提级的远体不额外受风。
                if let Some(delta) = impulse {
                    for (axis, value) in delta.iter().enumerate() {
                        body.velocity[axis] += if i & (1 << axis) == 0 {
                            *value
                        } else {
                            -*value
                        };
                    }
                }
            } else if level == FAR {
                // 远场明确耗散；同步缩放角动量与角速度，避免转动惯量恢复旧角速度。
                for k in 0..3 {
                    body.velocity[k] *= 0.5;
                    body.momentum[k] *= 0.5;
                    body.angular_velocity[k] *= 0.5;
                }
            }
            // 分级对流时离开受力区会突然减速，单向堆积在慢区。用深度弹簧而非重置位置恢复密度。
            if level != FAR && impulse.is_some() {
                body.velocity[2] +=
                    (12. * (t.origin[i] - body.position[2]) - 2. * body.velocity[2]) * dt;
            }
            body.velocity[1] += self.gravity_y * dt;
            dynamics::integrate(body, &mut self.derived[i], dt);
        }
        t.tick = t.tick.wrapping_add(1);
    }

    pub(super) fn finish_tiers(&mut self) {
        let t = &mut self.tiers;
        t.stats.active = t.length as u32;
        for q in 0..t.length {
            let i = t.queue[q] as usize;
            let root = t.root(i);
            if root == i {
                t.stats.islands += 1;
            }
            t.nodes[i].parent = root as u16;
            t.level[i] = t.level[root];
            let b = &self.bodies[i];
            t.nodes[i].quiet = if t.level[i] == FAR
                && norm2(b.velocity) < 0.0025
                && norm2(b.angular_velocity) < 0.0025
            {
                t.nodes[i].quiet.saturating_add(1)
            } else {
                0
            };
            t.index.update(i, b, &self.derived[i]);
        }
    }
}

// 从同版本 P20-3 已验证的热身快照切入。init 已建立拓扑和惯量，
// 不能把延迟同步的欧拉角当作当前姿态，保留拷入的基向量和世界角动量。
#[export_name = "resumeTierPose"]
pub extern "C" fn resume() -> i32 {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(crate::WORLD) };
    if !w.ready || w.stream_start != w.count {
        return -1;
    }
    for i in 0..w.count {
        let b = &w.bodies[i];
        if !b
            .axes
            .as_flattened()
            .iter()
            .chain(&b.momentum)
            .all(|x| x.is_finite())
        {
            return -1;
        }
        w.derived[i].extent = dynamics::bounds(b);
    }
    w.reset_tiers();
    0
}

#[export_name = "setTierFocus"]
pub extern "C" fn set_focus(z: f64) -> i32 {
    if !z.is_finite() {
        return -1;
    }
    let w = unsafe { &mut *core::ptr::addr_of_mut!(crate::WORLD) };
    w.tiers.focus = z;
    0
}

#[export_name = "wakeTier"]
pub extern "C" fn wake(id: usize) -> i32 {
    let w = unsafe { &mut *core::ptr::addr_of_mut!(crate::WORLD) };
    if !w.ready || id >= w.count || w.bodies[id].inverse == 0. {
        return -1;
    }
    w.tiers.nodes[id].hold = HOLD;
    0
}

#[export_name = "tierStats"]
pub extern "C" fn stats() -> i32 {
    unsafe { core::ptr::addr_of!(crate::WORLD.tiers.stats) as i32 }
}

#[export_name = "tierLevels"]
pub extern "C" fn levels() -> i32 {
    unsafe { core::ptr::addr_of!(crate::WORLD.tiers.level) as i32 }
}
