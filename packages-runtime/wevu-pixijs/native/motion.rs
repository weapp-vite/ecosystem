use crate::{
    accepts, collide, geometry::box_contact, resolve, sqrt, two, wake, Body, Contacts, Hit, MAX,
};

#[derive(Clone, Copy)]
struct Impact {
    i: usize,
    j: usize,
    hit: Hit,
}

pub(super) struct Motion {
    bullets: [usize; MAX],
    impacts: [Impact; MAX],
}

// 用叉积求判别式，避免远距离投射时两个大数相减丢失精度。
fn circle_time(x: f64, y: f64, vx: f64, vy: f64, r: f64) -> Option<f64> {
    let approach = -(x * vx + y * vy);
    if approach <= 0.0 {
        return None;
    }
    let gap = x * x + y * y - r * r;
    let cross = x * vy - y * vx;
    let disc = r * r * (vx * vx + vy * vy) - cross * cross;
    if gap < 0.0 || disc <= 0.0 {
        return None;
    }
    Some(gap / (approach + sqrt(disc)))
}

fn entry_time(p: f64, v: f64, extent: f64) -> f64 {
    if v == 0.0 {
        f64::NEG_INFINITY
    } else {
        (-v.signum() * extent - p) / v
    }
}

fn circle_box(circle: &Body, rect: &Body, dt: f64, sign: f64) -> Option<(f64, Hit)> {
    let (c, s) = (rect.c, rect.s);
    let (dx, dy) = (circle.x - rect.x, circle.y - rect.y);
    let (dvx, dvy) = (circle.vx - rect.vx, circle.vy - rect.vy);
    let (x, y) = (dx * c + dy * s, dy * c - dx * s);
    let (vx, vy) = (dvx * c + dvy * s, dvy * c - dvx * s);
    let (w, h, r) = (rect.width / 2.0, rect.height / 2.0, circle.width / 2.0);
    let tx = entry_time(x, vx, w + r);
    let ty = entry_time(y, vy, h + r);
    let mut t = tx.max(ty);
    if t > dt {
        return None;
    }
    let entry = t.max(0.0);
    let (px, py) = (x + vx * entry, y + vy * entry);
    if (px.abs() >= w + r && px * vx >= 0.0) || (py.abs() >= h + r && py * vy >= 0.0) {
        return None;
    }
    // 扩张矩形的角区并非实体，需再求圆弧的真实入口。
    let (nx, ny) = if px.abs() > w && py.abs() > h {
        let (cx, cy) = (x - px.signum() * w, y - py.signum() * h);
        t = circle_time(cx, cy, vx, vy, r)?;
        if t > dt {
            return None;
        }
        (-(cx + vx * t) / r, -(cy + vy * t) / r)
    } else if t < 0.0 {
        return None;
    } else if tx > ty {
        (vx.signum(), 0.0)
    } else {
        (0.0, vy.signum())
    };
    let (wx, wy) = (nx * c - ny * s, nx * s + ny * c);
    Some((
        t.max(0.0),
        Hit {
            nx: sign * wx,
            ny: sign * wy,
            depth: 0.0,
            x: circle.x + circle.vx * t + wx * r,
            y: circle.y + circle.vy * t + wy * r,
        },
    ))
}

fn boxes(a: &Body, b: &Body, dt: f64) -> Option<(f64, Hit)> {
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let (vx, vy) = (b.vx - a.vx, b.vy - a.vy);
    let cos = (a.c * b.c + a.s * b.s).abs();
    let sin = (a.c * b.s - a.s * b.c).abs();
    let (mut enter, mut exit) = (f64::NEG_INFINITY, f64::INFINITY);
    let mut hit = Hit::default();
    // 四条轴的重叠时段取交集，最后进入的轴决定法向。
    for (face, other) in [(a, b), (b, a)] {
        for vertical in [false, true] {
            let (x, y) = if vertical {
                (-face.s, face.c)
            } else {
                (face.c, face.s)
            };
            let distance = dx * x + dy * y;
            let speed = vx * x + vy * y;
            let radius = crate::geometry::box_span(face, other, vertical, cos, sin) / 2.0;
            if speed == 0.0 {
                if distance.abs() >= radius {
                    return None;
                }
                continue;
            }
            let side = -speed.signum();
            let start = (side * radius - distance) / speed;
            if start > enter {
                enter = start;
                hit.nx = side * x;
                hit.ny = side * y;
            }
            exit = exit.min((-side * radius - distance) / speed);
            if enter > dt || exit <= enter.max(0.0) {
                return None;
            }
        }
    }
    if enter < 0.0 {
        return None;
    }
    box_contact(a, b, &mut hit, enter);
    Some((enter.max(0.0), hit))
}

