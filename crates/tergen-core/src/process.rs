//! Child-process cleanup (features.md §14.3): every process tergen starts is
//! tracked with its whole tree, so closing a session, project, or the app
//! leaves nothing behind.
//!
//! - Unix: each child leads its own process group (`setsid` / `process_group(0)`);
//!   we signal the group. Graceful `SIGTERM` first, `SIGKILL` after a timeout.
//! - Windows: each child is put in a Job Object with `KILL_ON_JOB_CLOSE`, so the
//!   tree dies when we terminate the job, or when tergen itself exits or crashes.

use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Debug, thiserror::Error)]
pub enum ProcessError {
    #[error("process {0} is not tracked")]
    NotTracked(u32),
    #[error("os error: {0}")]
    Os(#[from] std::io::Error),
}

/// How long to wait between the graceful signal and the force kill.
pub const DEFAULT_GRACE: Duration = Duration::from_millis(1500);

/// Configure a `std::process::Command` so the child leads a new process group
/// (Unix) or can be signalled as a group (Windows).
pub fn configure_command(cmd: &mut std::process::Command) {
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
        cmd.creation_flags(CREATE_NEW_PROCESS_GROUP);
    }
}

#[cfg(unix)]
mod sys {
    use std::io;

    pub struct Group {
        pgid: libc::pid_t,
    }

    impl Group {
        /// `pid` must lead its process group (true for PTY children, which call
        /// `setsid`, and for commands set up with `configure_command`).
        pub fn attach(pid: u32) -> io::Result<Self> {
            Ok(Self { pgid: pid as libc::pid_t })
        }

        fn signal(&self, sig: libc::c_int) -> io::Result<()> {
            // SAFETY: killpg has no memory-safety preconditions.
            if unsafe { libc::killpg(self.pgid, sig) } == 0 {
                return Ok(());
            }
            let err = io::Error::last_os_error();
            if err.raw_os_error() == Some(libc::ESRCH) {
                Ok(()) // already gone
            } else {
                Err(err)
            }
        }

        pub fn terminate_gracefully(&self) -> io::Result<()> {
            self.signal(libc::SIGTERM)
        }

        pub fn kill(&self) -> io::Result<()> {
            self.signal(libc::SIGKILL)
        }

        /// True while any process (zombies included) is in the group.
        pub fn alive(&self) -> bool {
            // SAFETY: signal 0 only checks for existence.
            unsafe { libc::killpg(self.pgid, 0) == 0 }
        }
    }
}

#[cfg(windows)]
mod sys {
    use std::io;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectBasicAccountingInformation,
        JobObjectExtendedLimitInformation, QueryInformationJobObject, SetInformationJobObject,
        TerminateJobObject, JOBOBJECT_BASIC_ACCOUNTING_INFORMATION,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
    };

    pub struct Group {
        job: HANDLE,
    }

    // SAFETY: a job handle can be used from any thread.
    unsafe impl Send for Group {}

    impl Group {
        pub fn attach(pid: u32) -> io::Result<Self> {
            // SAFETY: plain Win32 calls; every handle is checked and closed.
            unsafe {
                let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if job.is_null() {
                    return Err(io::Error::last_os_error());
                }
                let group = Group { job };
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                if SetInformationJobObject(
                    job,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const _,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                ) == 0
                {
                    return Err(io::Error::last_os_error());
                }
                let process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
                if process.is_null() {
                    return Err(io::Error::last_os_error());
                }
                let ok = AssignProcessToJobObject(job, process);
                CloseHandle(process);
                if ok == 0 {
                    return Err(io::Error::last_os_error());
                }
                Ok(group)
            }
        }

        /// Windows has no SIGTERM for arbitrary processes. Console apps get
        /// CTRL_CLOSE when their ConPTY closes, which the PTY layer does first.
        pub fn terminate_gracefully(&self) -> io::Result<()> {
            Ok(())
        }

        pub fn kill(&self) -> io::Result<()> {
            // SAFETY: valid job handle owned by self.
            if unsafe { TerminateJobObject(self.job, 1) } == 0 {
                return Err(io::Error::last_os_error());
            }
            Ok(())
        }

        pub fn alive(&self) -> bool {
            // SAFETY: valid job handle; info is a plain struct.
            unsafe {
                let mut info: JOBOBJECT_BASIC_ACCOUNTING_INFORMATION = std::mem::zeroed();
                let ok = QueryInformationJobObject(
                    self.job,
                    JobObjectBasicAccountingInformation,
                    &mut info as *mut _ as *mut _,
                    std::mem::size_of::<JOBOBJECT_BASIC_ACCOUNTING_INFORMATION>() as u32,
                    std::ptr::null_mut(),
                );
                ok != 0 && info.ActiveProcesses > 0
            }
        }
    }

    impl Drop for Group {
        fn drop(&mut self) {
            // SAFETY: closing our own handle. KILL_ON_JOB_CLOSE ends the tree.
            unsafe { CloseHandle(self.job) };
        }
    }
}

