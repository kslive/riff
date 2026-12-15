//! Only the Mac launcher opts into these edge notifications. No task text,
//! process data or identifiers leave the host. A queued chat holds one guard.
use std::io::Write;
use std::sync::Mutex;

static ACTIVE: Mutex<usize> = Mutex::new(0);

pub(super) struct Working;
impl Working {
    pub fn start() -> Option<Self> {
        if std::env::var_os("RIFF_WORK_SIGNALS").as_deref() != Some(std::ffi::OsStr::new("1")) {
            return None;
        }
        let mut count = ACTIVE.lock().unwrap();
        *count += 1;
        if *count == 1 {
            let _ = std::io::stderr().lock().write_all(b"riff:work:on\n");
        }
        Some(Self)
    }
}
impl Drop for Working {
    fn drop(&mut self) {
        let mut count = ACTIVE.lock().unwrap();
        *count -= 1;
        if *count == 0 {
            let _ = std::io::stderr().lock().write_all(b"riff:work:off\n");
        }
    }
}
