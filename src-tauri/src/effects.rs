//! Compile-time capability traits and in-memory test fakes for maCopy.

use std::sync::OnceLock;
use std::time::Instant;

/// Time capability for deterministic timestamping and debounce/stability windows.
pub trait Clock {
    fn now_rfc3339(&self) -> String;
    fn monotonic_ms(&self) -> u64;
}

/// Production wall-clock + monotonic implementation.
#[derive(Debug, Default, Clone, Copy)]
pub struct SystemClock;

static MONO_EPOCH: OnceLock<Instant> = OnceLock::new();

impl Clock for SystemClock {
    fn now_rfc3339(&self) -> String {
        chrono::Utc::now().to_rfc3339()
    }

    fn monotonic_ms(&self) -> u64 {
        let origin = MONO_EPOCH.get_or_init(Instant::now);
        origin.elapsed().as_millis() as u64
    }
}

#[cfg(test)]
pub mod test_fakes {
    use super::Clock;
    use std::cell::Cell;

    pub struct FakeClock {
        rfc3339: String,
        mono_ms: Cell<u64>,
    }

    impl FakeClock {
        pub fn new(rfc3339: impl Into<String>, initial_mono_ms: u64) -> Self {
            Self {
                rfc3339: rfc3339.into(),
                mono_ms: Cell::new(initial_mono_ms),
            }
        }

        pub fn advance_ms(&self, delta_ms: u64) {
            self.mono_ms.set(self.mono_ms.get().saturating_add(delta_ms));
        }
    }

    impl Clock for FakeClock {
        fn now_rfc3339(&self) -> String {
            self.rfc3339.clone()
        }

        fn monotonic_ms(&self) -> u64 {
            self.mono_ms.get()
        }
    }
}
