use super::{sqrt, Real};
use super::{Body, Contact, V};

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
fn scale(a: V, s: Real) -> V {
    [a[0] * s, a[1] * s, a[2] * s]
}

#[inline]
fn add(a: V, b: V, s: Real) -> V {
    [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s]
}

fn clamp(x: Real, half: Real) -> Real {
    x.min(half).max(-half)
}

#[cfg_attr(not(feature = "voxel"), inline(always))]
#[cfg_attr(feature = "voxel", inline(never))]
fn projection(body: &Body, n: V) -> Real {
    dot(n, body.axes[0]).abs() * body.half_size[0]
        + dot(n, body.axes[1]).abs() * body.half_size[1]
        + dot(n, body.axes[2]).abs() * body.half_size[2]
}

// 非零距离的平方可能下溢为零。只在该尺度按 2 的幂放大，避免把
// 非重合的球心当成重合，或在极薄盒外计算 0 × infinity。
#[cold]
fn tiny_normal(delta: V) -> (V, Real) {
    #[cfg(not(feature = "single"))]
    const FACTOR: Real = Real::from_bits((1023u64 + 600) << 52);
    #[cfg(feature = "single")]
    const FACTOR: Real = Real::from_bits((127u32 + 90) << 23);
    let v = scale(delta, FACTOR);
    let length = sqrt(dot(v, v));
    if length == 0. {
        ([1., 0., 0.], 0.)
    } else {
        (scale(v, 1. / length), length / FACTOR)
    }
}

#[inline(always)]
fn sphere_surface(delta: V, squared: Real, limit: Real, radius: Real, normal: &mut V) -> Real {
    if squared < Real::MIN_POSITIVE {
        let (direction, distance) = tiny_normal(delta);
        *normal = direction;
        return limit - distance;
    }
    let distance = sqrt(squared);
    let depth = limit - distance;
    if depth >= -1e-12 * radius {
        *normal = scale(delta, 1.0 / distance);
    }
    depth
}

#[cfg_attr(
    any(
        feature = "tuned",
        feature = "incremental",
        feature = "voxel",
        feature = "tiered"
    ),
    inline(never)
)]
#[cfg_attr(
    not(any(
        feature = "tuned",
        feature = "incremental",
        feature = "voxel",
        feature = "tiered"
    )),
    inline(always)
)]
fn sphere_contact(sphere: &Body, other: &Body, hit: &mut Contact, sign: Real) -> Real {
    let delta = sub(sphere.position, other.position);
    let mut normal = [0.0; 3];
    let depth;
    if other.radius != 0.0 {
        depth = sphere_surface(
            delta,
            dot(delta, delta),
            sphere.radius + other.radius,
            sphere.radius,
            &mut normal,
        );
    } else {
        let mut gaps = [0.; 3];
        for (i, gap) in gaps.iter_mut().enumerate() {
            let axis = other.axes[i];
            let x = dot(delta, axis);
            let excess = x.abs() - other.half_size[i];
            *gap = excess;
            let outside = if excess > 0. { excess } else { 0. };
            normal = add(normal, axis, outside.copysign(x));
        }
        // 盒内三个轴的超出量都为零。盒外通常可直接复用距离平方判定，
        // 但极小的非零超出量平方可能下溢，此时仍按原始间隙区分内外。
        let squared = dot(normal, normal);
        if squared > 0. || gaps.iter().any(|&gap| gap > 0.) {
            depth = sphere_surface(normal, squared, sphere.radius, sphere.radius, &mut normal);
        } else {
            // 球心在盒内，取最近面的外法线。
            let mut face = 0;
            if gaps[1] > gaps[0] {
                face = 1;
            }
            if gaps[2] > gaps[face] {
                face = 2;
            }
            let gap = gaps[face];
            let axis = other.axes[face];
            normal = scale(axis, if dot(delta, axis) < 0.0 { -1.0 } else { 1.0 });
            depth = sphere.radius - gap;
        }
    }
    if depth < -1e-12 * sphere.radius {
        return -1.0;
    }
    hit.point = add(sphere.position, normal, depth * 0.5 - sphere.radius);
    hit.normal = scale(normal, sign);
    depth.max(0.0)
}

fn edge_center(body: &Body, edge: usize, normal: V, sign: Real) -> V {
    let mut center = body.position;
    for i in 0..3 {
        if i != edge {
            let axis = body.axes[i];
            let side = if dot(axis, normal) < 0.0 { -sign } else { sign };
            center = add(center, axis, side * body.half_size[i]);
        }
    }
    center
}

