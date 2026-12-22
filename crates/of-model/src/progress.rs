//! Progress and cancellation for long operations.
//!
//! The server installs a [`Context`] around each request. Long loops call
//! [`report`] now and then and [`check`] to stop early; both are cheap when
//! no context is installed (CLI, tests) and reports are throttled so a tight
//! loop never floods the client.

use std::cell::RefCell;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// The error long operations return when the client cancelled them.
pub const CANCELLED: &str = "cancelled";

type Sink = Box<dyn FnMut(f64, &str)>;

/// What a request reports to and is cancelled through.
pub struct Context {
    pub cancel: Arc<AtomicBool>,
    sink: Sink,
    last: Option<Instant>,
    /// Reports closer together than this are dropped.
    interval: Duration,
}

impl Context {
    pub fn new(cancel: Arc<AtomicBool>, sink: impl FnMut(f64, &str) + 'static) -> Context {
        // Nothing goes out in the first interval, so quick requests never
        // report at all.
        Context {
            cancel,
            sink: Box::new(sink),
            last: Some(Instant::now()),
            interval: Duration::from_millis(100),
        }
    }
}

thread_local! {
    static CURRENT: RefCell<Option<Context>> = const { RefCell::new(None) };
}

/// Run `f` with `ctx` installed on this thread.
pub fn with<T>(ctx: Context, f: impl FnOnce() -> T) -> T {
    let previous = CURRENT.with(|c| c.replace(Some(ctx)));
    struct Restore(Option<Option<Context>>);
    impl Drop for Restore {
        fn drop(&mut self) {
            let previous = self.0.take().flatten();
            CURRENT.with(|c| *c.borrow_mut() = previous);
        }
    }
    let _restore = Restore(Some(previous));
    f()
}

/// Report how far along the operation is (0–1) and what it is doing.
/// Reports go out at most every 100 ms, starting 100 ms into the request.
pub fn report(fraction: f64, message: &str) {
    CURRENT.with(|c| {
        if let Some(ctx) = c.borrow_mut().as_mut() {
            let now = Instant::now();
            if ctx.last.is_some_and(|t| now - t < ctx.interval) {
                return;
            }
            ctx.last = Some(now);
            (ctx.sink)(fraction.clamp(0.0, 1.0), message);
        }
    });
}

/// Whether the client asked to cancel the current request.
pub fn cancelled() -> bool {
    CURRENT.with(|c| {
        c.borrow()
            .as_ref()
            .is_some_and(|ctx| ctx.cancel.load(Ordering::Relaxed))
    })
}

/// The current request's cancel flag, for worker threads that can't see
/// the thread-local context.
pub fn cancel_flag() -> Option<Arc<AtomicBool>> {
    CURRENT.with(|c| c.borrow().as_ref().map(|ctx| ctx.cancel.clone()))
}

/// `Err(CANCELLED)` once the client has cancelled.
pub fn check() -> Result<(), String> {
    if cancelled() {
        Err(CANCELLED.into())
    } else {
        Ok(())
    }
}

/// Report progress through `n` items, checking for cancellation, every
/// `stride` items.
pub fn step(i: usize, n: usize, stride: usize, message: &str) -> Result<(), String> {
    if stride == 0 || i % stride != 0 {
        return Ok(());
    }
    check()?;
    report(i as f64 / n.max(1) as f64, message);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::rc::Rc;

    #[test]
    fn reports_and_cancels_only_inside_a_context() {
        report(0.5, "nobody listens");
        assert!(!cancelled());
        let seen = Rc::new(RefCell::new(Vec::new()));
        let sink = seen.clone();
        let flag = Arc::new(AtomicBool::new(false));
        let r = with(
            Context::new(flag.clone(), move |f, m| {
                sink.borrow_mut().push((f, m.to_string()))
            }),
            || {
                // Too early: quick requests stay silent.
                report(0.25, "a");
                std::thread::sleep(Duration::from_millis(120));
                report(0.5, "b");
                // Throttled: too soon after the last.
                report(0.75, "c");
                flag.store(true, Ordering::Relaxed);
                check()
            },
        );
        assert_eq!(r.unwrap_err(), CANCELLED);
        assert_eq!(*seen.borrow(), vec![(0.5, "b".to_string())]);
        assert!(!cancelled(), "context removed after the request");
    }
}
