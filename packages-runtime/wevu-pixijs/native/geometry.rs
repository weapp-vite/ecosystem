use crate::{sqrt, Body, Hit};

fn unit(x: f64, y: f64, length: f64) -> (f64, f64) {
    if length == 0. {
        (1., 0.)
    } else {
        (x / length, y / length)
    }
}

fn circles(a: &Body, b: &Body) -> Option<Hit> {
    let x = b.x - a.x;
    let y = b.y - a.y;
    let radius = (a.width + b.width) / 2.;
    let squared = x * x + y * y;
    if squared > radius * radius {
        return None;
    }
    let distance = sqrt(squared);
    let (nx, ny) = unit(x, y, distance);
    let depth = radius - distance;
    let offset = (a.width - depth) / 2.;
    Some(Hit {
        nx,
        ny,
        depth,
        x: a.x + offset * nx,
        y: a.y + offset * ny,
    })
}

fn box_circle(rect: &Body, circle: &Body, sign: f64) -> Option<Hit> {
    let dx = circle.x - rect.x;
    let dy = circle.y - rect.y;
    let x = dx * rect.c + dy * rect.s;
    let y = dy * rect.c - dx * rect.s;
    let w = rect.width / 2.;
    let h = rect.height / 2.;
    let radius = circle.width / 2.;
    let mut u = x - x.clamp(-w, w);
    let mut v = y - y.clamp(-h, h);
    let squared = u * u + v * v;
    let limit = radius + f64::EPSILON * (x.abs() + y.abs() + radius) * 2.;
    if squared > limit * limit {
        return None;
    }
    let depth = if squared > 0. {
        let distance = sqrt(squared);
        u /= distance;
        v /= distance;
        (radius - distance).max(0.)
    } else if w - x.abs() < h - y.abs() {
        u = if x < 0. { -1. } else { 1. };
        radius + w - x.abs()
    } else {
        v = if y < 0. { -1. } else { 1. };
        radius + h - y.abs()
    };
    let nx = sign * (u * rect.c - v * rect.s);
    let ny = sign * (v * rect.c + u * rect.s);
    let offset = sign * (depth / 2. - radius);
    Some(Hit {
        nx,
        ny,
        depth,
        x: circle.x + offset * nx,
        y: circle.y + offset * ny,
    })
}

// 扫掠时由命中法线反推参考面；离散检测直接复用首次最小穿透轴。
pub(super) fn box_contact(a: &Body, b: &Body, hit: &mut Hit, time: f64) {
    let ax = (hit.nx * a.c + hit.ny * a.s).abs();
    let ay = (hit.ny * a.c - hit.nx * a.s).abs();
    let bx = (hit.nx * b.c + hit.ny * b.s).abs();
    let by = (hit.ny * b.c - hit.nx * b.s).abs();
    let best = if ax.max(ay) >= bx.max(by) {
        if ax > ay {
            0
        } else {
            1
        }
    } else if bx > by {
        2
    } else {
        3
    };
    face_contact(a, b, hit, time, best);
}

fn face_contact(a: &Body, b: &Body, hit: &mut Hit, time: f64, best: usize) {
    let (face, other, nx, ny) = if best < 2 {
        (a, b, hit.nx, hit.ny)
    } else {
        (b, a, -hit.nx, -hit.ny)
    };
    let (along, across) = if best % 2 != 0 {
        (face.width, face.height)
    } else {
        (face.height, face.width)
    };
    let limit = along / 2.;
    let offset = (across - hit.depth) / 2.;
    let x = face.x + face.vx * time;
    let y = face.y + face.vy * time;
    let center = (other.y + other.vy * time - y) * nx - (other.x + other.vx * time - x) * ny;
    let u = nx * other.c + ny * other.s;
    let v = ny * other.c - nx * other.s;
    // 平行面取重叠区间中点，避免产生额外力矩。
    let tangent = if u.abs().min(v.abs()) < 1e-12 {
        let half = if u.abs() > v.abs() {
            other.height
        } else {
            other.width
        } / 2.;
        ((-limit).max(center - half) + limit.min(center + half)) / 2.
    } else {
        (center + (u.signum() * v * other.width - v.signum() * u * other.height) / 2.)
            .clamp(-limit, limit)
    };
    hit.x = x + nx * offset - ny * tangent;
    hit.y = y + ny * offset + nx * tangent;
}

/// 离散和扫掠检测共用投影跨度；相对角的正余弦由调用方取绝对值。
pub(super) fn box_span(face: &Body, other: &Body, vertical: bool, cos: f64, sin: f64) -> f64 {
    if face.s == 0. {
        if vertical {
            face.height + 2. * other.hy
        } else {
            face.width + 2. * other.hx
        }
    } else if vertical {
        face.height + other.width * sin + other.height * cos
    } else {
        face.width + other.width * cos + other.height * sin
    }
}

fn boxes(a: &Body, b: &Body) -> Option<Hit> {
    let dx = b.x - a.x;
    let dy = b.y - a.y;
    let c = (a.c * b.c + a.s * b.s).abs();
    let s = (a.c * b.s - a.s * b.c).abs();
    let axes = if s == 0. && c == 1. { 2 } else { 4 };
    let mut best = 0;
    let mut hit = Hit {
        depth: f64::INFINITY,
        ..Hit::default()
    };
    for i in 0..axes {
        let (face, other) = if i < 2 { (a, b) } else { (b, a) };
        let vertical = i % 2 != 0;
        let (nx, ny) = if vertical {
            (-face.s, face.c)
        } else {
            (face.c, face.s)
        };
        let distance = dx * nx + dy * ny;
        let span = box_span(face, other, vertical, c, s);
        let depth = span / 2. - distance.abs();
        if depth < -f64::EPSILON * span * 2. {
            return None;
        }
        if depth < hit.depth {
            best = i;
            hit.depth = depth.max(0.);
            hit.nx = if distance < 0. { -nx } else { nx };
            hit.ny = if distance < 0. { -ny } else { ny };
        }
    }
    face_contact(a, b, &mut hit, 0., best);
    Some(hit)
}

