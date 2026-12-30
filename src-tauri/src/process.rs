//! Running Claude Code processes, keyed by session id. They speak JSON lines:
//! requests go to stdin, events come from stdout.

use std::collections::{HashMap, HashSet};
use std::ffi::OsString;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Stdio};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant};

use crate::environment;

/// Time a process has to finish after it is asked to stop.
const GRACE: Duration = Duration::from_secs(3);
const POLL: Duration = Duration::from_millis(50);
/// The page recognises this text and starts the session again.
const ENDED: &str = "Bu oturum artık çalışmıyor.";
const INTERRUPT: &str =
    r#"{"type":"control_request","request_id":"stop","request":{"subtype":"interrupt"}}"#;

pub struct Command {
    pub program: PathBuf,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    pub path: OsString,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    Line(String),
    Exit { code: i32, stderr: String },
}

struct Process {
    /// Window that shows the session; closing it ends the process.
    owner: String,
    /// Id of the conversation, which `/clear` replaces.
    conversation: Mutex<String>,
    /// Taken when the process is asked to stop: end of input ends it.
    stdin: Arc<Mutex<Option<ChildStdin>>>,
    stop: Mutex<Sender<()>>,
}

#[derive(Clone, Default)]
pub struct Processes(Arc<Mutex<Registry>>);

#[derive(Default)]
struct Registry {
    running: HashMap<String, Arc<Process>>,
    /// Closed windows; a start still in flight must not outlive its window.
    closed: HashSet<String>,
}

/// The guarded values stay valid if a holder panics, so poisoning is ignored.
fn lock<T: ?Sized>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

impl Processes {
    pub fn spawn(
        &self,
        id: &str,
        conversation: &str,
        owner: &str,
        command: &Command,
        on_event: impl Fn(Event) + Send + Sync + 'static,
    ) -> Result<(), String> {
        // Held until the process is registered, so that two windows cannot
        // open the same conversation at once.
        let mut registry = lock(&self.0);
        if registry
            .running
            .values()
            .any(|process| *lock(&process.conversation) == conversation)
        {
            return Err("Bu oturum zaten açık.".into());
        }
        if registry.closed.contains(owner) {
            return Err("Pencere kapandı.".into());
        }

        let mut builder = std::process::Command::new(&command.program);
        builder
            .args(&command.args)
            .current_dir(&command.cwd)
            .env("PATH", &command.path)
            // Keeps files as they were before each message, to go back to.
            .env("CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING", "true")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        for name in environment::NESTED_SESSION_VARS {
            builder.env_remove(name);
        }
        environment::hide_console(&mut builder);
        let mut child = builder
            .spawn()
            .map_err(|e| format!("Oturum başlatılamadı: {e}"))?;
        let stdin = Arc::new(Mutex::new(child.stdin.take()));
        let stdout = child.stdout.take();
        let stderr = child.stderr.take();
        let (stop, stop_requests) = channel();
        registry.running.insert(
            id.to_owned(),
            Arc::new(Process {
                owner: owner.to_owned(),
                conversation: Mutex::new(conversation.to_owned()),
                stdin: Arc::clone(&stdin),
                stop: Mutex::new(stop),
            }),
        );
        drop(registry);

        let on_event = Arc::new(on_event);
        let on_line = Arc::clone(&on_event);
        let output = std::thread::spawn(move || {
            for line in stdout
                .into_iter()
                .flat_map(|out| BufReader::new(out).lines())
            {
                match line {
                    Ok(line) if line.starts_with('{') => on_line(Event::Line(line)),
                    Ok(line) => eprintln!("cswitchdeck: unexpected output: {line}"),
                    Err(e) => return eprintln!("cswitchdeck: reading output: {e}"),
                }
            }
        });
        let errors = std::thread::spawn(move || {
            let mut bytes = Vec::new();
            if let Some(mut stderr) = stderr
                && let Err(e) = stderr.read_to_end(&mut bytes)
            {
                eprintln!("cswitchdeck: reading errors: {e}");
            }
            String::from_utf8_lossy(&bytes).trim().to_owned()
        });

        let processes = self.clone();
        let id = id.to_owned();
        std::thread::spawn(move || {
            let code = wait(child, &stdin, &stop_requests).unwrap_or_else(|e| {
                eprintln!("cswitchdeck: waiting for {id} failed: {e}");
                -1
            });
            lock(&processes.0).running.remove(&id);
            if output.join().is_err() {
                eprintln!("cswitchdeck: the output thread of {id} panicked");
            }
            let stderr = errors.join().unwrap_or_default();
            on_event(Event::Exit { code, stderr });
        });
        Ok(())
    }

