//! Shells for the terminal panel, and single commands that show below their message.

use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, mpsc};
use std::time::Duration;
#[cfg(unix)]
use std::time::Instant;

use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};

use serde::Deserialize;

use crate::environment;

/// How long the last output may take after the shell has ended. A program left
/// in the background can keep the terminal open for much longer.
const LAST_OUTPUT: Duration = Duration::from_millis(500);
/// How long a command may take to end after Ctrl+C: servers and databases have
/// things to put in order.
#[cfg(unix)]
const PATIENCE: Duration = Duration::from_secs(10);
/// The same once its terminal is gone, or when the app quits and has to wait for it.
#[cfg(unix)]
const LAST_WORDS: Duration = Duration::from_secs(2);
#[cfg(unix)]
const AT_EXIT: Duration = Duration::from_millis(700);
/// Written right before the command begins. Terminals ignore it.
const READY: &[u8] = b"\x1b]7717;run\x07";

/// Runs `$2` as if it were typed, after what the run before it left in `$1`: its
/// folder and variables, so that `cd` and `source venv/bin/activate` have an
/// effect on the next command. Without job control, everything it starts is in
/// one process group and gets Ctrl+C. What the settings of the shell print is
/// cleared away, and pagers would wait for keys. The bash of macOS
/// says 0 after a syntax error, so what ended well there is looked over. The
/// code is handed on in a subshell, as `exit` itself would write its name.
const RUN: &str = r#"set +m
__run_state=$1 __run_command=$2 __run_here=$PWD
set --
[ -r "$__run_state" ] && . "$__run_state" >/dev/null 2>&1
cd -- "$__run_here"
[ -r "$__run_state.cd" ] && . "$__run_state.cd" >/dev/null 2>&1
export PAGER=cat GIT_PAGER=cat MANPAGER=cat
trap '{ export -p >"$__run_state.$$" && mv -f "$__run_state.$$" "$__run_state" && printf "cd -- %q\n" "$PWD" >"$__run_state.cd"; } 2>/dev/null' EXIT
trap 'exit 130' INT
printf '\033[H\033[2J\033[3J\033]7717;run\007'
eval "$__run_command"
__run_code=$?
if [ "$__run_code" = 0 ] && [ -n "$BASH_VERSION" ] &&
  ! printf '%s\n' "$__run_command" | "$BASH" -O extglob -n 2>/dev/null; then __run_code=2; fi
(exit "$__run_code")"#;

/// A command of a chat.
#[derive(Deserialize)]
pub struct Run {
    pub chat: String,
    pub command: String,
}

pub enum Event<'a> {
    Output(&'a [u8]),
    /// The end, with the exit code when it is known.
    Exit(Option<u32>),
}

/// Holds what one command of a chat leaves for the next. Variables can be
/// secrets, so only the user can read it, and it goes away with the chat.
struct Carried {
    owner: String,
    /// Where the chat was then. When it moves on, so do its commands.
    chat_folder: PathBuf,
    folder: PathBuf,
}

impl Carried {
    fn new(owner: &str, chat_folder: &Path) -> std::io::Result<Self> {
        let folder = std::env::temp_dir().join(format!("cswitchdeck-{}", uuid::Uuid::new_v4()));
        #[cfg_attr(not(unix), allow(unused_mut, reason = "only changed on Unix"))]
        let mut builder = std::fs::DirBuilder::new();
        #[cfg(unix)]
        std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
        builder.create(&folder)?;
        Ok(Self {
            owner: owner.to_owned(),
            chat_folder: chat_folder.to_owned(),
            folder,
        })
    }
}

impl Drop for Carried {
    fn drop(&mut self) {
        // A shell that ends right now may add a file meanwhile.
        for _ in 0..3 {
            match std::fs::remove_dir_all(&self.folder) {
                Ok(()) => return,
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => return,
                Err(e) => eprintln!("cswitchdeck: {}: {e}", self.folder.display()),
            }
        }
    }
}

