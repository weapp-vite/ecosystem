use super::{sqrt, Real};
use super::{Body, Contact, V};
#[cfg(not(feature = "single"))]
use libm::{atan2, hypot, sincos};
#[cfg(feature = "single")]
use libm::{atan2f as atan2, hypotf as hypot, sincosf as sincos};

#[derive(Clone, Copy)]
pub(super) struct Derived {
    pub extent: V,
    inverse_inertia: V,
}

#[inline]
fn dot(a: V, b: V) -> Real {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

#[inline]
fn cross(a: V, b: V) -> V {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

#[inline]
fn sub(a: V, b: V) -> V {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

#[inline]
fn add(a: &mut V, b: V, scale: Real) {
    for i in 0..3 {
        a[i] += b[i] * scale;
    }
}

fn normalize(v: &mut V) -> Real {
    let length = sqrt(dot(*v, *v));
    if length != 0. {
        for x in v {
            *x /= length;
        }
    }
    length
}

#[cfg_attr(feature = "voxel", inline(never))]
#[cfg_attr(not(feature = "voxel"), inline)]
fn tensor([x, y, z]: &[V; 3], diagonal: V, v: V) -> V {
    let u = dot(*x, v) * diagonal[0];
    let mut result = x.map(|n| n * u);
    add(&mut result, *y, dot(*y, v) * diagonal[1]);
    add(&mut result, *z, dot(*z, v) * diagonal[2]);
    result
}

pub(super) fn bounds(b: &Body) -> V {
    if b.radius > 0. {
        return [b.radius; 3];
    }
    let [x, y, z] = &b.axes;
    let [u, v, w] = b.half_size;
    core::array::from_fn(|i| x[i].abs() * u + y[i].abs() * v + z[i].abs() * w)
}

pub(super) fn initialize(b: &mut Body) -> Option<Derived> {
    if !b
        .position
        .iter()
        .chain(&b.velocity)
        .chain(&b.rotation)
        .chain(&b.angular_velocity)
        .chain(&b.half_size)
        .all(|x| x.is_finite())
        || !b.radius.is_finite()
        || b.radius < 0.
        || !b.inverse.is_finite()
        || b.inverse < 0.
        || !(0.0..=1.0).contains(&b.restitution)
        || !b.friction.is_finite()
        || b.friction < 0.
    {
        return None;
    }
    if b.radius > 0. {
        b.half_size = [b.radius; 3];
    } else if b.half_size.iter().any(|&x| x <= 0.) {
        return None;
    }
    let mut inertia = [0.; 3];
    let mut inverse_inertia = [0.; 3];
    if b.inverse == 0. {
        b.velocity = [0.; 3];
        b.angular_velocity = [0.; 3];
    } else {
        let mass = 1. / b.inverse;
        let squares = b.half_size.map(|x| x * x);
        for k in 0..3 {
            let value = if b.radius > 0. {
                0.4 * mass * squares[0]
            } else {
                mass / 3. * (squares[(k + 1) % 3] + squares[(k + 2) % 3])
            };
            inertia[k] = value;
            inverse_inertia[k] = 1. / value;
            if !value.is_finite() || !inverse_inertia[k].is_finite() {
                return None;
            }
        }
    }
    let [(sx, cx), (sy, cy), (sz, cz)] = b.rotation.map(sincos);
    let x = [cz * cy, sz * cy, -sy];
    let y = [cz * sy * sx - sz * cx, sz * sy * sx + cz * cx, cy * sx];
    b.axes = [x, y, cross(x, y)];
    b.momentum = tensor(&b.axes, inertia, b.angular_velocity);
    if b.rotation_mode != super::LAZY {
        b.rotation_mode = 0.;
    }
    let extent = bounds(b);
    if !extent.iter().chain(&b.momentum).all(|x| x.is_finite()) {
        return None;
    }
    Some(Derived {
        extent,
        inverse_inertia,
    })
}

fn rotate(from: &[V; 3], mut axis: V, dt: Real) -> [V; 3] {
    let (s, c) = sincos(normalize(&mut axis) * dt);
    let turn = |v: V| {
        let mut result = v.map(|n| n * c);
        add(&mut result, cross(axis, v), s);
        add(&mut result, axis, dot(axis, v) * (1. - c));
        result
    };
    let mut x = turn(from[0]);
    normalize(&mut x);
    let mut z = cross(x, turn(from[1]));
    normalize(&mut z);
    [x, cross(z, x), z]
}

pub(super) fn integrate(b: &mut Body, d: &mut Derived, dt: Real) {
    if b.inverse == 0. {
        return;
    }
    add(&mut b.position, b.velocity, dt);
    let mut omega = b.angular_velocity;
    if dot(omega, omega) == 0. {
        return;
    }
    // 非球对称时，用半步姿态估计角速度，世界角动量保持不变。
    let [u, v, w] = d.inverse_inertia;
    if u != v || v != w {
        let mid = rotate(&b.axes, omega, dt / 2.);
        omega = tensor(&mid, d.inverse_inertia, b.momentum);
    }
    b.axes = rotate(&b.axes, omega, dt);
    b.angular_velocity = tensor(&b.axes, d.inverse_inertia, b.momentum);
    d.extent = bounds(b);
    // 此时俯仰角必定非零，不会命中轴对齐盒的特殊求解路径。
    // 接近零时沿用原换算，以保留相切、反向和奇异姿态的精确判定。
    if b.rotation_mode != 0. && b.axes[0][2].abs() > 1e-12 {
        b.rotation_mode = super::DIRTY;
    } else {
        if b.rotation_mode != 0. {
            b.rotation_mode = super::LAZY;
        }
        euler(b);
    }
}

pub(super) fn euler(b: &mut Body) {
    let [x, y, z] = &b.axes;
    let cy = hypot(x[0], x[1]);
    b.rotation = [
        if cy > 1e-12 { atan2(y[2], z[2]) } else { 0. },
        atan2(-x[2], cy),
        if cy > 1e-12 {
            atan2(x[1], x[0])
        } else {
            atan2(-y[0], y[1])
        },
    ];
}

struct Endpoint<'a> {
    body: &'a mut Body,
    derived: &'a Derived,
    arm: V,
}

impl Endpoint<'_> {
    #[cfg_attr(
        all(
            feature = "large",
            not(any(feature = "incremental", feature = "voxel", feature = "outline"))
        ),
        inline(always)
    )]
    #[cfg_attr(
        any(feature = "incremental", feature = "voxel", feature = "outline"),
        inline(never)
    )]
    fn inverse_mass(&self, direction: V) -> Real {
        let b = &self.body;
        if b.inverse == 0. {
            return 0.;
        }
        let torque = cross(self.arm, direction);
        b.inverse
            + dot(
                torque,
                tensor(&b.axes, self.derived.inverse_inertia, torque),
            )
    }

    #[cfg_attr(
        all(
            feature = "large",
            not(any(feature = "incremental", feature = "voxel", feature = "outline"))
        ),
        inline(always)
    )]
    #[cfg_attr(
        any(feature = "incremental", feature = "voxel", feature = "outline"),
        inline(never)
    )]
    fn apply(&mut self, direction: V, magnitude: Real) {
        let b = &mut self.body;
        if b.inverse != 0. {
            add(&mut b.momentum, cross(self.arm, direction), magnitude);
            add(&mut b.velocity, direction, magnitude * b.inverse);
            b.angular_velocity = tensor(&b.axes, self.derived.inverse_inertia, b.momentum);
        }
    }
}

