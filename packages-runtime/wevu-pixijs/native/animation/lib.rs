//! 单实例、无导入的动画批处理。描述表与时间用 f64，矩阵与 WebGL 共用列主序 f32。
use libm::{acos, sin, sincos};

type Mat = [f32; 16];
type Pose = [f64; 10];
const MAX_NODES: usize = 256;
const MAX_ACTORS: usize = 4096;
const MAX_WORLDS: usize = 24576;
const MAX_BONES: usize = 16384;
const DATA: usize = 65536;

#[repr(C)]
struct Memory {
    data: [f64; DATA],
    commands: [[f64; 16]; MAX_ACTORS],
    worlds: [Mat; MAX_WORLDS],
    output: [Mat; MAX_BONES],
    poses: [[Pose; MAX_NODES]; 2],
}

// 无宿主回调，入口不会重入；全零是所有数值字段的有效初值。
static mut ARENA: Memory = unsafe { core::mem::zeroed() };

#[no_mangle]
pub extern "C" fn abi() -> u32 {
    1
}
#[no_mangle]
pub extern "C" fn data() -> usize {
    unsafe { core::ptr::addr_of_mut!(ARENA.data) as usize }
}
#[no_mangle]
pub extern "C" fn commands() -> usize {
    unsafe { core::ptr::addr_of_mut!(ARENA.commands) as usize }
}
#[no_mangle]
pub extern "C" fn worlds() -> usize {
    unsafe { core::ptr::addr_of_mut!(ARENA.worlds) as usize }
}
#[no_mangle]
pub extern "C" fn output() -> usize {
    unsafe { core::ptr::addr_of_mut!(ARENA.output) as usize }
}

fn mul(a: &Mat, b: &Mat) -> Mat {
    let mut out = [0.; 16];
    for col in (0..16).step_by(4) {
        for row in 0..4 {
            out[col + row] = (a[row] as f64 * b[col] as f64
                + a[row + 4] as f64 * b[col + 1] as f64
                + a[row + 8] as f64 * b[col + 2] as f64
                + a[row + 12] as f64 * b[col + 3] as f64) as f32;
        }
    }
    out
}

fn model(c: &[f64; 16]) -> Mat {
    let (sx, cx) = sincos(c[9]);
    let (sy, cy) = sincos(c[10]);
    let (sz, cz) = sincos(c[11]);
    [
        cz * cy * c[12],
        sz * cy * c[12],
        -sy * c[12],
        0.,
        (cz * sy * sx - sz * cx) * c[13],
        (sz * sy * sx + cz * cx) * c[13],
        cy * sx * c[13],
        0.,
        (cz * sy * cx + sz * sx) * c[14],
        (sz * sy * cx - cz * sx) * c[14],
        cy * cx * c[14],
        0.,
        c[6],
        c[7],
        c[8],
        1.,
    ]
    .map(|v| v as f32)
}

fn trs(p: &Pose) -> Mat {
    let [tx, ty, tz, qx, qy, qz, qw, a, b, c] = *p;
    let n = (qx * qx + qy * qy + qz * qz + qw * qw).sqrt();
    let [x, y, z, w] = [qx / n, qy / n, qz / n, qw / n];
    [
        (1. - 2. * (y * y + z * z)) * a,
        2. * (x * y + z * w) * a,
        2. * (x * z - y * w) * a,
        0.,
        2. * (x * y - z * w) * b,
        (1. - 2. * (x * x + z * z)) * b,
        2. * (y * z + x * w) * b,
        0.,
        2. * (x * z + y * w) * c,
        2. * (y * z - x * w) * c,
        (1. - 2. * (x * x + y * y)) * c,
        0.,
        tx,
        ty,
        tz,
        1.,
    ]
    .map(|v| v as f32)
}

