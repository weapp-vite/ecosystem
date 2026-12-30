use crate::{geometry::impulse as apply, sqrt, two, Body, Hit, Joint, MAX};

// 两种布局只含定长数值，所有位模式均有效。仅无关节时复用；宿主添加关节会写满其有效字段。
#[repr(C)]
pub(super) union Arena {
    pub joints: [Joint; MAX],
    points: [Constraint; MAX],
}

#[derive(Clone, Copy)]
#[repr(C)]
struct Constraint {
    i: u32,
    j: u32,
    nx: f64,
    ny: f64,
    ra: f64,
    rb: f64,
    ta: f64,
    tb: f64,
    separation: f64,
    restitution: f64,
    effective: f64,
    normal: f64,
    tangent: f64,
}

pub(super) struct Batch {
    pub arena: Arena,
    threshold: f64,
    used: usize,
}
impl Batch {
    pub fn begin(&mut self, threshold: f64) {
        self.used = 0;
        self.threshold = threshold;
    }
    pub fn push(&mut self, bodies: &[Body], i: usize, j: usize, h: Hit) {
        if self.used >= MAX {
            self.used = MAX + 1;
            return;
        }
        let a = &bodies[i];
        let b = &bodies[j];
        let (nx, ny) = (h.nx, h.ny);
        let (ax, ay) = (h.x - a.x, h.y - a.y);
        let (bx, by) = (h.x - b.x, h.y - b.y);
        let ra = ax * ny - ay * nx;
        let rb = bx * ny - by * nx;
        let effective = 1.
            / (a.inverse + b.inverse + ra * ra * a.inertia_inverse + rb * rb * b.inertia_inverse);
        unsafe {
            self.arena.points[self.used] = Constraint {
                i: i as u32,
                j: j as u32,
                nx,
                ny,
                ra,
                rb,
                ta: ax * nx + ay * ny,
                tb: bx * nx + by * ny,
                separation: (b.x - a.x) * nx + (b.y - a.y) * ny + h.depth,
                restitution: a.restitution.max(b.restitution),
                effective,
                normal: 0.,
                tangent: 0.,
            };
        }
        self.used += 1;
    }
    pub fn solve(&mut self, bodies: &mut [Body], iterations: usize, gravity: Gravity) -> bool {
        // 建表阶段不写刚体，溢出时可从完全相同的状态退回原算法。
        if self.used > MAX {
            return false;
        }
        let points = unsafe { &mut self.arena.points[..self.used] };
        for pass in 0..iterations {
            // 非弹性约束先超松弛以加快支撑力传播，末轮按实际闭合速度投影，避免残余反弹。
            let relaxation = if pass + 1 < iterations { 1.2 } else { 1. };
            for c in points.iter_mut() {
                let (a, b) = two(bodies, c.i as usize, c.j as usize);
                let speed =
                    (b.vx - a.vx) * c.nx + (b.vy - a.vy) * c.ny + c.rb * b.omega - c.ra * a.omega;
                // 多体同时撞击时，先前邻体可能已改变闭合速度。只在实际接近时反弹，
                // 不在下一轮撤销已经传给邻体的弹性冲量；静止接触用投影累计冲量。
                let delta = if c.restitution > 0. {
                    if speed < 0. {
                        let e = if -speed >= self.threshold {
                            c.restitution
                        } else {
                            0.
                        };
                        -(1. + e) * speed * c.effective
                    } else {
                        0.
                    }
                } else {
                    (-speed * c.effective * relaxation).max(-c.normal)
                };
                c.normal += delta;
                if delta != 0. {
                    apply(a, b, c.nx, c.ny, c.ra, c.rb, delta);
                }
                if a.friction != 0. && b.friction != 0. {
                    let slip = (b.vy - a.vy) * c.nx - (b.vx - a.vx) * c.ny + c.tb * b.omega
                        - c.ta * a.omega;
                    let limit = c.normal * sqrt(a.friction * b.friction);
                    let next = (c.tangent
                        - slip
                            / (a.inverse
                                + b.inverse
                                + c.ta * c.ta * a.inertia_inverse
                                + c.tb * c.tb * b.inertia_inverse))
                        .clamp(-limit, limit);
                    apply(a, b, -c.ny, c.nx, c.ta, c.tb, next - c.tangent);
                    c.tangent = next;
                }
                // 锁定朝向，按当前中心间距独立修正位置。
                let depth = c.separation - ((b.x - a.x) * c.nx + (b.y - a.y) * c.ny);
                if depth > 1e-7 {
                    let correction = 0.9 * (depth - 1e-7) / (a.inverse + b.inverse);
                    a.x -= c.nx * correction * a.inverse;
                    a.y -= c.ny * correction * a.inverse;
                    b.x += c.nx * correction * b.inverse;
                    b.y += c.ny * correction * b.inverse;
                    if gravity.dt > 0. && (a.inverse == 0. || b.inverse == 0.) {
                        gravity.project(
                            a,
                            b,
                            c.nx,
                            c.ny,
                            correction * (a.inverse + b.inverse),
                            if a.inverse == 0. { c.rb } else { c.ra },
                        );
                    }
                }
            }
        }
        true
    }
}

// 匀强重力下，两动态体的逆质量加权分离不改变总势能；只有静态面需要处理位置修正做功。
#[derive(Clone, Copy, Default)]
pub(super) struct Gravity {
    pub x: f64,
    pub y: f64,
    pub dt: f64,
}
impl Gravity {
    pub fn project(self, a: &mut Body, b: &mut Body, nx: f64, ny: f64, depth: f64, arm: f64) {
        if a.restitution.max(b.restitution) != 1. || (a.friction != 0. && b.friction != 0.) {
            return;
        }
        let (body, sign) = if a.inverse == 0. { (b, 1.) } else { (a, -1.) };
        let acceleration = sign * (self.x * nx + self.y * ny);
        if acceleration == 0. {
            return;
        }
        let v = body.vx * nx + body.vy * ny;
        // 朝重力方向推出时只允许沿已存在的分离速度做正功，且限制为本步可行距离。
        let distance = if acceleration > 0. {
            if v * sign <= 0. {
                return;
            }
            depth.min(v.abs() * self.dt)
        } else {
            depth
        };
        let normal2 = v * v + 2. * acceleration * distance;
        // 上推所需的功若超过法向动能，仅偏心盒接触可再消耗转动能；不改变切向速度或圆的自旋。
        if normal2 < 0. && !body.circle() && arm != 0. && body.inertia_inverse > 0. {
            let w = body.omega;
            body.omega = sqrt(
                (w * w + normal2.max(-(w * arm) * (w * arm)) * body.inertia_inverse / body.inverse)
                    .max(0.),
            )
            .copysign(w);
        }
        let delta = sqrt(normal2.max(0.)).copysign(v) - v;
        body.vx += nx * delta;
        body.vy += ny * delta;
    }
}