    fn get(&self, id: &str) -> Result<Arc<Process>, String> {
        lock(&self.0)
            .running
            .get(id)
            .cloned()
            .ok_or_else(|| ENDED.into())
    }

    pub fn send(&self, id: &str, line: &str) -> Result<(), String> {
        let process = self.get(id)?;
        let mut stdin = lock(&process.stdin);
        let stdin = stdin.as_mut().ok_or("Oturum kapanıyor.")?;
        write_line(stdin, line).map_err(|e| match e.kind() {
            // It has ended, but that has not been noticed yet.
            std::io::ErrorKind::BrokenPipe => ENDED.into(),
            _ => format!("Mesaj gönderilemedi: {e}"),
        })
    }

    /// Frees the conversation the process left, and claims its new one.
    pub fn conversation_changed(&self, id: &str, conversation: &str) -> Result<(), String> {
        *lock(&self.get(id)?.conversation) = conversation.to_owned();
        Ok(())
    }

    /// Stops a session and returns once it is gone, so that the same
    /// conversation can be opened again right away.
    pub fn stop(&self, id: &str) -> Result<(), String> {
        let process = self.get(id)?;
        request_stop(&process);
        self.wait_until(|registry| {
            !registry
                .running
                .get(id)
                .is_some_and(|current| Arc::ptr_eq(current, &process))
        })
    }

    /// Stops everything before the app exits; processes would otherwise carry
    /// on with their current turn unseen.
    pub fn stop_all(&self) -> Result<(), String> {
        for process in lock(&self.0).running.values() {
            request_stop(process);
        }
        self.wait_until(|registry| registry.running.is_empty())
    }

    fn wait_until(&self, done: impl Fn(&Registry) -> bool) -> Result<(), String> {
        let deadline = Instant::now() + GRACE * 2;
        while !done(&lock(&self.0)) {
            if Instant::now() > deadline {
                return Err("Oturum kapanmadı.".into());
            }
            std::thread::sleep(POLL);
        }
        Ok(())
    }

    pub fn count(&self) -> usize {
        lock(&self.0).running.len()
    }

    /// Stops what a window left behind when its page was reloaded.
    pub fn stop_owned_by(&self, owner: &str) {
        for process in lock(&self.0).running.values() {
            if process.owner == owner {
                request_stop(process);
            }
        }
    }

    pub fn window_closed(&self, owner: &str) {
        lock(&self.0).closed.insert(owner.to_owned());
        self.stop_owned_by(owner);
    }
}

fn write_line(stdin: &mut ChildStdin, line: &str) -> std::io::Result<()> {
    stdin.write_all(line.as_bytes())?;
    stdin.write_all(b"\n")?;
    stdin.flush()
}

fn request_stop(process: &Process) {
    // Fails only when the process has already ended.
    let _ = lock(&process.stop).send(());
}

/// On Windows `cswap run` stays as a parent of `claude`, and ending only the
/// parent would leave `claude` running. Elsewhere it becomes `claude`.
fn kill_tree(child: &mut Child) -> std::io::Result<()> {
    if cfg!(windows) {
        let mut command = std::process::Command::new("taskkill");
        command.args(["/T", "/F", "/PID", &child.id().to_string()]);
        environment::hide_console(&mut command);
        if command.status()?.success() {
            return Ok(());
        }
    }
    child.kill()
}

