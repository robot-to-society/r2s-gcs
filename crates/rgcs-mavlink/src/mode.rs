//! Whether a link may write to its peer. Monitor mode is a hard, link-level guarantee: the
//! transport choke point in `connection.rs` drops every frame, whatever asked for it.

use tokio::time::Instant;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum LinkMode {
    /// Normal operation: stream requests, queued commands and everything else go out.
    #[default]
    Normal,
    /// Listen only: no byte is ever written to the link.
    Monitor,
}

impl LinkMode {
    pub fn transmits(self) -> bool {
        matches!(self, Self::Normal)
    }
}

/// Per-link options for [`crate::run_link_with`].
#[derive(Debug, Clone, Copy)]
pub struct LinkOptions {
    pub mode: LinkMode,
    /// Monotonic origin of the router clock; links sharing a router share one origin.
    pub origin: Instant,
}

impl LinkOptions {
    pub fn new(mode: LinkMode, origin: Instant) -> Self {
        Self { mode, origin }
    }
}

impl Default for LinkOptions {
    fn default() -> Self {
        Self::new(LinkMode::Normal, Instant::now())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn monitor_never_transmits() {
        assert!(!LinkMode::Monitor.transmits());
        assert!(LinkMode::Normal.transmits());
        assert_eq!(LinkMode::default(), LinkMode::Normal);
    }
}