fn edge_point(a: &Body, b: &Body, i: usize, j: usize, normal: V) -> V {
    let p = edge_center(a, i, normal, -1.0);
    let q = edge_center(b, j, normal, 1.0);
    let delta = sub(q, p);
    let u = a.axes[i];
    let v = b.axes[j];
    // 在公垂线的正交平面求交，避免近似平行时计算 1 - cos²。
    let tmp = cross(v, normal);
    let s = clamp(dot(delta, tmp) / dot(u, tmp), a.half_size[i]);
    let cosine = dot(u, v);
    let t = clamp(s * cosine - dot(delta, v), b.half_size[j]);
    let s = clamp(dot(delta, u) + t * cosine, a.half_size[i]);
    scale(add(add(p, u, s), add(q, v, t), 1.0), 0.5)
}

// 凸四边形依次裁剪四个侧面和一个接触面，每次至多增加一个顶点。
fn clip(src: &[V], dst: &mut [V; 9], axis: V, sign: Real, limit: Real) -> usize {
    let mut previous = src[src.len() - 1];
    let mut d = sign * dot(previous, axis) - limit;
    let mut size = 0;
    for &current in src {
        let e = sign * dot(current, axis) - limit;
        if (d < 0.0 && e > 0.0) || (d > 0.0 && e < 0.0) {
            dst[size] = add(previous, sub(current, previous), d / (d - e));
            size += 1;
        }
        if e <= 0.0 {
            dst[size] = current;
            size += 1;
        }
        previous = current;
        d = e;
    }
    size
}

fn centroid(vertices: &[V], normal: V) -> V {
    let origin = vertices[0];
    let mut point = [0.0; 3];
    let mut area = 0.0;
    for i in 2..vertices.len() {
        let u = sub(vertices[i - 1], origin);
        let v = sub(vertices[i], origin);
        let weight = dot(cross(u, v), normal).abs();
        area += weight;
        point = add(add(point, u, weight), v, weight);
    }
    if area != 0.0 {
        add(scale(point, 1.0 / (3.0 * area)), origin, 1.0)
    } else {
        let weight = 1.0 / vertices.len() as Real;
        for &vertex in vertices {
            point = add(point, vertex, weight);
        }
        point
    }
}

fn face_point(reference: &Body, inc: &Body, face: usize, sign: Real, hit: &mut Contact, tol: Real) {
    let normal = hit.normal;
    let mut incident = 0;
    for i in 1..3 {
        if dot(normal, inc.axes[i]).abs() > dot(normal, inc.axes[incident]).abs() {
            incident = i;
        }
    }
    let inward = inc.axes[incident];
    let side = if sign * dot(normal, inward) > 0.0 {
        -1.0
    } else {
        1.0
    };
    let center = add(
        sub(inc.position, reference.position),
        inward,
        side * inc.half_size[incident],
    );
    let u = (incident + 1) % 3;
    let v = (incident + 2) % 3;
    let polygon = &mut hit.points;
    for (i, vertex) in polygon[..4].iter_mut().enumerate() {
        let x = if i == 0 || i == 3 {
            -inc.half_size[u]
        } else {
            inc.half_size[u]
        };
        let y = if i < 2 {
            -inc.half_size[v]
        } else {
            inc.half_size[v]
        };
        *vertex = add(add(center, inc.axes[u], x), inc.axes[v], y);
    }
    let mut buffer = [[0.0; 3]; 9];
    let mut count = 4;
    for i in 0..3 {
        if i != face && count != 0 {
            let axis = reference.axes[i];
            let limit = reference.half_size[i] + tol;
            count = clip(&polygon[..count], &mut buffer, axis, 1.0, limit);
            if count != 0 {
                count = clip(&buffer[..count], polygon, axis, -1.0, limit);
            }
        }
    }
    let height = reference.half_size[face];
    if count != 0 {
        count = clip(&polygon[..count], &mut buffer, normal, sign, height + tol);
    }
    let midpoint = |p| {
        let offset = (sign * height - dot(p, normal)) * 0.5;
        add(add(p, normal, offset), reference.position, 1.0)
    };
    let point = if count != 0 {
        hit.count = count;
        for i in 0..count {
            polygon[i] = midpoint(buffer[i]);
        }
        centroid(&buffer[..count], normal)
    } else {
        // 深度嵌入时入射面可能错开，取参考盒上离入射中心最近的点。
        let mut closest = [0.0; 3];
        for i in 0..3 {
            let axis = reference.axes[i];
            closest = add(
                closest,
                axis,
                clamp(dot(center, axis), reference.half_size[i]),
            );
        }
        closest
    };
    hit.point = midpoint(point);
}

fn aligned_points(a: &Body, b: &Body, face: usize, depth: Real, hit: &mut Contact) {
    hit.count = 4;
    for k in 0..3 {
        let lo = (a.position[k] - a.half_size[k]).max(b.position[k] - b.half_size[k]);
        let hi = (a.position[k] + a.half_size[k]).min(b.position[k] + b.half_size[k]);
        let mid = if k == face {
            a.position[k] - hit.normal[k] * (a.half_size[k] - depth * 0.5)
        } else {
            (lo + hi) * 0.5
        };
        hit.point[k] = mid;
        let values = if k == face {
            [mid; 4]
        } else if k == (face + 1) % 3 {
            [lo, hi, hi, lo]
        } else {
            [lo, lo, hi, hi]
        };
        for i in 0..4 {
            hit.points[i][k] = values[i];
        }
    }
}

