//! 独立诊断实例才导出此接口。计时由同一 Worker 读墙钟，不向内核注入宿主回调。
use super::{collect, finish, iterate, project, repair, residual, World};

#[export_name = "siPhase"]
pub extern "C" fn phase(index: u32, options: u32, iterations: i32) -> i32 {
    let w: &mut World = unsafe { &mut *core::ptr::addr_of_mut!(crate::WORLD) };
    if options > 7
        || !w.ready
        || !w.si.enabled
        || w.si.next != index
        || (index != 0 && (w.si.options != options || w.si.iterations != iterations))
        || !(2..=64).contains(&iterations)
    {
        return -1;
    }
    match index {
        0 => {
            w.si.options = options;
            w.si.iterations = iterations;
            if !collect(w, iterations) {
                return -2;
            }
        }
        1 => iterate(w, iterations),
        2 => project(w, true),
        3 => {
            if !repair(w, iterations) {
                return -3;
            }
        }
        4 => residual(w, iterations),
        5 => finish(w),
        _ => return -1,
    }
    w.si.next = if index == 5 { 0 } else { index + 1 };
    0
}