fn sweep(a: &Body, b: &Body, dt: f64) -> Option<(f64, Hit)> {
    match (a.circle(), b.circle()) {
        (false, false) => return boxes(a, b, dt),
        (false, true) => return circle_box(b, a, dt, -1.0),
        (true, false) => return circle_box(a, b, dt, 1.0),
        (true, true) => {}
    }
    let (x, y) = (b.x - a.x, b.y - a.y);
    let (vx, vy) = (b.vx - a.vx, b.vy - a.vy);
    let radius = (a.width + b.width) / 2.0;
    let t = circle_time(x, y, vx, vy, radius)?;
    if t > dt {
        return None;
    }
    let (nx, ny) = ((x + vx * t) / radius, (y + vy * t) / radius);
    Some((
        t,
        Hit {
            nx,
            ny,
            depth: 0.0,
            x: a.x + a.vx * t + nx * a.width / 2.0,
            y: a.y + a.vy * t + ny * a.width / 2.0,
        },
    ))
}

fn candidate(bodies: &[Body], i: usize, j: usize, dt: f64) -> bool {
    let (a, b) = (&bodies[i], &bodies[j]);
    (!b.bullet() || j > i)
        && accepts(a, b)
        && (a.x - b.x).abs() <= (a.hx + b.hx + (a.vx - b.vx).abs() * dt) * 1.000000001
        && (a.y - b.y).abs() <= (a.hy + b.hy + (a.vy - b.vy).abs() * dt) * 1.000000001
}

pub(super) fn translate(bodies: &mut [Body], dt: f64) {
    for body in bodies {
        if body.active() {
            body.x += body.vx * dt;
            body.y += body.vy * dt;
        }
    }
}

fn apply(bodies: &mut [Body], impact: Impact, threshold: f64, contacts: &mut Contacts) {
    let Impact { i, j, hit } = impact;
    wake(bodies, i);
    wake(bodies, j);
    contacts.touch(i, j);
    let (a, b) = two(bodies, i, j);
    resolve(a, b, hit, threshold);
}

pub(super) fn advance(
    bodies: &mut [Body],
    dt: f64,
    threshold: f64,
    contacts: &mut Contacts,
    work: &mut Motion,
) -> bool {
    if bodies.len() > MAX {
        return false;
    }
    let mut n = 0;
    let mut has_sensor = false;
    for (i, body) in bodies.iter().enumerate() {
        has_sensor |= body.sensor();
        if body.bullet() {
            work.bullets[n] = i;
            n += 1;
        }
    }
    let bullets = &work.bullets[..n];
    // 初始穿透可能改变位置和速度，必须先于所有命中时间计算。
    for &i in bullets {
        if bodies[i].sensor() {
            continue;
        }
        for j in 0..bodies.len() {
            if bodies[j].sensor() || !candidate(bodies, i, j, 0.0) {
                continue;
            }
            if let Some(hit) = collide(&bodies[i], &bodies[j]) {
                if hit.depth > 0.0 {
                    apply(bodies, Impact { i, j, hit }, threshold, contacts);
                }
            }
        }
    }
    let mut remaining = dt;
    for _ in 0..32 * n {
        if remaining <= 0.0 {
            return true;
        }
        let mut earliest = remaining;
        let mut count = 0;
        for &i in bullets {
            if bodies[i].sensor() {
                continue;
            }
            for (j, b) in bodies.iter().enumerate() {
                if b.sensor() || !candidate(bodies, i, j, earliest) {
                    continue;
                }
                if let Some((time, hit)) = sweep(&bodies[i], b, earliest) {
                    if time < earliest {
                        earliest = time;
                        count = 0;
                    }
                    if count == work.impacts.len() {
                        return false;
                    }
                    work.impacts[count] = Impact { i, j, hit };
                    count += 1;
                }
            }
        }
        // 只检测本段实际经过的传感器，反弹后重新扫掠，避免触发墙后的传感器。
        if has_sensor && contacts.enabled() {
            for &i in bullets {
                let a = &bodies[i];
                for (j, b) in bodies.iter().enumerate() {
                    if (a.sensor() || b.sensor())
                        && candidate(bodies, i, j, earliest)
                        && (collide(a, b).is_some() || sweep(a, b, earliest).is_some())
                    {
                        contacts.touch(i, j);
                    }
                }
            }
        }
        translate(bodies, earliest);
        if count == 0 {
            return true;
        }
        remaining -= earliest;
        for &impact in &work.impacts[..count] {
            apply(bodies, impact, threshold, contacts);
        }
    }
    remaining <= 0.0
}
