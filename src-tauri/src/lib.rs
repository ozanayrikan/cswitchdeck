mod accounts;
mod autoswitch;
mod browser;
mod conversation;
mod environment;
mod files;
mod git;
mod kinds;
mod launch;
mod notification;
#[cfg(target_os = "macos")]
mod notification_center;
mod pictures;
mod process;
mod search;
mod sessions;
mod terminal;
mod tools;
mod trust;
mod updates;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde::Deserialize;
use serde_json::{Value, json};
use tauri::ipc::{Channel, InvokeResponseBody, Response};
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::{
    AppHandle, Emitter, Manager, RunEvent, State, UserAttentionType, WebviewUrl,
    WebviewWindowBuilder, Window, WindowEvent,
};

use autoswitch::AutoSwitch;
use launch::{AccountMode, SessionStart};
use process::{Event, Processes};
use terminal::{Run, Terminals};
use updates::{Progress, Updates};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct StartRequest {
    cwd: PathBuf,
    mode: AccountMode,
    /// Conversation to continue; a new one is started without it.
    resume: Option<String>,
    allow_account_switch: bool,
    /// The last message that stays of the conversation to continue.
    up_to: Option<String>,
    worktree: bool,
    model: Option<String>,
}

/// Runs work that may wait on a process or a disk away from the threads that
/// serve commands; otherwise one stuck call could stop typing everywhere.
async fn blocking<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|e| format!("İşlem tamamlanamadı: {e}"))?
}

#[tauri::command]
async fn list_accounts() -> Result<Vec<accounts::Account>, String> {
    blocking(accounts::list).await
}

#[tauri::command]
async fn switch_account(number: u32) -> Result<(), String> {
    blocking(move || accounts::switch_to(number)).await
}

#[tauri::command]
async fn change_account(number: u32, change: accounts::Change) -> Result<(), String> {
    blocking(move || accounts::change(number, change)).await
}

/// When automatic switching switches, as `cswap` has it.
#[tauri::command]
async fn switch_rules() -> Result<HashMap<String, Value>, String> {
    blocking(accounts::rules).await
}

#[tauri::command]
async fn set_switch_rule(key: String, value: Option<String>) -> Result<(), String> {
    blocking(move || accounts::set_rule(&key, value.as_deref())).await
}

/// The programs that CSwitchDeck needs, installed or not.
#[tauri::command]
async fn list_tools() -> Result<Vec<tools::Tool>, String> {
    blocking(tools::list).await
}

/// Outcomes arrive in every window as `auto-switch` events.
#[tauri::command]
fn set_auto_switch(auto: State<'_, AutoSwitch>, on: bool) -> Result<(), String> {
    auto.set(on)
}

#[tauri::command]
async fn list_sessions() -> Result<Vec<sessions::Session>, String> {
    blocking(|| sessions::list(&sessions::projects_dir()?)).await
}

/// Language or framework of each folder that has a recognisable one.
#[tauri::command]
async fn project_kinds(paths: Vec<PathBuf>) -> Result<HashMap<PathBuf, &'static str>, String> {
    blocking(move || {
        Ok(paths
            .into_iter()
            .filter_map(|path| kinds::detect(&path).map(|kind| (path, kind)))
            .collect())
    })
    .await
}

#[tauri::command]
async fn search_messages(
    index: State<'_, Arc<search::Index>>,
    query: String,
    projects: Vec<String>,
    sessions: Vec<String>,
) -> Result<Vec<search::Hit>, String> {
    let index = Arc::clone(&index);
    let scope = search::Scope { projects, sessions };
    blocking(move || index.search(&sessions::projects_dir()?, &query, &scope)).await
}

/// Conversations in which a turn is going on, also outside the app.
#[tauri::command]
async fn working_sessions() -> Result<Vec<String>, String> {
    blocking(|| {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default();
        let now = now.as_millis().try_into().unwrap_or(u64::MAX);
        sessions::working(&sessions::projects_dir()?, now)
    })
    .await
}

#[tauri::command]
async fn read_conversation(id: String, from: Option<u64>) -> Result<conversation::Part, String> {
    blocking(move || conversation::read(&sessions::projects_dir()?, &id, from)).await
}

#[tauri::command]
async fn rewind_points(id: String) -> Result<Vec<conversation::RewindPoint>, String> {
    blocking(move || conversation::rewind_points(&sessions::projects_dir()?, &id)).await
}

