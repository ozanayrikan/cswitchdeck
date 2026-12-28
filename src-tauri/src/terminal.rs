//! Shells for the terminal panel.

use std::collections::HashMap;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};

use crate::environment;

struct Terminal {
    /// Label of the window that shows it.
    owner: String,
    master: Box<dyn MasterPty + Send>,
    /// Has its own lock: a write waits while the program in the shell reads
    /// nothing, and the rest must go on meanwhile.
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Default)]
struct Registry {
    open: HashMap<String, Terminal>,
    /// How often the terminals of a window were closed, to end one that was
    /// still starting then.
    closings: HashMap<String, u64>,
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

impl Terminals {
    fn lock(&self) -> MutexGuard<'_, Registry> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Starts the user's shell in `folder`. `on_output` gets None at the end.
    pub fn open(
        &self,
        id: &str,
        owner: &str,
        folder: &Path,
        (cols, rows): (u16, u16),
        mut on_output: impl FnMut(Option<&[u8]>) + Send + 'static,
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
        let mut command = users_shell(std::env::var_os("SHELL"));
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
        let mut child = pair.slave.spawn_command(command).map_err(|e| failed(&e))?;
        // Ours would keep the output open after the shell has ended.
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().map_err(|e| failed(&e))?;
        let mut terminal = Terminal {
            owner: owner.to_owned(),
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
            }
        }

        let (terminals, id) = (self.clone(), id.to_owned());
        std::thread::spawn(move || {
            let mut buffer = [0; 16 * 1024];
            loop {
                match reader.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(length) => on_output(Some(&buffer[..length])),
                    Err(e) if e.kind() == std::io::ErrorKind::Interrupted => {}
                    Err(e) => {
                        eprintln!("cswitchdeck: reading a terminal: {e}");
                        break;
                    }
                }
            }
            terminals.lock().open.remove(&id);
            if let Err(e) = child.wait() {
                eprintln!("cswitchdeck: waiting for a shell: {e}");
            }
            on_output(None);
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

    /// Ends those that match, as closing a terminal window does.
    fn close_where(&self, matches: impl Fn(&str, &Terminal) -> bool) {
        self.lock().open.retain(|id, terminal| {
            let ends = matches(id, terminal);
            // Fails only when the shell has already ended.
            if ends {
                let _ = terminal.killer.kill();
            }
            !ends
        });
    }

    pub fn close(&self, id: &str) {
        self.close_where(|other, _| other == id);
    }

    pub fn close_owned_by(&self, owner: &str) {
        *self.lock().closings.entry(owner.to_owned()).or_default() += 1;
        self.close_where(|_, terminal| terminal.owner == owner);
    }

    pub fn close_all(&self) {
        self.close_where(|_, _| true);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::sync::mpsc::{Receiver, channel};
    use std::time::{Duration, Instant};

    fn open(terminals: &Terminals, folder: &Path) -> Receiver<Option<String>> {
        let (sender, receiver) = channel();
        terminals
            .open("t", "main", folder, (80, 24), move |output| {
                // The test may be over before the shell is.
                let _ = sender.send(output.map(|bytes| String::from_utf8_lossy(bytes).into()));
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

#[cfg(all(test, target_os = "macos"))]
mod shell_tests {
    use std::sync::mpsc;
    use std::time::{Duration, Instant};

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
