use super::{dot, V};
use crate::{World, CAPACITY};

// 每轮重建活动岛；睡眠时保留压平的根，唤醒不会通过共享静态支点传播。
pub(super) struct Islands {
    pub gravity: V,
    pub speed2: f64,
    pub spin2: f64,
    pub delay: f64,
    pub asleep: [u8; CAPACITY],
    supported: [bool; CAPACITY],
    parent: [usize; CAPACITY],
    idle: [f64; CAPACITY],
}

impl Islands {
    pub fn reset(&mut self, id: usize) {
        self.parent[id] = id;
        self.idle[id] = 0.;
        self.asleep[id] = 0;
        self.supported[id] = false;
    }

    pub fn wake(&mut self, w: &World, id: usize) {
        self.idle[id] = 0.;
        if self.asleep[id] != 0 {
            let group = self.parent[id];
            for e in &w.order[..w.count] {
                if self.asleep[e.id] != 0 && self.parent[e.id] == group {
                    self.reset(e.id);
                }
            }
        }
    }

    fn root(&mut self, mut id: usize) -> usize {
        while self.parent[id] != id {
            self.parent[id] = self.parent[self.parent[id]];
            id = self.parent[id];
        }
        id
    }

    pub fn active(&self, w: &World, id: usize) -> bool {
        w.bodies[id].inverse != 0. && self.asleep[id] == 0
    }

    pub fn connect(&mut self, w: &World, a: usize, b: usize, normal: Option<V>) {
        if self.delay < 0. {
            return;
        }
        for id in [a, b] {
            if self.asleep[id] != 0 {
                self.wake(w, id);
            }
        }
        let x = self.root(a);
        let y = self.root(b);
        let dynamic_a = w.bodies[a].inverse != 0.;
        if !dynamic_a || w.bodies[b].inverse == 0. {
            // 接触法线从 B 指向 A，侧墙不能让下落中的物体进入休眠。
            if normal.is_none_or(|n| dot(self.gravity, n) * if dynamic_a { 1. } else { -1. } < 0.) {
                self.supported[if dynamic_a { x } else { y }] = true;
            }
        } else if x != y {
            self.parent[y] = x;
            self.supported[x] |= self.supported[y];
        }
    }

    pub fn finish(&mut self, w: &mut World, dt: f64) {
        if self.delay < 0. {
            return;
        }
        let order = &w.order[..w.count];
        for e in order {
            let i = e.id;
            if self.active(w, i) {
                let r = self.root(i);
                let b = &w.bodies[i];
                if (self.gravity != [0.; 3] && !self.supported[r])
                    || dot(b.velocity, b.velocity) > self.speed2
                    || dot(b.angular_velocity, b.angular_velocity) > self.spin2
                {
                    self.idle[r] = -1.;
                } else {
                    self.idle[r] = self.idle[r].min(self.idle[i]);
                }
                self.parent[i] = r;
            }
        }
        for e in order {
            let i = e.id;
            if self.active(w, i) && self.parent[i] == i {
                self.idle[i] = if self.idle[i] < 0. { 0. } else { self.idle[i] + dt };
            }
        }
        for e in order {
            let i = e.id;
            if self.active(w, i) {
                self.idle[i] = self.idle[self.parent[i]];
                self.supported[i] = false;
                if self.idle[i] > 0. && self.idle[i] >= self.delay {
                    self.asleep[i] = 1;
                    let b = &mut w.bodies[i];
                    b.velocity = [0.; 3];
                    b.angular_velocity = [0.; 3];
                    b.momentum = [0.; 3];
                } else {
                    self.parent[i] = i;
                }
            }
        }
    }
}