#[cfg_attr(feature = "voxel", inline(never))]
#[cfg_attr(all(feature = "large", not(feature = "voxel")), inline(always))]
fn relative(a: &Endpoint, b: &Endpoint) -> V {
    let mut v = sub(a.body.velocity, b.body.velocity);
    add(&mut v, cross(a.body.angular_velocity, a.arm), 1.);
    add(&mut v, cross(b.body.angular_velocity, b.arm), -1.);
    v
}

#[cfg_attr(feature = "large", inline(always))]
fn solve_point(a: &mut Endpoint, b: &mut Endpoint, normal: V, point: V, bounce: Real) -> bool {
    a.arm = sub(point, a.body.position);
    b.arm = sub(point, b.body.position);
    let speed = dot(relative(a, b), normal);
    if speed >= 0. {
        return false;
    }
    let j = -(1. + restitution(speed, bounce)) * speed
        / (a.inverse_mass(normal) + b.inverse_mass(normal));
    a.apply(normal, j);
    b.apply(normal, -j);
    if a.body.friction > 0. && b.body.friction > 0. {
        let mut tangent = relative(a, b);
        let vn = dot(tangent, normal);
        add(&mut tangent, normal, -vn);
        let slip = normalize(&mut tangent);
        if slip > 1e-12 {
            let mass = a.inverse_mass(tangent) + b.inverse_mass(tangent);
            let drag = (slip / mass).min(j * sqrt(a.body.friction * b.body.friction));
            a.apply(tangent, -drag);
            b.apply(tangent, drag);
        }
    }
    true
}

// SI 仅在补检与回退使用这段响应，不必在三份扫描中展开。
#[cfg_attr(all(feature = "large", not(feature = "sequential")), inline(always))]
#[cfg_attr(feature = "sequential", inline(never))]
pub(super) fn solve(
    a: &mut Body,
    b: &mut Body,
    da: &Derived,
    db: &Derived,
    hit: &Contact,
    depth: Real,
) -> bool {
    let mut bounce = a.restitution.min(b.restitution);
    let mut left = Endpoint {
        body: a,
        derived: da,
        arm: [0.; 3],
    };
    let mut right = Endpoint {
        body: b,
        derived: db,
        arm: [0.; 3],
    };
    // 质心和流形顶点共用同一段冲量计算，避免在每个主轴的扫描中展开两份。
    // 首次响应之后再判断角速度，只有质心使用恢复系数。
    let mut changed = false;
    let mut point = hit.point;
    let mut i = 0;
    loop {
        changed |= solve_point(&mut left, &mut right, hit.normal, point, bounce);
        if i >= hit.count || hit.count == 1 {
            break;
        }
        if i == 0 {
            let wa = left.body.angular_velocity;
            let wb = right.body.angular_velocity;
            if dot(wa, wa) == 0. && dot(wb, wb) == 0. {
                break;
            }
            bounce = 0.;
        }
        point = hit.points[i];
        i += 1;
    }
    if depth > 0. {
        let sum = a.inverse + b.inverse;
        let pa = a.position;
        let pb = b.position;
        add(&mut a.position, hit.normal, depth * (a.inverse / sum));
        add(&mut b.position, hit.normal, -depth * (b.inverse / sum));
        // 小于一个浮点间距的穿透可能在加回世界坐标时完全舍去。
        // 仍执行原修正；只有双方实际位姿均未变且无冲量时才不再重扫。
        // 关节世界以约束和接触共同驱动迭代，保留它原有的终止条件。
        changed |= cfg!(feature = "joints") || pa != a.position || pb != b.position;
    }
    changed
}

#[cfg(feature = "joints")]
#[path = "joints.rs"]
mod joints;

#[inline(always)]
fn restitution(_speed: Real, bounce: Real) -> Real {
    #[cfg(feature = "joints")]
    if -_speed <= joints::threshold() {
        return 0.;
    }
    bounce
}

#[cfg(feature = "sequential")]
#[path = "sequential.rs"]
pub(crate) mod sequential;