fn sample(data: &[f64], poses: &mut [Pose], clip: f64, time: f64) {
    for (i, p) in poses.iter_mut().enumerate() {
        p.copy_from_slice(&data[i * 18 + 2..i * 18 + 12]);
    }
    if clip < 0. {
        return;
    }
    let base = data[poses.len() * 18 + clip as usize] as usize;
    let channels = data[base] as usize;
    for ch in data[base + 1..][..channels * 6].as_chunks::<6>().0 {
        let offset = ch[1] as usize;
        let width = if offset == 3 { 4 } else { 3 };
        let dst = &mut poses[ch[0] as usize][offset..offset + width];
        let mode = ch[2] as usize;
        let n = ch[3] as usize;
        let times = &data[ch[4] as usize..][..n];
        let values = &data[ch[5] as usize..];
        let i = times.partition_point(|&key| key <= time).saturating_sub(1);
        let stride = if mode == 2 { 3 * width } else { width };
        let a = i * stride + if mode == 2 { width } else { 0 };
        let b = a + stride;
        if mode == 0 || time <= times[i] || i + 1 == n {
            dst.copy_from_slice(&values[a..a + width]);
            continue;
        }
        let dt = times[i + 1] - times[i];
        let t = (time - times[i]) / dt;
        let (mut l, mut r) = (1. - t, t);
        if mode == 2 {
            for k in 0..width {
                dst[k] = l * l * ((1. + 2. * t) * values[a + k] + dt * t * values[a + width + k])
                    + t * t * ((3. - 2. * t) * values[b + k] - dt * l * values[b - width + k]);
            }
            continue;
        }
        if width == 4 {
            let dot: f64 = (0..4).map(|k| values[a + k] * values[b + k]).sum();
            if dot.abs() < 0.9995 {
                let angle = acos(dot.abs());
                let divisor = sin(angle);
                l = sin(l * angle) / divisor;
                r = sin(r * angle) / divisor;
            }
            if dot < 0. {
                r = -r;
            }
        }
        for k in 0..width {
            dst[k] = l * values[a + k] + r * values[b + k];
        }
    }
}

#[no_mangle]
pub extern "C" fn solve(count: usize, nodes: usize, clips: usize, joints: usize) -> i32 {
    if count == 0
        || count > MAX_ACTORS
        || nodes == 0
        || nodes > MAX_NODES
        || count * nodes > MAX_WORLDS
        || joints > MAX_BONES / count
        || clips > DATA
    {
        return -1;
    }
    let m = unsafe { &mut *core::ptr::addr_of_mut!(ARENA) };
    let data = &m.data;
    let [current, old] = &mut m.poses;
    let base = nodes * 18 + clips;
    let mut evaluated = 0;
    for (id, c) in m.commands[..count].iter_mut().enumerate() {
        let world = &mut m.worlds[id * nodes..(id + 1) * nodes];
        // [片段, 时间, 前片段, 前时间, 混合比, 可见槽, 平移3, 欧拉角3, 缩放3, 求值标记]
        if c[15] != 0. {
            sample(data, &mut current[..nodes], c[0], c[1]);
            let mix = c[4];
            if mix < 1. {
                sample(data, &mut old[..nodes], c[2], c[3]);
            }
            for i in 0..nodes {
                let spec = &data[i * 18..];
                let local = if spec[1] != 0. {
                    core::array::from_fn(|k| spec[2 + k] as f32)
                } else {
                    let p = &mut current[i];
                    if mix < 1. {
                        let prev = &old[i];
                        let dot: f64 = (3..7).map(|k| prev[k] * p[k]).sum();
                        for k in 0..10 {
                            let sign = if (3..7).contains(&k) && dot < 0. {
                                -1.
                            } else {
                                1.
                            };
                            p[k] = (1. - mix) * prev[k] + mix * sign * p[k];
                        }
                    }
                    if p[3..7].iter().all(|&x| x == 0.) {
                        return -3;
                    }
                    trs(p)
                };
                world[i] = if spec[0] < 0. {
                    local
                } else {
                    mul(&world[spec[0] as usize], &local)
                };
            }
            c[15] = 0.;
            evaluated += 1;
        }
        if c[5] < 0. {
            continue;
        }
        let slot = c[5] as usize;
        if slot >= count {
            return -2;
        }
        let placement = model(c);
        for j in 0..joints {
            let spec = &data[base + j * 19..];
            let index = spec[1] as usize + slot * spec[2] as usize;
            let bind: Mat = core::array::from_fn(|k| spec[3 + k] as f32);
            let bone = mul(&world[spec[0] as usize], &bind);
            m.output[index] = mul(&placement, &bone);
        }
    }
    evaluated
}