/// Waits for the exit code. On a stop request the process is asked to finish,
/// and ended by force if it has not after `GRACE`.
fn wait(
    mut child: Child,
    stdin: &Arc<Mutex<Option<ChildStdin>>>,
    stop_requests: &Receiver<()>,
) -> std::io::Result<i32> {
    let mut force_at: Option<Instant> = None;
    loop {
        if let Some(status) = child.try_wait()? {
            return Ok(status.code().unwrap_or(-1));
        }
        if force_at.is_some_and(|at| Instant::now() >= at) {
            kill_tree(&mut child)?;
            return child.wait().map(|status| status.code().unwrap_or(-1));
        }
        match stop_requests.recv_timeout(POLL) {
            Ok(()) if force_at.is_none() => {
                force_at = Some(Instant::now() + GRACE);
                let stdin = Arc::clone(stdin);
                // On its own thread: a process that stopped reading would
                // block the write, and with it the deadline.
                std::thread::spawn(move || {
                    if let Some(mut stdin) = lock(&stdin).take()
                        && let Err(e) = write_line(&mut stdin, INTERRUPT)
                    {
                        eprintln!("cswitchdeck: interrupting a session: {e}");
                    }
                });
            }
            Ok(()) | Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => std::thread::sleep(POLL),
        }
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    fn command(script: &str) -> Command {
        Command {
            program: "/bin/sh".into(),
            args: vec!["-c".into(), script.into()],
            cwd: "/".into(),
            path: "/usr/bin:/bin".into(),
        }
    }

    fn start(processes: &Processes, id: &str, owner: &str, script: &str) -> Receiver<Event> {
        let (sender, receiver) = channel();
        processes
            .spawn(id, id, owner, &command(script), move |event| {
                // Tests that only need the process alive drop the receiver.
                let _ = sender.send(event);
            })
            .unwrap();
        receiver
    }

    fn next(events: &Receiver<Event>) -> Event {
        events.recv_timeout(Duration::from_secs(10)).unwrap()
    }

    #[test]
    fn delivers_json_lines_then_exit_code_and_errors() {
        let processes = Processes::default();
        let events = start(
            &processes,
            "a",
            "main",
            r#"read x; echo noise; echo "{\"got\":$x}"; echo why >&2; exit 3"#,
        );
        processes.send("a", "42").unwrap();
        assert_eq!(next(&events), Event::Line(r#"{"got":42}"#.into()));
        let exit = Event::Exit {
            code: 3,
            stderr: "why".into(),
        };
        assert_eq!(next(&events), exit);
        assert!(processes.send("a", "x").is_err());
    }

    #[test]
    fn refuses_a_second_process_for_the_same_session() {
        let processes = Processes::default();
        let _events = start(&processes, "a", "main", "cat");
        assert!(
            processes
                .spawn("a", "a", "other", &command("cat"), |_| {})
                .is_err()
        );
        processes.stop("a").unwrap();
    }

    #[test]
    fn stopping_interrupts_and_closes_the_input() {
        let processes = Processes::default();
        let events = start(&processes, "a", "main", "cat");
        processes.stop("a").unwrap();
        assert_eq!(next(&events), Event::Line(INTERRUPT.into()));
        assert!(matches!(next(&events), Event::Exit { code: 0, .. }));
    }

    #[test]
    fn a_process_that_does_not_stop_is_ended_by_force() {
        let processes = Processes::default();
        let _events = start(&processes, "a", "main", "exec sleep 60");
        processes.stop_all().unwrap();
        assert_eq!(processes.count(), 0);
    }

    #[test]
    fn a_start_that_outlives_its_window_is_refused() {
        let processes = Processes::default();
        processes.window_closed("gone");
        assert!(
            processes
                .spawn("a", "a", "gone", &command("cat"), |_| {})
                .is_err()
        );
        assert_eq!(processes.count(), 0);
    }

    #[test]
    fn closing_a_window_ends_only_its_processes() {
        let processes = Processes::default();
        let first = start(&processes, "a", "one", "cat >/dev/null");
        let second = start(&processes, "b", "two", "cat");
        processes.window_closed("one");
        assert!(matches!(next(&first), Event::Exit { .. }));
        processes.send("b", "{}").unwrap();
        assert_eq!(next(&second), Event::Line("{}".into()));
        processes.stop("b").unwrap();
    }

    #[test]
    fn a_closed_pipe_counts_as_ended() {
        let processes = Processes::default();
        let events = start(&processes, "a", "main", "exec 0<&-; echo '{}'; sleep 2");
        assert_eq!(next(&events), Event::Line("{}".into()));
        assert_eq!(processes.send("a", "x"), Err(ENDED.into()));
        processes.stop("a").unwrap();
    }

    #[test]
    fn a_conversation_left_behind_can_be_opened_again() {
        let processes = Processes::default();
        let open = |id| processes.spawn(id, "old", "main", &command("sleep 5"), |_| {});
        open("a").unwrap();
        assert!(open("b").is_err());
        processes.conversation_changed("a", "new").unwrap();
        open("b").unwrap();
        processes.stop_all().unwrap();
    }
}