#[tauri::command]
async fn is_trusted(folder: PathBuf) -> Result<bool, String> {
    blocking(move || trust::is_trusted(&folder)).await
}

/// Returns a key for the process, which the commands below take as `id`. Claude Code's events arrive unchanged, and the end
/// of the process as an event of type `process_exit`.
#[tauri::command]
async fn start_session(
    window: Window,
    processes: State<'_, Processes>,
    request: StartRequest,
    events: Channel<InvokeResponseBody>,
) -> Result<String, String> {
    let processes = processes.inner().clone();
    blocking(move || start(&window, &processes, request, events)).await
}

fn start(
    window: &Window,
    processes: &Processes,
    request: StartRequest,
    events: Channel<InvokeResponseBody>,
) -> Result<String, String> {
    if !request.cwd.is_dir() {
        return Err(format!("Klasör bulunamadı: {}", request.cwd.display()));
    }
    let start = match request.resume {
        Some(id) => SessionStart::Resume {
            id,
            allow_account_switch: request.allow_account_switch,
            up_to: request.up_to,
        },
        None => SessionStart::New {
            id: uuid::Uuid::new_v4().to_string(),
            worktree: request.worktree,
            model: request.model,
        },
    };
    let (SessionStart::New { id, .. } | SessionStart::Resume { id, .. }) = &start;
    let spec = launch::build(request.mode, &start);
    let path = environment::search_path()?;
    let command = process::Command {
        program: launch::find_program(spec.program, &path)?,
        args: spec.args,
        cwd: request.cwd,
        path,
    };
    let key = uuid::Uuid::new_v4().to_string();
    processes.spawn(&key, id, window.label(), &command, move |event| {
        let json = match event {
            Event::Line(line) => line,
            Event::Exit { code, stderr } => {
                json!({"type": "process_exit", "code": code, "stderr": stderr}).to_string()
            }
        };
        // Fails only when the window is gone, which also ends the process.
        let _ = events.send(InvokeResponseBody::Json(json));
    })?;
    Ok(key)
}

#[tauri::command]
async fn send_to_session(
    processes: State<'_, Processes>,
    id: String,
    message: Value,
) -> Result<(), String> {
    let processes = processes.inner().clone();
    blocking(move || processes.send(&id, &message.to_string())).await
}

/// The process moved on to another conversation, as after `/clear`.
#[tauri::command]
fn conversation_changed(
    processes: State<'_, Processes>,
    id: String,
    conversation: String,
) -> Result<(), String> {
    processes.conversation_changed(&id, &conversation)
}

#[tauri::command]
async fn stop_session(processes: State<'_, Processes>, id: String) -> Result<(), String> {
    let processes = processes.inner().clone();
    blocking(move || processes.stop(&id)).await
}

/// Opens a web link in Chrome, or in the default browser.
#[tauri::command]
async fn open_link(url: String, chrome: bool) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("Yalnızca web bağlantıları açılabilir.".into());
    }
    // Where Chrome is not installed, the system's own choice comes last.
    let mut programs: Vec<(PathBuf, &[&str])> = Vec::new();
    if cfg!(target_os = "macos") {
        programs.push(("open".into(), &["-a", "Google Chrome"]));
        programs.push(("open".into(), &[]));
    } else if cfg!(windows) {
        for folder in ["ProgramFiles", "ProgramFiles(x86)", "LocalAppData"] {
            if let Some(folder) = std::env::var_os(folder) {
                let chrome = Path::new(&folder).join(r"Google\Chrome\Application\chrome.exe");
                programs.push((chrome, &[]));
            }
        }
        programs.push(("rundll32".into(), &["url.dll,FileProtocolHandler"]));
    } else {
        programs.push(("google-chrome".into(), &[]));
        programs.push(("xdg-open".into(), &[]));
    }
    blocking(move || {
        let mut problem = String::new();
        for (program, args) in &programs[if chrome { 0 } else { programs.len() - 1 }..] {
            let mut command = std::process::Command::new(program);
            command.args(*args).arg(&url);
            // There, the command can be the browser itself, which goes on for hours.
            if !cfg!(target_os = "macos") {
                match command.spawn() {
                    Ok(mut child) => {
                        std::thread::spawn(move || child.wait());
                        return Ok(());
                    }
                    Err(e) => problem = e.to_string(),
                }
                continue;
            }
            match command.status() {
                Ok(status) if status.success() => return Ok(()),
                Ok(status) => problem = status.to_string(),
                Err(e) => problem = e.to_string(),
            }
        }
        Err(format!("Bağlantı açılamadı: {problem}"))
    })
    .await
}

