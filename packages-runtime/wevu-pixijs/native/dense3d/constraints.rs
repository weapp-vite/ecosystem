use super::islands::Islands;
use super::{add, bounds, cross, dot, euler, normalize, rotate, sqrt, sub, tensor, Body, Derived, V};
use crate::{pair, World};

pub(super) const HINGE: usize = 1;
pub(super) const SPRING: usize = 2;
pub(super) const ROPE: usize = 3;
const AXES: [V; 3] = [[1., 0., 0.], [0., 1., 0.], [0., 0., 1.]];

#[derive(Clone, Copy)]
pub(super) struct Joint {
    pub a: usize,
    pub b: usize,
    pub kind: usize,
    pub filter: bool,
    pub anchors: [V; 2],
    pub axes: [V; 2],
    pub length: f64,
    pub stiffness: f64,
    pub damping: f64,
}

fn world_vector(body: &Body, local: V) -> V {
    let mut result = [0.; 3];
    for (axis, amount) in body.axes.iter().zip(local) {
        add(&mut result, *axis, amount);
    }
    result
}

struct End<'a> {
    b: &'a mut Body,
    d: &'a mut Derived,
    arm: V,
}

impl End<'_> {
    fn apply(&mut self, n: V, torque: V, turn: V, push: f64, correction: f64) {
        let b = &mut self.b;
        if b.inverse == 0. {
            return;
        }
        add(&mut b.velocity, n, push * b.inverse);
        add(&mut b.position, n, correction * b.inverse);
        if dot(torque, torque) != 0. {
            add(&mut b.momentum, torque, push);
            let length = sqrt(dot(turn, turn));
            if length != 0. && correction != 0. {
                let angle = (length * correction).clamp(-0.35, 0.35);
                b.axes = rotate(&b.axes, turn, angle / length);
                self.d.extent = bounds(b);
                euler(b);
            }
            b.angular_velocity = tensor(&b.axes, self.d.inverse_inertia, b.momentum);
        }
    }
}

impl Joint {
    fn offset(&self, a: &mut End, b: &mut End) -> V {
        a.arm = world_vector(a.b, self.anchors[0]);
        b.arm = world_vector(b.b, self.anchors[1]);
        let mut gap = sub(b.b.position, a.b.position);
        add(&mut gap, sub(b.arm, a.arm), 1.);
        gap
    }

    // 标量雅可比；位置投影与速度冲量分离。弹簧只在首轮隐式求解一次。
    fn row(&self, a: &mut End, b: &mut End, axis: V, gap: f64, angular: bool, dt: f64) -> bool {
        let (n, ta, tb) = if angular {
            ([0.; 3], axis, axis)
        } else {
            (axis, cross(a.arm, axis), cross(b.arm, axis))
        };
        let speed = dot(tb, b.b.angular_velocity) - dot(ta, a.b.angular_velocity)
            + (dot(n, b.b.velocity) - dot(n, a.b.velocity));
        if gap == 0. && speed == 0. {
            return false;
        }
        let ia = tensor(&a.b.axes, a.d.inverse_inertia, ta);
        let ib = tensor(&b.b.axes, b.d.inverse_inertia, tb);
        let linear = if angular { 0. } else { a.b.inverse + b.b.inverse };
        let inverse = linear + dot(ta, ia) + dot(tb, ib);
        let (push, correction) = if self.kind == SPRING {
            let k = dt * self.stiffness;
            let force = k * gap + dt * self.damping * speed;
            (force / (1. + dt * (k + self.damping) * inverse), 0.)
        } else if self.kind == ROPE && self.length > 0. {
            (speed.max(0.) / inverse, gap.max(0.) / inverse)
        } else {
            (speed / inverse, gap / inverse)
        };
        a.apply(n, ta, ia, push, correction);
        b.apply(n, tb, ib, -push, -correction);
        push != 0. || correction != 0.
    }

    fn hinge(&self, a: &mut End, b: &mut End, dt: f64) {
        let axis = world_vector(a.b, self.axes[0]);
        let other = world_vector(b.b, self.axes[1]);
        let mut error = cross(axis, other);
        let sine = normalize(&mut error);
        let cosine = dot(axis, other);
        // 轴线无方向，反平行也满足铰链；保留绕轴转动的自由度。
        let angle = libm::atan2(sine, cosine.abs()) * if cosine < 0. { -1. } else { 1. };
        let mut tangent = cross(axis, AXES[usize::from(axis[0].abs() >= 0.8)]);
        normalize(&mut tangent);
        for n in [tangent, cross(axis, tangent)] {
            self.row(a, b, n, dot(error, n) * angle, true, dt);
        }
    }

    pub fn solve(&self, w: &mut World, sleep: &mut Islands, dt: f64, first: bool) -> bool {
        let (i, j) = (self.a, self.b);
        if (!sleep.active(w, i) && !sleep.active(w, j))
            || (self.kind == SPRING && (!first || (self.stiffness == 0. && self.damping == 0.)))
        {
            return false;
        }
        let (a, b) = pair(&mut w.bodies, i, j);
        let [da, db] = w.derived.get_disjoint_mut([i, j]).unwrap();
        let mut left = End { b: a, d: da, arm: [0.; 3] };
        let mut right = End { b, d: db, arm: [0.; 3] };
        let mut delta = self.offset(&mut left, &mut right);
        let changed = if self.length == 0. {
            // 重合锚点无径向，零长度弹簧仍需抵消三个方向的相对速度。
            for (k, axis) in AXES.into_iter().enumerate() {
                if k != 0 {
                    delta = self.offset(&mut left, &mut right);
                }
                self.row(&mut left, &mut right, axis, delta[k], false, dt);
            }
            if self.kind == HINGE {
                self.hinge(&mut left, &mut right, dt);
            }
            true
        } else {
            // 锚点间距可表示时，平方和仍可能下溢、丢失精度或上溢。
            let squared = dot(delta, delta);
            let distance = if squared.is_normal() {
                sqrt(squared)
            } else {
                libm::hypot(libm::hypot(delta[0], delta[1]), delta[2])
            };
            if self.kind == ROPE && distance < self.length {
                return false;
            }
            let axis = if distance == 0. {
                AXES[0]
            } else {
                delta.map(|x| x / distance)
            };
            self.row(&mut left, &mut right, axis, distance - self.length, false, dt)
        };
        sleep.connect(w, i, j, None);
        changed
    }
}