struct Terminal {
    /// Label of the window that shows it.
    owner: String,
    /// The chat whose command it runs; none for a shell to type in.
    chat: Option<String>,
    #[cfg(unix)]
    process: Option<u32>,
    /// What the user started runs by now, not only the settings of the shell.
    #[cfg(unix)]
    ready: Arc<AtomicBool>,
    master: Box<dyn MasterPty + Send>,
    /// Has its own lock: a write waits while the program in the shell reads
    /// nothing, and the rest must go on meanwhile.
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[cfg(unix)]
impl Terminal {
    /// Of the shell, which can end before what it started does, and of the program in front.
    fn groups(&self) -> Vec<u32> {
        let front = self.master.process_group_leader();
        let front = front.and_then(|group| u32::try_from(group).ok());
        let mut groups: Vec<u32> = self.process.into_iter().chain(front).collect();
        groups.retain(|group| *group > 1);
        groups.dedup();
        groups
    }
}

#[derive(Default)]
struct Registry {
    open: HashMap<String, Terminal>,
    /// How often the terminals of a window were closed, to end one that was
    /// still starting then.
    closings: HashMap<String, u64>,
    /// By chat.
    carried: HashMap<String, Carried>,
}

#[derive(Clone, Default)]
pub struct Terminals(Arc<Mutex<Registry>>);

const fn size(cols: u16, rows: u16) -> PtySize {
    PtySize {
        rows,
        cols,
        pixel_width: 0,
        pixel_height: 0,
    }
}

/// The usual shell of the user. zsh takes `#` for a part of the command unless
/// told otherwise, and commands to run here often come with comments.
fn users_shell(shell: Option<OsString>) -> CommandBuilder {
    match shell {
        Some(shell) if Path::new(&shell).file_name() == Some("zsh".as_ref()) => {
            let mut command = CommandBuilder::new(shell);
            command.args(["-l", "-o", "interactive_comments"]);
            command
        }
        _ => CommandBuilder::new_default_prog(),
    }
}

/// `run` in the user's shell with their settings, as aliases and tools such as
/// nvm come from there. Shells of another kind do not carry anything over.
fn shell_for(run: &Run, shell: Option<OsString>, carried: &Path) -> CommandBuilder {
    let shell = shell.unwrap_or_else(|| "/bin/sh".into());
    let name = Path::new(&shell)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    let options: &[&str] = match name.as_str() {
        "zsh" => &["-l", "-i", "-o", "interactive_comments", "-c", RUN],
        "bash" => &["-l", "-i", "-c", RUN],
        "fish" => &["-l", "-i", "-c"],
        _ => &["-c"],
    };
    let known = matches!(name.as_str(), "zsh" | "bash");
    let mut command = CommandBuilder::new(if known || name == "fish" {
        shell
    } else {
        "/bin/sh".into()
    });
    command.args(options);
    if known {
        command.arg(name);
        command.arg(carried.join("state"));
    }
    command.arg(&run.command);
    for pager in ["PAGER", "GIT_PAGER", "MANPAGER"] {
        command.env(pager, "cat");
    }
    command
}

/// Looks until `patience` is over whether all of `groups` have ended.
#[cfg(unix)]
fn gone_within(groups: &[u32], patience: Duration) -> bool {
    let end = Instant::now() + patience;
    loop {
        if !signal(groups, "0") {
            return true;
        }
        if Instant::now() >= end {
            return false;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
}

#[cfg(unix)]
fn kill_after(groups: &[u32], patience: Duration) {
    if !gone_within(groups, patience) {
        signal(groups, "KILL");
    }
}

/// Sends `signal` to all of `groups`; "0" only looks. Tells whether anyone got it.
#[cfg(unix)]
fn signal(groups: &[u32], signal: &str) -> bool {
    let sent = std::process::Command::new("/bin/kill")
        .args(["-s", signal, "--"])
        .args(groups.iter().map(|group| format!("-{group}")))
        // A group that is gone already is what we want.
        .stderr(std::process::Stdio::null())
        .status();
    match sent {
        Ok(status) => status.success(),
        Err(e) => {
            eprintln!("cswitchdeck: stopping a command: {e}");
            false
        }
    }
}

impl Terminals {
    fn lock(&self) -> MutexGuard<'_, Registry> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The folder with what the last command of `chat` left.
    fn carried(&self, chat: &str, owner: &str, chat_folder: &Path) -> std::io::Result<PathBuf> {
        let mut registry = self.lock();
        if let Some(carried) = registry.carried.get_mut(chat) {
            if carried.chat_folder != chat_folder {
                match std::fs::remove_file(carried.folder.join("state.cd")) {
                    Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e),
                    _ => carried.chat_folder = chat_folder.to_owned(),
                }
            }
            return Ok(carried.folder.clone());
        }
        let carried = Carried::new(owner, chat_folder)?;
        let folder = carried.folder.clone();
        registry.carried.insert(chat.to_owned(), carried);
        Ok(folder)
    }

    /// Starts the user's shell in `folder`, to type in or for a single `run`.
    pub fn open(
        &self,
        id: &str,
        owner: &str,
        folder: &Path,
        (cols, rows): (u16, u16),
        run: Option<&Run>,
        on_event: impl FnMut(Event<'_>) + Send + 'static,
    ) -> Result<(), String> {
        let failed = |e: &dyn std::fmt::Display| format!("Terminal açılamadı: {e}");
        if !folder.is_dir() {
            return Err(format!("Klasör bulunamadı: {}", folder.display()));
        }
        let closings = |registry: &Registry| registry.closings.get(owner).copied();
        let before = closings(&self.lock());
        let pair = native_pty_system()
            .openpty(size(cols, rows))
            .map_err(|e| failed(&e))?;
        let shell = std::env::var_os("SHELL");
        let mut command = match run {
            None => users_shell(shell),
            Some(_) if cfg!(windows) => return Err(failed(&"Windows")),
            Some(run) => {
                let carried = self
                    .carried(&run.chat, owner, folder)
                    .map_err(|e| failed(&e))?;
                shell_for(run, shell, &carried)
            }
        };
        command.cwd(folder);
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        // Apps opened from Finder have no locale, which breaks non-English text.
        if cfg!(target_os = "macos")
            && std::env::var_os("LANG").is_none()
            && std::env::var_os("LC_ALL").is_none()
        {
            command.env("LC_CTYPE", "UTF-8");
        }
        for name in environment::NESTED_SESSION_VARS {
            command.env_remove(name);
        }
        // Other shells than these do not tell when they are ready.
        let ready = Arc::new(AtomicBool::new(
            !command.get_argv().iter().any(|part| part == RUN),
        ));
        let mut child = pair.slave.spawn_command(command).map_err(|e| failed(&e))?;
        // Ours would keep the output open after the shell has ended.
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|e| failed(&e))?;
        let mut terminal = Terminal {
            owner: owner.to_owned(),
            chat: run.map(|run| run.chat.clone()),
            #[cfg(unix)]
            process: child.process_id(),
            #[cfg(unix)]
            ready: ready.clone(),
            writer: Arc::new(Mutex::new(
                pair.master.take_writer().map_err(|e| failed(&e))?,
            )),
            master: pair.master,
            killer: child.clone_killer(),
        };
        {
            let mut registry = self.lock();
            if closings(&registry) == before {
                registry.open.insert(id.to_owned(), terminal);
            } else {
                // Fails only when the shell has already ended.
                let _ = terminal.killer.kill();
                if let Some(run) = run {
                    registry.carried.remove(&run.chat);
                }
            }
        }

        // Empty once the end was told; nothing comes after that.
        let on_event = Arc::new(Mutex::new(Some(on_event)));
        let listener = on_event.clone();
        let (finished, all_read) = mpsc::channel::<()>();
        std::thread::spawn(move || {
            // Dropped at the end, which tells the one that waits for it.
            let _finished = finished;
            let mut buffer = [0; 16 * 1024];
            // It can arrive in two parts.
            let mut start = Vec::new();
            loop {
                match reader.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(length) => {
                        if !ready.load(Ordering::Acquire) {
                            start.extend_from_slice(&buffer[..length]);
                            if start.windows(READY.len()).any(|part| part == READY) {
                                ready.store(true, Ordering::Release);
                            }
                            start.drain(..start.len().saturating_sub(READY.len()));
                        }
                        let mut listener = listener.lock().unwrap_or_else(PoisonError::into_inner);
                        match listener.as_mut() {
                            Some(tell) => tell(Event::Output(&buffer[..length])),
                            None => break,
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                    Err(e) => {
                        eprintln!("cswitchdeck: reading a terminal: {e}");
                        break;
                    }
                }
            }
        });
        let (terminals, id) = (self.clone(), id.to_owned());
        std::thread::spawn(move || {
            let code = match child.wait() {
                Ok(status) => Some(status.exit_code()),
                Err(e) => {
                    eprintln!("cswitchdeck: waiting for a shell: {e}");
                    None
                }
            };
            // Both ways to return mean that there is nothing more to wait for.
            let _ = all_read.recv_timeout(LAST_OUTPUT);
            terminals.lock().open.remove(&id);
            let last = on_event
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .take();
            if let Some(mut tell) = last {
                tell(Event::Exit(code));
            }
        });
        Ok(())
    }

    fn with<T>(
        &self,
        id: &str,
        work: impl FnOnce(&mut Terminal) -> Result<T, String>,
    ) -> Result<T, String> {
        work(self.lock().open.get_mut(id).ok_or("Terminal kapanmış.")?)
    }

    pub fn write(&self, id: &str, text: &str) -> Result<(), String> {
        let writer = self.with(id, |terminal| Ok(terminal.writer.clone()))?;
        let mut writer = writer.lock().unwrap_or_else(PoisonError::into_inner);
        writer
            .write_all(text.as_bytes())
            .and_then(|()| writer.flush())
            .map_err(|e| format!("Terminale yazılamadı: {e}"))
    }

    pub fn resize(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        self.with(id, |terminal| {
            terminal
                .master
                .resize(size(cols, rows))
                .map_err(|e| format!("Terminal boyutu değişmedi: {e}"))
        })
    }

    /// Stops a command as Ctrl+C does, and without asking if that has no effect
    /// for long or with `force`. Returns when all that it started has ended or
    /// nothing more can be done.
    #[cfg(unix)]
    pub fn stop(&self, id: &str, force: bool) {
        self.stop_within(id, if force { Duration::ZERO } else { PATIENCE });
    }

    #[cfg(unix)]
    fn stop_within(&self, id: &str, patience: Duration) {
        let found = self.with(id, |terminal| {
            Ok((terminal.groups(), terminal.ready.load(Ordering::Acquire)))
        });
        // Otherwise it has already ended.
        let Ok((groups, ready)) = found else { return };
        // While the shell reads its settings, Ctrl+C would only end those and the command would follow.
        if !ready || patience.is_zero() {
            signal(&groups, "KILL");
            return;
        }
        let (terminals, typed) = (self.clone(), id.to_owned());
        // Waits for as long as the program reads nothing.
        std::thread::spawn(move || {
            // Fails only when it has already ended.
            let _ = terminals.write(&typed, "\x03");
        });
        if !gone_within(&groups, patience) {
            signal(&groups, "HUP");
            kill_after(&groups, LAST_WORDS);
        }
    }

    #[cfg(not(unix))]
    pub fn stop(&self, id: &str, _force: bool) {
        self.close(id);
    }

    /// Ends the commands of a chat and forgets what they left.
    pub fn close_runs(&self, chat: &str) {
        self.close_where(|_, terminal| terminal.chat.as_deref() == Some(chat));
        self.lock().carried.remove(chat);
    }

    /// Ends those that match, as closing a terminal window does. Returns the
    /// process groups of the commands among them, which may take no notice.
    fn hang_up(&self, matches: impl Fn(&str, &Terminal) -> bool) -> Vec<u32> {
        #[cfg_attr(not(unix), allow(unused_mut, reason = "only changed on Unix"))]
        let mut groups = Vec::new();
        self.lock().open.retain(|id, terminal| {
            let ends = matches(id, terminal);
            if ends {
                #[cfg(unix)]
                if terminal.chat.is_some() {
                    groups.extend(terminal.groups());
                }
                // Fails only when the shell has already ended.
                let _ = terminal.killer.kill();
            }
            !ends
        });
        #[cfg(unix)]
        if !groups.is_empty() {
            signal(&groups, "HUP");
        }
        groups
    }

    /// Nobody could stop a command any more once its chat is closed, so none stays.
    fn close_where(&self, matches: impl Fn(&str, &Terminal) -> bool) {
        let groups = self.hang_up(matches);
        #[cfg(unix)]
        if !groups.is_empty() {
            std::thread::spawn(move || kill_after(&groups, LAST_WORDS));
        }
        #[cfg(not(unix))]
        let _ = groups;
    }

    pub fn close(&self, id: &str) {
        self.close_where(|other, _| other == id);
    }

    pub fn close_owned_by(&self, owner: &str) {
        *self.lock().closings.entry(owner.to_owned()).or_default() += 1;
        self.close_where(|_, terminal| terminal.owner == owner);
        self.lock()
            .carried
            .retain(|_, carried| carried.owner != owner);
    }

    pub fn close_all(&self) {
        let groups = self.hang_up(|_, _| true);
        // Nothing goes on after this, so it cannot be left to a thread.
        #[cfg(unix)]
        if !groups.is_empty() {
            kill_after(&groups, AT_EXIT);
        }
        #[cfg(not(unix))]
        let _ = groups;
        self.lock().carried.clear();
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::sync::mpsc::{Receiver, channel};

    fn open(terminals: &Terminals, folder: &Path) -> Receiver<Option<String>> {
        let (sender, receiver) = channel();
        terminals
            .open("t", "main", folder, (80, 24), None, move |event| {
                // The test may be over before the shell is.
                let _ = sender.send(match event {
                    Event::Output(bytes) => Some(String::from_utf8_lossy(bytes).into()),
                    Event::Exit(_) => None,
                });
            })
            .unwrap();
        receiver
    }

    fn wait_for(receiver: &Receiver<Option<String>>, seen: &mut String, text: &str) {
        let deadline = Instant::now() + Duration::from_secs(20);
        while !seen.contains(text) {
            let rest = deadline.saturating_duration_since(Instant::now());
            match receiver.recv_timeout(rest) {
                Ok(Some(more)) => seen.push_str(&more),
                other => panic!("no {text:?} in {seen:?}, then {other:?}"),
            }
        }
    }

    #[test]
    fn runs_what_is_typed_in_the_folder_and_ends() {
        let folder = tempfile::tempdir().unwrap();
        std::fs::write(folder.path().join("isaret-dosyasi"), "").unwrap();
        let terminals = Terminals::default();
        let output = open(&terminals, folder.path());
        terminals.write("t", "ls; echo $((40+2))son\r").unwrap();
        let mut seen = String::new();
        wait_for(&output, &mut seen, "isaret-dosyasi");
        wait_for(&output, &mut seen, "42son");
        terminals.resize("t", 100, 30).unwrap();
        terminals.close_owned_by("other");
        assert!(terminals.write("t", "").is_ok());
        terminals.close_owned_by("main");
        assert!(terminals.write("t", "").is_err());
        let deadline = Instant::now() + Duration::from_secs(10);
        while output
            .recv_timeout(Duration::from_secs(10))
            .unwrap()
            .is_some()
        {
            assert!(Instant::now() < deadline);
        }
    }

    #[test]
    fn a_program_that_reads_nothing_holds_up_only_itself() {
        let folder = tempfile::tempdir().unwrap();
        let terminals = Terminals::default();
        let output = open(&terminals, folder.path());
        let mut seen = String::new();
        terminals
            .write("t", "stty raw; echo $((40+2))son; exec sleep 600\r")
            .unwrap();
        wait_for(&output, &mut seen, "42son");
        let writing = terminals.clone();
        std::thread::spawn(move || writing.write("t", &"x".repeat(1_000_000)));
        std::thread::sleep(Duration::from_millis(500));

        let (done, finished) = channel();
        std::thread::spawn(move || {
            let resized = terminals.resize("t", 90, 20);
            terminals.close("t");
            done.send(resized).unwrap();
        });
        let resized = finished.recv_timeout(Duration::from_secs(5));
        assert_eq!(resized, Ok(Ok(())));
    }
}

#[cfg(all(test, unix))]
mod run_tests {
    use std::process::Command;

    use super::*;

    enum Seen {
        Output(String),
        Exit(Option<u32>),
    }

    struct Bench {
        terminals: Terminals,
        folder: tempfile::TempDir,
    }

    impl Bench {
        fn new() -> Self {
            Self {
                terminals: Terminals::default(),
                folder: tempfile::tempdir().unwrap(),
            }
        }

        fn start(&self, id: &str, command: &str) -> mpsc::Receiver<Seen> {
            let run = Run {
                chat: "chat".into(),
                command: command.into(),
            };
            let (sender, receiver) = mpsc::channel();
            self.terminals
                .open(
                    id,
                    "main",
                    self.folder.path(),
                    (80, 24),
                    Some(&run),
                    move |event| {
                        // The test may be over before the command is.
                        let _ = sender.send(match event {
                            Event::Output(bytes) => {
                                Seen::Output(String::from_utf8_lossy(bytes).into())
                            }
                            Event::Exit(code) => Seen::Exit(code),
                        });
                    },
                )
                .unwrap();
            receiver
        }

        fn run(&self, command: &str) -> (String, Option<u32>) {
            finish(&self.start("t", command))
        }
    }

    impl Drop for Bench {
        /// The variables of whoever runs this must not stay behind.
        fn drop(&mut self) {
            self.terminals.close_all();
        }
    }

    const LIMIT: Duration = Duration::from_secs(20);

    /// What it wrote after the screen was cleared, and its exit code.
    fn finish(events: &mpsc::Receiver<Seen>) -> (String, Option<u32>) {
        let mut text = String::new();
        loop {
            match events.recv_timeout(LIMIT).expect("the command goes on") {
                Seen::Output(more) => text.push_str(&more),
                Seen::Exit(code) => {
                    let own = text.rsplit("run\x07").next().unwrap_or_default();
                    return (own.replace("\r\n", "\n"), code);
                }
            }
        }
    }

    fn wait_for(events: &mpsc::Receiver<Seen>, wanted: &str) -> String {
        let mut text = String::new();
        while !text.contains(wanted) {
            match events
                .recv_timeout(LIMIT)
                .expect("the command says nothing")
            {
                Seen::Output(more) => text.push_str(&more),
                Seen::Exit(code) => panic!("ended with {code:?} after {text:?}"),
            }
        }
        text
    }

    fn runs(process: &str) -> bool {
        Command::new("/bin/kill")
            .args(["-0", process])
            .stderr(std::process::Stdio::null())
            .status()
            .unwrap()
            .success()
    }

    fn assert_gone(process: &str) {
        let end = Instant::now() + Duration::from_secs(5);
        while runs(process) {
            assert!(Instant::now() < end, "it still runs");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// A command that starts another one, which ignores all that can be ignored.
    const STUBBORN: &str =
        "sh -c 'trap \"\" INT HUP TERM; echo pid=$$.; while :; do sleep 1; done'";

    fn process_in(text: &str) -> String {
        let start = text.rfind("pid=").unwrap() + 4;
        text[start..].split('.').next().unwrap().to_owned()
    }

    #[test]
    fn tells_the_exit_code() {
        let bench = Bench::new();
        assert_eq!(bench.run("echo a"), ("a\n".into(), Some(0)));
        assert_eq!(bench.run("echo b; exit 3").1, Some(3));
        assert_eq!(bench.run("false").1, Some(1));
        assert_ne!(bench.run("if then").1, Some(0));
        assert_eq!(bench.run("true # don't").1, Some(0));
    }

    #[test]
    fn runs_several_lines_with_quotes_and_comments() {
        let (text, code) = Bench::new().run("# don't stop\necho \"a 'b'\" # more\necho 'c\nd'");
        assert_eq!((text.as_str(), code), ("a 'b'\nc\nd\n", Some(0)));
    }

    #[test]
    fn the_next_command_starts_where_the_last_one_ended() {
        let bench = Bench::new();
        std::fs::create_dir(bench.folder.path().join("it's in")).unwrap();
        assert_eq!(
            bench
                .run("cd \"it's in\"; export CARRIED=\"a 'b'\nc\"; false")
                .1,
            Some(1)
        );
        let (text, _) = bench.run("basename \"$PWD\"; echo \"$CARRIED\"");
        assert_eq!(text, "it's in\na 'b'\nc\n");

        let folder = bench
            .terminals
            .carried("chat", "main", bench.folder.path())
            .unwrap();
        let mode = std::os::unix::fs::PermissionsExt::mode(
            &std::fs::metadata(&folder).unwrap().permissions(),
        );
        assert_eq!(mode & 0o777, 0o700);
        bench.terminals.close_runs("chat");
        assert!(!folder.exists());
        assert_eq!(bench.run("echo \"[$CARRIED]\"").0, "[]\n");
    }

    #[test]
    fn what_stays_in_the_background_does_not_delay_the_end() {
        let bench = Bench::new();
        let start = Instant::now();
        let (text, code) = bench.run("sh -c 'trap \"\" HUP; echo pid=$$.; sleep 8' & sleep 1");
        let took = start.elapsed();
        assert_eq!(code, Some(0));
        assert!(took < Duration::from_secs(7), "{took:?}");
        // Ours, so it does not outlive the test.
        Command::new("/bin/kill")
            .args(["-s", "KILL", &process_in(&text)])
            .status()
            .unwrap();
    }

    #[test]
    fn stops_as_ctrl_c_does() {
        let bench = Bench::new();
        let events = bench.start("t", "echo started; sleep 600; echo went on");
        wait_for(&events, "started");
        // The shell puts off what comes before the program is in front.
        std::thread::sleep(Duration::from_millis(300));
        let start = Instant::now();
        bench.terminals.stop("t", false);
        let (text, code) = finish(&events);
        let took = start.elapsed();
        assert!(
            took < PATIENCE,
            "it had to be forced: {took:?} {text:?} {code:?}"
        );
        assert!(!text.contains("went on"), "{text}");
        assert_ne!(code, Some(0));
    }

    #[test]
    fn stops_what_does_not_want_to() {
        let bench = Bench::new();
        let events = bench.start("t", STUBBORN);
        let process = process_in(&wait_for(&events, ".\r\n"));
        assert!(runs(&process));
        bench.terminals.stop_within("t", Duration::from_millis(300));
        finish(&events);
        assert!(!runs(&process));

        let events = bench.start("t", STUBBORN);
        let process = process_in(&wait_for(&events, ".\r\n"));
        let start = Instant::now();
        bench.terminals.stop("t", true);
        finish(&events);
        assert!(start.elapsed() < Duration::from_secs(2));
        assert_gone(&process);
    }

    #[test]
    fn a_stop_while_the_shell_starts_keeps_the_command_from_running() {
        let bench = Bench::new();
        let events = bench.start("t", "touch ran");
        bench.terminals.stop("t", false);
        finish(&events);
        assert!(!bench.folder.path().join("ran").exists());
    }

    #[test]
    fn nothing_outlives_its_chat_or_the_app() {
        let bench = Bench::new();
        let closings: [fn(&Terminals); 3] = [
            |all| all.close_runs("chat"),
            |all| all.close_owned_by("main"),
            Terminals::close_all,
        ];
        for close in closings {
            let events = bench.start("t", STUBBORN);
            let process = process_in(&wait_for(&events, ".\r\n"));
            close(&bench.terminals);
            assert_gone(&process);
            assert!(bench.terminals.lock().carried.is_empty());
        }
    }

    #[test]
    fn follows_the_chat_to_another_folder() {
        let bench = Bench::new();
        assert_eq!(bench.run("export CARRIED=1; cd /usr").1, Some(0));
        assert_eq!(bench.run("pwd").0, "/usr\n");
        let folder = bench
            .terminals
            .carried("chat", "main", Path::new("/elsewhere"))
            .unwrap();
        assert!(!folder.join("state.cd").exists());
        let (text, _) = bench.run("pwd -P; echo $CARRIED");
        let here = bench.folder.path().canonicalize().unwrap();
        assert_eq!(text, format!("{}\n1\n", here.display()));
    }

    #[test]
    fn ends_with_its_chat() {
        let bench = Bench::new();
        let events = bench.start("t", "sh -c 'echo pid=$$.; exec sleep 600'");
        let process = process_in(&wait_for(&events, ".\r\n"));
        bench.terminals.close_runs("other");
        assert!(runs(&process));
        bench.terminals.close_runs("chat");
        finish(&events);
        assert_gone(&process);
    }

    #[test]
    fn works_in_each_shell() {
        for shell in ["/bin/bash", "/bin/zsh", "/bin/sh"] {
            if !Path::new(shell).exists() {
                continue;
            }
            let carried = Carried::new("main", Path::new("/")).unwrap();
            for (command, wanted) in [("cd /usr; echo a # b", "a\n"), ("pwd", "/usr\n")] {
                let run = Run {
                    chat: String::new(),
                    command: command.into(),
                };
                let built = shell_for(&run, Some(shell.into()), &carried.folder);
                let output = Command::new(&built.get_argv()[0])
                    .args(&built.get_argv()[1..])
                    .env("HOME", &carried.folder)
                    .current_dir("/")
                    .output()
                    .unwrap();
                let text = String::from_utf8_lossy(&output.stdout).into_owned();
                let own = text.rsplit("run\x07").next().unwrap();
                // Plain shells do not take the folder along.
                let wanted = match (shell, command) {
                    ("/bin/sh", "pwd") => "/\n",
                    _ => wanted,
                };
                assert_eq!(own, wanted, "{shell}: {command}");
            }
        }
    }
}

#[cfg(all(test, target_os = "macos"))]
mod shell_tests {
    use std::sync::mpsc;

    use super::*;

    #[test]
    fn zsh_skips_comments() {
        let pair = native_pty_system().openpty(size(80, 24)).unwrap();
        let mut command = users_shell(Some("/bin/zsh".into()));
        // Not the settings of whoever runs this.
        command.env("ZDOTDIR", "/var/empty");
        let mut child = pair.slave.spawn_command(command).unwrap();
        let mut reader = pair.master.try_clone_reader().unwrap();
        let (sender, output) = mpsc::channel();
        std::thread::spawn(move || {
            let mut buffer = [0; 4096];
            while let Ok(length @ 1..) = reader.read(&mut buffer) {
                if sender.send(buffer[..length].to_vec()).is_err() {
                    break;
                }
            }
        });
        let mut writer = pair.master.take_writer().unwrap();
        writer
            .write_all(b"# don't stop\recho a$((40 + 2)) # more\r")
            .unwrap();
        let (mut text, end) = (String::new(), Instant::now() + Duration::from_secs(10));
        while !text.contains("a42") && Instant::now() < end {
            if let Ok(bytes) = output.recv_timeout(Duration::from_millis(200)) {
                text.push_str(&String::from_utf8_lossy(&bytes));
            }
        }
        child.kill().unwrap();
        child.wait().unwrap();
        assert!(text.contains("a42"), "{text}");
        assert!(!text.contains("a42 #"), "{text}");
    }
}