/// Chats with a message that is not sent yet, by the window that has them.
#[derive(Default)]
struct Waiting(std::sync::Mutex<std::collections::HashMap<String, String>>);

impl Waiting {
    fn chats(&self) -> std::sync::MutexGuard<'_, std::collections::HashMap<String, String>> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn set(&self, id: String, window: &str, waits: bool) {
        if waits {
            self.chats().insert(id, window.to_owned());
        } else {
            self.chats().remove(&id);
        }
    }

    fn forget(&self, window: &str) {
        self.chats().retain(|_, owner| owner != window);
    }

    fn count(&self) -> usize {
        self.chats().len()
    }
}

#[tauri::command]
fn chat_waits(window: Window, waiting: State<'_, Waiting>, id: String, waits: bool) {
    waiting.set(id, window.label(), waits);
}

/// The menu and the question at the end in the language of the page, which has
/// the translations; by the text in the code.
#[derive(Default)]
struct Texts(std::sync::Mutex<HashMap<String, String>>);

impl Texts {
    #[cfg(target_os = "macos")]
    fn get(&self, text: &str) -> String {
        let texts = self
            .0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        texts.get(text).map_or(text, String::as_str).to_owned()
    }
}

#[tauri::command]
fn set_texts(
    app: AppHandle,
    texts: State<'_, Texts>,
    translated: HashMap<String, String>,
) -> Result<(), String> {
    *texts
        .0
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = translated;
    #[cfg(target_os = "macos")]
    install_menu(&app).map_err(|e| format!("Menü değişmedi: {e}"))?;
    #[cfg(not(target_os = "macos"))]
    let _ = app;
    Ok(())
}

/// Brings the window with the chat to the front and has it open the chat.
#[cfg(target_os = "macos")]
fn open_notified(app: &AppHandle, id: &str) -> Result<(), String> {
    let Some(notification::Target { window, chat }) = notification::Target::from_id(id) else {
        return Ok(());
    };
    // It may have been closed since.
    let Some(window) = app.get_window(&window) else {
        return Ok(());
    };
    window
        .unminimize()
        .and_then(|()| window.show())
        .and_then(|()| window.set_focus())
        .and_then(|()| app.emit_to(window.label(), "notification", chat))
        .map_err(|e| e.to_string())
}

/// Shows a system notification and marks the app in the Dock or taskbar.
#[tauri::command]
async fn notify(window: Window, chat: String, title: String, body: String) -> Result<(), String> {
    window
        .request_user_attention(Some(UserAttentionType::Informational))
        .map_err(|e| e.to_string())?;
    let target = notification::Target {
        window: window.label().to_owned(),
        chat,
    };
    blocking(move || notification::show(&target, &title, &body)).await
}

/// The number of a newer version, if there is one.
#[tauri::command]
async fn check_update(
    app: AppHandle,
    updates: State<'_, Updates>,
) -> Result<Option<String>, String> {
    updates.check(&app).await
}

#[tauri::command]
async fn download_update(
    updates: State<'_, Updates>,
    progress: Channel<Progress>,
) -> Result<(), String> {
    // Fails only when the window is gone; the package is kept for the others.
    let tell = |news| drop(progress.send(news));
    updates.download(tell).await
}

/// What would be lost if the app ended now, in all windows.
#[tauri::command]
fn open_work(processes: State<'_, Processes>, waiting: State<'_, Waiting>) -> Value {
    json!({ "running": processes.count(), "waiting": waiting.count() })
}

/// Installs what was downloaded and starts the new version.
#[tauri::command]
async fn install_update(app: AppHandle) -> Result<(), String> {
    let handle = app.clone();
    blocking(move || {
        // There the installer ends the app without the usual way out.
        if cfg!(windows) {
            handle.state::<Terminals>().close_all();
            handle.state::<Processes>().stop_all()?;
        }
        handle.state::<Updates>().install()
    })
    .await?;
    app.restart()
}

