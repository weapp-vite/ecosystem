//! 实验内核：按当前轮排序位置连续存储被扫描端的副轴包围盒。
use super::{Body, CAPACITY, V};

#[repr(C)]
pub(super) struct Bounds {
    center: [f64; 2],
    extent: [f64; 2],
}

impl Bounds {
    #[inline(always)]
    pub fn set<const U: usize, const W: usize>(&mut self, body: &Body, extent: V) {
        self.center = [body.position[U], body.position[W]];
        self.extent = [extent[U], extent[W]];
    }

    #[inline(always)]
    pub fn disjoint<const U: usize, const W: usize>(&self, body: &Body, extent: V) -> bool {
        ((body.position[U] - self.center[0]).abs() > (extent[U] + self.extent[0]) * (1. + 1e-12))
            | ((body.position[W] - self.center[1]).abs()
                > (extent[W] + self.extent[1]) * (1. + 1e-12))
    }
}

// 每体 16 个 f32 槽。只有订阅紧凑位姿且未开启接触追踪时，前 7 槽之后的
// 区域才属于临时存储。调试、矩阵、无订阅路径保持原读写顺序。
pub(super) fn scratch(
    stream: &mut [[f32; 16]; CAPACITY],
    enabled: bool,
) -> (Option<&mut [Bounds]>, &mut [f32]) {
    let tail = &mut stream.as_flattened_mut()[7 * CAPACITY..];
    if !enabled {
        return (None, tail);
    }
    // SAFETY: f32 和仅含 f64 的 Bounds 接受任意位模式；独占借用，不与接触区共存。
    // align_to_mut 自动跳过未对齐前缀，尾部每体留有额外一个 f32 的余量。
    let (_, slots, _) = unsafe { tail.align_to_mut::<Bounds>() };
    (Some(&mut slots[..CAPACITY]), &mut [])
}
