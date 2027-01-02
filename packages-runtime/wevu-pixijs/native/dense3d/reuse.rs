//! 仅在位置投影期间复用副轴格键与盒体候选。格键仍随排序移动，不缓存旧几何结论。
use super::{arena, Batch, BITS, CAPACITY, CERTIFICATES, FINAL, LIMIT, REPAIR};
use crate::{Body, Contact};

// 压紧后才使用：约束从前向后增长，已接触表位于 LIMIT 之后。
const ENTRIES: usize = 8192;
const START: usize = LIMIT - ENTRIES * 2;

#[inline]
fn address(i: usize, j: usize) -> usize {
    START + ((i.wrapping_mul(40503) ^ j) & (ENTRIES - 1)) * 2
}

impl Batch {
    pub(super) fn reset_cache(&self, stream: &mut [[f32; 16]; CAPACITY]) {
        if self.uses(CERTIFICATES) && self.used <= START {
            arena(stream)[START..LIMIT].fill(0.);
        }
    }

    // 只保存有序完整键、分离面编号和原式计算的投影半径和。边叉积不缓存。
    #[inline]
    pub(crate) fn remember(
        &mut self,
        stream: &mut [[f32; 16]; CAPACITY],
        i: usize,
        j: usize,
        hit: &Contact,
    ) {
        if self.phase == REPAIR && self.uses(CERTIFICATES) && self.used <= START && hit.face < 6 {
            let at = address(i, j);
            let data = arena(stream);
            data[at] = ((((i << BITS) | j) << 3) | (hit.face + 1)) as f64;
            data[at + 1] = hit.span;
            #[cfg(feature = "timed")]
            {
                self.stats.saved += 1;
            }
        }
    }

    #[inline]
    pub(crate) fn separated(
        &mut self,
        stream: &mut [[f32; 16]; CAPACITY],
        i: usize,
        j: usize,
        a: &Body,
        b: &Body,
    ) -> bool {
        // 新接触可能压到缓存区，超过边界就整段失效。键冲突、交换端点均重测。
        if self.phase != FINAL || !self.uses(CERTIFICATES) || self.used > START {
            return false;
        }
        let at = address(i, j);
        let data = arena(stream);
        let word = data[at] as usize;
        if word >> 3 != (i << BITS) | j {
            return false;
        }
        // 步内无旋转更新。用当前质心差重新计算位移在原分离面上的投影，
        // 与首次 SAT 使用相同的点积顺序和容差，任何触及安全边界的对都走完整检测。
        let k = (word & 7) - 1;
        let n = if k < 3 { a.axes[k] } else { b.axes[k - 3] };
        let span = data[at + 1];
        let delta = super::sub(a.position, b.position);
        let skip = span - super::dot(delta, n).abs() < -(span * 1e-12);
        #[cfg(feature = "timed")]
        {
            self.stats.rejected += u32::from(skip);
        }
        skip
    }
}