/// 调用方已剔除包围盒分离的盒体对。法线从 B 指向 A，分离返回 -1，相切返回零。
#[cfg_attr(not(feature = "voxel"), inline(always))]
#[cfg_attr(feature = "voxel", inline(never))]
pub(super) fn collide(a: &Body, b: &Body, hit: &mut Contact) -> Real {
    hit.count = 0;
    if a.radius != 0.0 {
        return sphere_contact(a, b, hit, 1.0);
    }
    if b.radius != 0.0 {
        return sphere_contact(b, a, hit, -1.0);
    }
    boxes(
        a,
        b,
        hit,
        #[cfg(feature = "diagnostic")]
        false,
        #[cfg(feature = "voxel")]
        false,
    )
}

// 大内核在扫掠循环内直接短路分离对；小内核和关节内核优先控制体积。
#[cfg_attr(all(feature = "large", not(feature = "sequential")), inline(always))]
#[cfg_attr(any(not(feature = "large"), feature = "sequential"), inline(never))]
pub(super) fn boxes(
    a: &Body,
    b: &Body,
    hit: &mut Contact,
    #[cfg(feature = "diagnostic")] sat_only: bool,
    #[cfg(feature = "voxel")] matrix: bool,
) -> Real {
    let delta = sub(a.position, b.position);
    let aligned = a.rotation_mode != super::DIRTY
        && b.rotation_mode != super::DIRTY
        && a.rotation == [0.0; 3]
        && b.rotation == [0.0; 3];
    let mut best = Real::INFINITY;
    let mut feature = 0;
    let mut tolerance = 0.0;
    // 先测六个面法线，再测九对棱的叉积，等深时优先面接触。
    let mut test = |k: usize, n: V, span: Real| {
        let distance = dot(delta, n);
        let depth = span - distance.abs();
        let epsilon = span * 1e-12;
        if depth < -epsilon {
            #[cfg(feature = "tuned")]
            {
                hit.face = k;
                hit.span = span;
            }
            return false;
        }
        if depth < best - epsilon {
            best = depth;
            feature = k;
            tolerance = epsilon;
            // 面法线可按编号直接读取，棱轴则保留已归一化的结果。
            if k >= 6 {
                hit.normal = scale(n, if distance < 0.0 { -1.0 } else { 1.0 });
            }
        }
        true
    };
    if aligned {
        for k in 0..3 {
            if !test(k, a.axes[k], a.half_size[k] + b.half_size[k]) {
                return -1.;
            }
        }
    } else {
        #[cfg(not(feature = "voxel"))]
        let matrix = cfg!(feature = "matrix");
        // 逐行生成 |R|。第二组面轴复用转置；自投影与棱轴仍使用原运算和容差。
        let mut r = [[0.; 3]; 3];
        for (i, row) in r.iter_mut().enumerate() {
            let n = a.axes[i];
            let other = if matrix {
                *row = b.axes.map(|axis| dot(n, axis).abs());
                dot(*row, b.half_size)
            } else {
                projection(b, n)
            };
            if !test(i, n, projection(a, n) + other) {
                return -1.;
            }
        }
        for j in 0..3 {
            let n = b.axes[j];
            let other = if matrix {
                dot([r[0][j], r[1][j], r[2][j]], a.half_size)
            } else {
                projection(a, n)
            };
            if !test(j + 3, n, other + projection(b, n)) {
                return -1.;
            }
        }
        for i in 0..3 {
            for j in 0..3 {
                let axis = cross(a.axes[i], b.axes[j]);
                let length2 = dot(axis, axis);
                if length2 < 1e-24 {
                    continue;
                }
                let n = scale(axis, 1. / sqrt(length2));
                if !test(6 + 3 * i + j, n, projection(a, n) + projection(b, n)) {
                    return -1.;
                }
            }
        }
    }
    #[cfg(feature = "diagnostic")]
    if sat_only {
        return best.max(0.0);
    }
    // 分离对无需构造面法线；相交时只给最终胜出的面定向。
    if feature < 6 {
        let n = if feature < 3 {
            a.axes[feature]
        } else {
            b.axes[feature - 3]
        };
        hit.normal = scale(n, if dot(delta, n) < 0.0 { -1.0 } else { 1.0 });
    }
    if aligned {
        aligned_points(a, b, feature, best, hit);
    } else if feature < 3 {
        face_point(a, b, feature, -1.0, hit, tolerance);
    } else if feature < 6 {
        face_point(b, a, feature - 3, 1.0, hit, tolerance);
    } else {
        hit.point = edge_point(a, b, (feature - 6) / 3, feature % 3, hit.normal);
    }
    best.max(0.0)
}