/// Called when a page loads. Tabs do not survive a reload, so sessions the
/// previous page had open would otherwise run on unseen.
#[tauri::command]
fn page_loaded(
    window: Window,
    processes: State<'_, Processes>,
    terminals: State<'_, Terminals>,
    waiting: State<'_, Waiting>,
) {
    waiting.forget(window.label());
    processes.stop_owned_by(window.label());
    terminals.close_owned_by(window.label());
    browser::close_in(window.app_handle(), window.label());
}

/// The path of the file that a conversation calls `name`, if there is one.
#[tauri::command]
async fn locate_file(folder: PathBuf, name: String) -> Result<Option<PathBuf>, String> {
    blocking(move || Ok(files::locate(&folder, &name))).await
}

#[tauri::command]
async fn preview_file(folder: PathBuf, name: String) -> Result<files::Preview, String> {
    blocking(move || files::preview(&folder, &name)).await
}

#[tauri::command]
async fn read_image(folder: PathBuf, name: String) -> Result<Response, String> {
    blocking(move || files::read_image(&folder, &name).map(Response::new)).await
}

/// Keeps a pasted picture, which comes as the raw body of the call.
#[tauri::command]
async fn save_picture(request: tauri::ipc::Request<'_>) -> Result<PathBuf, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Görsel okunamadı.".into());
    };
    let bytes = bytes.clone();
    blocking(move || pictures::save(&std::env::temp_dir(), &bytes)).await
}

/// Keeps a dropped file, see `pictures::save_file` for the body.
#[tauri::command]
async fn save_file(request: tauri::ipc::Request<'_>) -> Result<PathBuf, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("Dosya okunamadı.".into());
    };
    let bytes = bytes.clone();
    blocking(move || pictures::save_file(&std::env::temp_dir(), &bytes)).await
}

/// Not async, as the pasteboard is read on the main thread.
#[tauri::command]
fn dropped_paths() -> Vec<PathBuf> {
    pictures::dropped_paths()
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Scratch {
    path: PathBuf,
    is_new: bool,
}

/// Chats belong to the folder they ran in, so one from before the app got its
/// present name stays in use.
fn scratch_path(home: &Path) -> PathBuf {
    let earlier = home.join("Shiftdeck");
    if earlier.is_dir() {
        earlier
    } else {
        home.join("CSwitchDeck")
    }
}

/// The folder for chats without a project, made when it is not there.
#[tauri::command]
async fn scratch_folder() -> Result<Scratch, String> {
    blocking(|| {
        let home = std::env::home_dir().ok_or("Ev dizini bulunamadı.")?;
        let path = scratch_path(&home);
        match std::fs::create_dir(&path) {
            Ok(()) => Ok(Scratch { path, is_new: true }),
            Err(_) if path.is_dir() => Ok(Scratch {
                path,
                is_new: false,
            }),
            Err(e) => Err(format!("Klasör oluşturulamadı: {}: {e}", path.display())),
        }
    })
    .await
}

#[tauri::command]
async fn open_file(folder: PathBuf, name: String) -> Result<(), String> {
    blocking(move || files::open(&folder, &name)).await
}

/// Where the running command `task` of a conversation writes, if that can be told.
#[tauri::command]
async fn task_output(session: String, task: String) -> Result<Option<PathBuf>, String> {
    blocking(move || Ok(files::task_output(&tasks_temp(), &session, &task))).await
}

/// Where Claude Code has its temporary files.
fn tasks_temp() -> PathBuf {
    if cfg!(unix) {
        PathBuf::from("/tmp")
    } else {
        std::env::temp_dir()
    }
}

#[tauri::command]
async fn git_branch(folder: PathBuf) -> Result<Option<String>, String> {
    blocking(move || Ok(git::branch(&folder))).await
}

#[tauri::command]
async fn read_tail(path: PathBuf) -> Result<String, String> {
    blocking(move || files::tail(&tasks_temp(), &path)).await
}

/// Output arrives as bytes, and the end of the shell as `{"exit": code}`.
#[tauri::command]
async fn open_terminal(
    window: Window,
    terminals: State<'_, Terminals>,
    folder: PathBuf,
    cols: u16,
    rows: u16,
    run: Option<Run>,
    output: Channel<InvokeResponseBody>,
) -> Result<String, String> {
    let (terminals, id) = (terminals.inner().clone(), uuid::Uuid::new_v4().to_string());
    blocking(move || {
        let tell = move |event: terminal::Event<'_>| {
            let body = match event {
                terminal::Event::Output(bytes) => InvokeResponseBody::Raw(bytes.to_vec()),
                terminal::Event::Exit(code) => {
                    InvokeResponseBody::Json(serde_json::json!({ "exit": code }).to_string())
                }
            };
            // Fails only when the window is gone, which ends the shell too.
            let _ = output.send(body);
        };
        terminals.open(
            &id,
            window.label(),
            &folder,
            (cols, rows),
            run.as_ref(),
            tell,
        )?;
        Ok(id)
    })
    .await
}