/// 相切也算接触，法线从 a 指向 b。
pub(super) fn collide(a: &Body, b: &Body) -> Option<Hit> {
    match (a.circle(), b.circle()) {
        (true, true) => circles(a, b),
        (true, false) => box_circle(b, a, -1.),
        (false, true) => box_circle(a, b, 1.),
        (false, false) => boxes(a, b),
    }
}

pub(super) fn impulse(
    a: &mut Body,
    b: &mut Body,
    nx: f64,
    ny: f64,
    ra: f64,
    rb: f64,
    magnitude: f64,
) {
    a.vx -= nx * magnitude * a.inverse;
    a.vy -= ny * magnitude * a.inverse;
    a.omega -= ra * magnitude * a.inertia_inverse;
    b.vx += nx * magnitude * b.inverse;
    b.vy += ny * magnitude * b.inverse;
    b.omega += rb * magnitude * b.inertia_inverse;
}

/// 调用方排除传感器和双静态体；速度约束使用位置修正前的力臂。
pub(super) fn resolve(a: &mut Body, b: &mut Body, hit: Hit, threshold: f64) -> bool {
    let inverse = a.inverse + b.inverse;
    let Hit {
        nx,
        ny,
        depth,
        x,
        y,
    } = hit;
    let ax = x - a.x;
    let ay = y - a.y;
    let bx = x - b.x;
    let by = y - b.y;
    let ra = ax * ny - ay * nx;
    let rb = bx * ny - by * nx;
    let speed = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny + rb * b.omega - ra * a.omega;
    if speed < 0. {
        let bounce = if -speed < threshold {
            0.
        } else {
            a.restitution.max(b.restitution)
        };
        let normal = -(1. + bounce) * speed
            / (inverse + ra * ra * a.inertia_inverse + rb * rb * b.inertia_inverse);
        impulse(a, b, nx, ny, ra, rb, normal);
        if a.friction != 0. && b.friction != 0. {
            let ta = ax * nx + ay * ny;
            let tb = bx * nx + by * ny;
            let slip = (b.vy - a.vy) * nx - (b.vx - a.vx) * ny + tb * b.omega - ta * a.omega;
            let tangent =
                -slip / (inverse + ta * ta * a.inertia_inverse + tb * tb * b.inertia_inverse);
            let limit = normal * sqrt(a.friction * b.friction);
            impulse(a, b, -ny, nx, ta, tb, tangent.clamp(-limit, limit));
        }
    }
    if depth > 0. {
        let correction = depth / inverse;
        a.x -= nx * correction * a.inverse;
        a.y -= ny * correction * a.inverse;
        b.x += nx * correction * b.inverse;
        b.y += ny * correction * b.inverse;
    }
    speed < 0. || depth > 0.
}

fn ray_box(b: &Body, x: f64, y: f64, dx: f64, dy: f64) -> Option<(f64, f64, f64)> {
    let mut entry = f64::NEG_INFINITY;
    let mut exit: f64 = 1.;
    let mut nearest = f64::INFINITY;
    let mut normal = (0., 0.);
    for (nx, ny, size) in [(b.c, b.s, b.width), (-b.s, b.c, b.height)] {
        let half = size / 2.;
        let origin = x * nx + y * ny;
        let delta = dx * nx + dy * ny;
        let gap = half - origin.abs();
        if entry <= 0. && gap < nearest {
            nearest = gap;
            normal = if origin < 0. { (-nx, -ny) } else { (nx, ny) };
        }
        if delta == 0. {
            if gap < 0. {
                return None;
            }
            continue;
        }
        let edge = if delta > 0. { -half } else { half };
        let near = (edge - origin) / delta;
        if near > entry {
            entry = near;
            if entry > 0. {
                normal = if delta > 0. { (-nx, -ny) } else { (nx, ny) };
            }
        }
        exit = exit.min((-edge - origin) / delta);
        if exit < entry.max(0.) {
            return None;
        }
    }
    Some((entry.max(0.), normal.0, normal.1))
}

/// 位移参数覆盖整条线段；内部起点返回零和最近边界的外法线。
pub(super) fn ray(b: &Body, x: f64, y: f64, dx: f64, dy: f64) -> Option<(f64, f64, f64)> {
    let ox = x - b.x;
    let oy = y - b.y;
    if !b.circle() {
        return ray_box(b, ox, oy, dx, dy);
    }
    let radius = b.width / 2.;
    let c = ox * ox + oy * oy - radius * radius;
    let mut fraction = 0.;
    if c > 0. {
        let dot = ox * dx + oy * dy;
        if dot >= 0. {
            return None;
        }
        let cross = ox * dy - oy * dx;
        let discriminant = radius * radius * (dx * dx + dy * dy) - cross * cross;
        if discriminant < 0. {
            return None;
        }
        fraction = c / (sqrt(discriminant) - dot);
        if fraction > 1. {
            return None;
        }
    }
    let nx = ox + dx * fraction;
    let ny = oy + dy * fraction;
    let (nx, ny) = unit(nx, ny, sqrt(nx * nx + ny * ny));
    Some((fraction, nx, ny))
}
