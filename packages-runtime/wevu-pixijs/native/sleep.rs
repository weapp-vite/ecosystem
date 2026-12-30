use crate::{Body, MAX};

pub(super) struct Sleep {
    // 非负数指向父节点。根保存负的岛大小；判定后用 i32::MIN 表示未就绪，
    // 用 -(MAX + 组号) 区分已分组的根和尚未分组的根。
    parents: [i32; MAX],
    occupied: [bool; MAX + 1],
}

impl Sleep {
    pub(super) fn reset(&mut self, n: usize) {
        self.parents[..n].fill(-1);
    }

    fn root(&mut self, mut i: usize) -> usize {
        while self.parents[i] >= 0 {
            let parent = self.parents[i] as usize;
            if self.parents[parent] < 0 {
                return parent;
            }
            self.parents[i] = self.parents[parent];
            i = self.parents[i] as usize;
        }
        i
    }

    pub(super) fn connect(&mut self, i: usize, j: usize) {
        let mut a = self.root(i);
        let mut b = self.root(j);
        if a == b {
            return;
        }
        if self.parents[a] > self.parents[b] {
            core::mem::swap(&mut a, &mut b);
        }
        self.parents[a] += self.parents[b];
        self.parents[b] = a as i32;
    }

    pub(super) fn finish(
        &mut self,
        bodies: &mut [Body],
        dt: f64,
        speed_squared: f64,
        angular_speed: f64,
        delay: f64,
    ) {
        // 删除刚体后下标会改变。保留旧岛仍在使用的编号，只从 1..=n 分配空号。
        let n = bodies.len();
        self.occupied[..=n].fill(false);
        for (i, b) in bodies.iter_mut().enumerate() {
            if b.sleeping() {
                if b.group as usize <= n {
                    self.occupied[b.group as usize] = true;
                }
                continue;
            }
            if !b.active() || b.sensor() {
                continue;
            }
            let moving = b.vx * b.vx + b.vy * b.vy > speed_squared || b.omega.abs() > angular_speed;
            b.idle = if moving { 0.0 } else { b.idle + dt };
            if moving || b.idle < delay {
                let root = self.root(i);
                self.parents[root] = i32::MIN;
            }
        }

        let mut next = 1;
        for (i, b) in bodies.iter_mut().enumerate() {
            if !b.active() || b.sensor() {
                continue;
            }
            let root = self.root(i);
            let state = self.parents[root];
            if state == i32::MIN {
                continue;
            }
            if state >= -(MAX as i32) {
                while self.occupied[next] {
                    next += 1;
                }
                self.parents[root] = -(MAX as i32) - next as i32;
                next += 1;
            }
            b.group = (-self.parents[root] - MAX as i32) as u32;
            b.flags |= 8;
            b.vx = 0.0;
            b.vy = 0.0;
            b.omega = 0.0;
        }
    }
}