#[tauri::command]
async fn write_terminal(
    terminals: State<'_, Terminals>,
    id: String,
    text: String,
) -> Result<(), String> {
    let terminals = terminals.inner().clone();
    blocking(move || terminals.write(&id, &text)).await
}

#[tauri::command]
fn resize_terminal(
    terminals: State<'_, Terminals>,
    id: &str,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    terminals.resize(id, cols, rows)
}

/// Stops a command as Ctrl+C does, and without asking if that has no effect or with `force`.
#[tauri::command]
async fn stop_terminal(
    terminals: State<'_, Terminals>,
    id: String,
    force: bool,
) -> Result<(), String> {
    let terminals = terminals.inner().clone();
    blocking(move || {
        terminals.stop(&id, force);
        Ok(())
    })
    .await
}

/// Ends the commands that a chat runs below its messages.
#[tauri::command]
fn close_runs(terminals: State<'_, Terminals>, chat: &str) {
    terminals.close_runs(chat);
}

#[tauri::command]
fn close_terminal(terminals: State<'_, Terminals>, id: &str) {
    terminals.close(id);
}

#[tauri::command]
async fn browser_open(window: Window, id: String, url: String) -> Result<(), String> {
    blocking(move || browser::open(window.app_handle(), window.label(), &id, &url)).await
}

#[tauri::command]
async fn browser_place(
    app: AppHandle,
    id: String,
    bounds: Option<browser::Bounds>,
) -> Result<(), String> {
    blocking(move || browser::place(&app, &id, bounds)).await
}

#[tauri::command]
async fn browser_run(app: AppHandle, id: String, script: String) -> Result<String, String> {
    blocking(move || browser::run(&app, &id, &script)).await
}

#[tauri::command]
async fn browser_picture(app: AppHandle, id: String) -> Result<Response, String> {
    blocking(move || browser::picture(&app, &id).map(Response::new)).await
}

#[tauri::command]
async fn browser_close(app: AppHandle, id: String) -> Result<(), String> {
    blocking(move || browser::close(&app, &id)).await
}

#[tauri::command]
async fn open_window(app: AppHandle) -> Result<(), String> {
    let label = format!("deck-{}", uuid::Uuid::new_v4());
    let builder = WebviewWindowBuilder::new(&app, label, WebviewUrl::App("index.html".into()))
        .title("CSwitchDeck")
        .inner_size(1280.0, 800.0)
        // The native handler blocks drag and drop inside the page on Windows.
        // Chats go on and give notice while the window is behind others.
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .disable_drag_drop_handler();
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true);
    builder
        .build()
        .map(|_| ())
        .map_err(|e| format!("Pencere açılamadı: {e}"))
}

/// The predefined Quit item ends the app without closing its windows first,
/// which would stop every session without a question.
#[cfg(target_os = "macos")]
fn install_menu(app: &AppHandle) -> tauri::Result<()> {
    use tauri::menu::{MenuBuilder, MenuItem, SubmenuBuilder};

    let texts = app.state::<Texts>();
    let quit = MenuItem::with_id(
        app,
        "quit",
        texts.get("CSwitchDeck'ten Çık"),
        true,
        Some("Cmd+Q"),
    )?;
    let application = SubmenuBuilder::new(app, "CSwitchDeck")
        .about(None)
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&quit)
        .build()?;
    let edit = SubmenuBuilder::new(app, texts.get("Düzen"))
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .build()?;
    let window = SubmenuBuilder::new(app, texts.get("Pencere"))
        .minimize()
        .fullscreen()
        .separator()
        .close_window()
        .build()?;
    let menu = MenuBuilder::new(app)
        .items(&[&application, &edit, &window])
        .build()?;
    app.set_menu(menu)?;
    Ok(())
}

