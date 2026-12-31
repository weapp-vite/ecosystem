use crate::{Body, Joint};

const HINGE: u32 = 0;
const ROPE: u32 = 1;
const SPRING: u32 = 2;

pub(super) fn solve(a: &mut Body, b: &mut Body, j: &Joint, dt: f64, pass: usize) {
    let inverse = a.inverse + b.inverse;
    if inverse == 0.0 || (j.kind == SPRING && pass != 0) {
        return;
    }

    let ax = a.c * j.ax - a.s * j.ay;
    let ay = a.s * j.ax + a.c * j.ay;
    let bx = b.c * j.bx - b.s * j.by;
    let by = b.s * j.bx + b.c * j.by;
    let dx = b.x - a.x + bx - ax;
    let dy = b.y - a.y + by - ay;
    let vx = b.vx - a.vx - b.omega * by + a.omega * ay;
    let vy = b.vy - a.vy + b.omega * bx - a.omega * ax;
    let ia = a.inertia_inverse;
    let ib = b.inertia_inverse;

    let (px, py, correction) = if j.kind == HINGE || (j.kind == ROPE && j.length == 0.0) {
        // 同时消除两轴的锚点相对速度，保留绕锚点的自由转动。
        let xx = inverse + ia * ay * ay + ib * by * by;
        let xy = -ia * ax * ay - ib * bx * by;
        let yy = inverse + ia * ax * ax + ib * bx * bx;
        let det = xx * yy - xy * xy;
        (
            (yy * vx - xy * vy) / det,
            (xx * vy - xy * vx) / det,
            1.0 / inverse,
        )
    } else {
        let distance = libm::hypot(dx, dy);
        let stretch = distance - j.length;
        if j.kind == ROPE && stretch < 0.0 {
            return;
        }
        // 弹簧两端重合时，沿锚点分离方向施加阻尼。
        let (nx, ny) = if distance != 0.0 {
            (dx / distance, dy / distance)
        } else {
            let scale = libm::hypot(vx, vy);
            if scale != 0.0 {
                (vx / scale, vy / scale)
            } else {
                (1.0, 0.0)
            }
        };
        let ra = ax * ny - ay * nx;
        let rb = bx * ny - by * nx;
        let effective_inverse = inverse + ia * ra * ra + ib * rb * rb;
        let speed = vx * nx + vy * ny;
        let (impulse, correction) = if j.kind == SPRING {
            // 隐式积分弹力和阻尼，避免高刚度弹簧注入能量。
            let drag = dt * (j.damping + dt * j.stiffness);
            (
                (dt * j.stiffness * stretch + drag * speed) / (1.0 + drag * effective_inverse),
                0.0,
            )
        } else {
            (
                speed.max(0.0) / effective_inverse,
                stretch / distance / inverse,
            )
        };
        (impulse * nx, impulse * ny, correction)
    };

    a.vx += px * a.inverse;
    a.vy += py * a.inverse;
    a.omega += (ax * py - ay * px) * ia;
    b.vx -= px * b.inverse;
    b.vy -= py * b.inverse;
    b.omega -= (bx * py - by * px) * ib;
    if correction != 0.0 {
        a.x += dx * correction * a.inverse;
        a.y += dy * correction * a.inverse;
        b.x -= dx * correction * b.inverse;
        b.y -= dy * correction * b.inverse;
    }
}