/// The process group of `pid` (used to kill a short-lived tool on timeout).
pub(crate) fn sys_group(pid: u32) -> std::io::Result<sys::Group> {
    sys::Group::attach(pid)
}

/// Tracks process trees by the pid of their root process.
#[derive(Default)]
pub struct ProcessRegistry {
    groups: Mutex<HashMap<u32, sys::Group>>,
}

impl ProcessRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    /// Start tracking the tree rooted at `pid`. Call right after spawning.
    pub fn track(&self, pid: u32) -> Result<(), ProcessError> {
        let group = sys::Group::attach(pid)?;
        self.groups.lock().unwrap().insert(pid, group);
        Ok(())
    }

    /// Stop tracking without killing (the tree exited on its own).
    pub fn forget(&self, pid: u32) {
        self.groups.lock().unwrap().remove(&pid);
    }

    pub fn tracked(&self) -> Vec<u32> {
        self.groups.lock().unwrap().keys().copied().collect()
    }

    /// Graceful stop, then force-kill after `grace`.
    ///
    /// `reap` is called while waiting; it should reap the root process if it has
    /// exited (e.g. `child.try_wait()`) and return true once it has. Until the
    /// root is reaped, a zombie keeps the group "alive" on Unix.
    pub fn terminate(
        &self,
        pid: u32,
        grace: Duration,
        mut reap: impl FnMut() -> bool,
    ) -> Result<(), ProcessError> {
        let group =
            self.groups.lock().unwrap().remove(&pid).ok_or(ProcessError::NotTracked(pid))?;
        group.terminate_gracefully()?;
        let deadline = Instant::now() + grace;
        loop {
            let reaped = reap();
            if reaped && !group.alive() {
                return Ok(());
            }
            if Instant::now() >= deadline {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        log::warn!("process tree {pid} ignored graceful stop; killing");
        group.kill()?;
        Ok(())
    }

    /// App/project shutdown: signal every tree, wait once for `grace`, then
    /// force-kill whatever is left. Total time is bounded by `grace`.
    pub fn shutdown_all(&self, grace: Duration) {
        let groups: Vec<_> = self.groups.lock().unwrap().drain().collect();
        if groups.is_empty() {
            return;
        }
        for (pid, g) in &groups {
            if let Err(e) = g.terminate_gracefully() {
                log::warn!("graceful stop of {pid} failed: {e}");
            }
        }
        let deadline = Instant::now() + grace;
        while Instant::now() < deadline && groups.iter().any(|(_, g)| g.alive()) {
            std::thread::sleep(Duration::from_millis(20));
        }
        for (pid, g) in &groups {
            if g.alive() {
                if let Err(e) = g.kill() {
                    log::warn!("force kill of {pid} failed: {e}");
                }
            }
        }
    }
}

impl Drop for ProcessRegistry {
    fn drop(&mut self) {
        self.shutdown_all(Duration::from_millis(300));
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::process::{Command, Stdio};

    fn pid_alive(pid: i32) -> bool {
        unsafe { libc::kill(pid, 0) == 0 }
    }

    /// Spawns `sh` that starts a grandchild and prints its pid.
    fn spawn_tree(script: &str) -> (std::process::Child, i32) {
        use std::io::{BufRead, BufReader};
        let mut cmd = Command::new("sh");
        cmd.arg("-c").arg(script).stdout(Stdio::piped());
        configure_command(&mut cmd);
        let mut child = cmd.spawn().unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.as_mut().unwrap()).read_line(&mut line).unwrap();
        (child, line.trim().parse().unwrap())
    }

    #[test]
    fn terminate_kills_whole_tree() {
        let (mut child, grandchild) = spawn_tree("sleep 30 & echo $!; wait");
        let reg = ProcessRegistry::new();
        reg.track(child.id()).unwrap();
        assert!(pid_alive(grandchild));

        reg.terminate(child.id(), DEFAULT_GRACE, || child.try_wait().unwrap().is_some()).unwrap();

        std::thread::sleep(Duration::from_millis(50));
        assert!(!pid_alive(grandchild), "grandchild survived");
        assert!(reg.tracked().is_empty());
    }

    #[test]
    fn force_kills_after_grace() {
        // Ignores SIGTERM, so only SIGKILL ends it.
        let (mut child, grandchild) =
            spawn_tree("trap '' TERM; sh -c \"trap '' TERM; sleep 30\" & echo $!; wait");
        let reg = ProcessRegistry::new();
        reg.track(child.id()).unwrap();
        let start = Instant::now();
        reg.terminate(child.id(), Duration::from_millis(200), || {
            child.try_wait().unwrap().is_some()
        })
        .unwrap();
        assert!(start.elapsed() >= Duration::from_millis(200));
        let _ = child.wait();
        std::thread::sleep(Duration::from_millis(50));
        assert!(!pid_alive(grandchild));
    }

    #[test]
    fn shutdown_all_cleans_up() {
        let (mut a, ga) = spawn_tree("sleep 30 & echo $!; wait");
        let (mut b, gb) = spawn_tree("sleep 30 & echo $!; wait");
        let reg = ProcessRegistry::new();
        reg.track(a.id()).unwrap();
        reg.track(b.id()).unwrap();
        reg.shutdown_all(Duration::from_millis(500));
        let _ = (a.wait(), b.wait());
        std::thread::sleep(Duration::from_millis(50));
        assert!(!pid_alive(ga) && !pid_alive(gb));
    }

    #[test]
    fn terminate_untracked_errors() {
        let reg = ProcessRegistry::new();
        assert!(matches!(
            reg.terminate(999_999, DEFAULT_GRACE, || true),
            Err(ProcessError::NotTracked(_))
        ));
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;
    use std::process::{Command, Stdio};

    #[test]
    fn terminate_kills_job_tree() {
        // cmd.exe → ping.exe: a two-level tree that runs ~30s.
        let mut cmd = Command::new("cmd");
        cmd.args(["/C", "ping -n 30 127.0.0.1 >NUL"]).stdout(Stdio::null());
        configure_command(&mut cmd);
        let mut child = cmd.spawn().unwrap();
        let reg = ProcessRegistry::new();
        reg.track(child.id()).unwrap();
        std::thread::sleep(Duration::from_millis(300));

        let start = Instant::now();
        reg.terminate(child.id(), Duration::from_millis(200), || {
            child.try_wait().unwrap().is_some()
        })
        .unwrap();
        assert!(child.wait().is_ok());
        assert!(start.elapsed() < Duration::from_secs(5));
        assert!(reg.tracked().is_empty());
    }
}