#[cfg(target_os = "macos")]
const QUIT_MESSAGE: &str = "Çalışan oturum: {0}. Gönderilmemiş mesajı olan sohbet: {1}. \
     Çıkmak oturumları durdurur, bekleyen mesajlar kaybolur.";

#[cfg(target_os = "macos")]
fn quit_after_asking(app: &AppHandle) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};

    let running = app.state::<Processes>().count();
    let waiting = app.state::<Waiting>().count();
    if running + waiting == 0 {
        return app.exit(0);
    }
    let handle = app.clone();
    let texts = app.state::<Texts>();
    app.dialog()
        .message(
            texts
                .get(QUIT_MESSAGE)
                .replace("{0}", &running.to_string())
                .replace("{1}", &waiting.to_string()),
        )
        .title(texts.get("CSwitchDeck'ten çıkılsın mı?"))
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            texts.get("Çık"),
            texts.get("Vazgeç"),
        ))
        .show(move |confirmed| {
            if confirmed {
                handle.exit(0);
            }
        });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let processes = Processes::default();
    let at_exit = processes.clone();
    let terminals = Terminals::default();
    let terminals_at_exit = terminals.clone();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(processes.clone())
        .manage(terminals.clone())
        .manage(Waiting::default())
        .manage(Texts::default())
        .manage(Updates::default())
        .manage(Arc::new(search::Index::default()))
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                install_menu(app.handle())?;
                app.on_menu_event(|app, event| {
                    if event.id() == "quit" {
                        quit_after_asking(app);
                    }
                });
                let handle = app.handle().clone();
                notification_center::on_click(move |id| {
                    if let Err(e) = open_notified(&handle, id) {
                        eprintln!("cswitchdeck: {e}");
                    }
                });
            }
            let handle = app.handle().clone();
            app.manage(AutoSwitch::start(accounts::check_limits, move |report| {
                if let Err(e) = handle.emit("auto-switch", report) {
                    eprintln!("cswitchdeck: {e}");
                }
            }));
            Ok(())
        })
        .on_window_event(move |window, event| {
            if let WindowEvent::Destroyed = event {
                processes.window_closed(window.label());
                terminals.close_owned_by(window.label());
                window.state::<Waiting>().forget(window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            list_accounts,
            switch_account,
            change_account,
            switch_rules,
            set_switch_rule,
            list_tools,
            set_texts,
            set_auto_switch,
            list_sessions,
            working_sessions,
            project_kinds,
            search_messages,
            read_conversation,
            rewind_points,
            is_trusted,
            start_session,
            send_to_session,
            stop_session,
            conversation_changed,
            open_link,
            chat_waits,
            notify,
            check_update,
            download_update,
            open_work,
            install_update,
            page_loaded,
            open_window,
            locate_file,
            preview_file,
            read_image,
            save_picture,
            save_file,
            dropped_paths,
            scratch_folder,
            open_file,
            read_tail,
            task_output,
            git_branch,
            open_terminal,
            write_terminal,
            resize_terminal,
            stop_terminal,
            close_runs,
            close_terminal,
            browser_open,
            browser_place,
            browser_run,
            browser_picture,
            browser_close
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(move |_, event| {
            if let RunEvent::Exit = event {
                terminals_at_exit.close_all();
                if let Err(e) = at_exit.stop_all() {
                    eprintln!("cswitchdeck: {e}");
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::{Waiting, scratch_path};

    #[test]
    fn keeps_the_earlier_folder_for_chats_without_a_project() {
        let home = tempfile::tempdir().unwrap();
        assert_eq!(scratch_path(home.path()), home.path().join("CSwitchDeck"));
        std::fs::create_dir(home.path().join("Shiftdeck")).unwrap();
        assert_eq!(scratch_path(home.path()), home.path().join("Shiftdeck"));
    }

    #[test]
    fn forgets_waiting_messages_of_a_closed_window() {
        let waiting = Waiting::default();
        waiting.set("a".into(), "main", true);
        waiting.set("b".into(), "other", true);
        waiting.set("c".into(), "main", true);
        waiting.set("c".into(), "main", false);
        assert_eq!(waiting.count(), 2);
        waiting.forget("main");
        assert_eq!(waiting.count(), 1);
    }
}
