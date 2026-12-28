//! The browser panel: a second page inside the window, one for each chat.
//! What it shows is foreign. Tauri refuses its calls to our commands, as no
//! capability names a remote address. It keeps its own cookies, except on
//! Linux, where profiles are not supported.

use std::sync::mpsc::channel;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewUrl};

const PREFIX: &str = "browser-";
const TIMEOUT: Duration = Duration::from_secs(15);
/// Names the store of cookies and logins, apart from the app's own.
const PROFILE: [u8; 16] = *b"shiftdeck-browse";

#[derive(Clone, Copy, Deserialize)]
pub struct Bounds {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// News about a page, sent to the window that shows it.
#[derive(Clone, Serialize)]
struct News {
    id: String,
    url: String,
    loading: bool,
}

/// Only the web: no files, and not the app's own pages, which may call us.
fn allowed(url: &Url, app: Option<&Url>) -> bool {
    matches!(url.scheme(), "http" | "https")
        && !url
            .host_str()
            .is_some_and(|host| host == "tauri.localhost" || host == "ipc.localhost")
        && app.is_none_or(|app| app.origin() != url.origin())
}

/// A page that was written, not loaded; also with a place in it after a `#`.
fn is_empty(url: &Url) -> bool {
    url.scheme() == "about" && matches!(url.path(), "blank" | "srcdoc")
}

fn parse(app: &AppHandle, url: &str) -> Result<Url, String> {
    let url = Url::parse(url).map_err(|e| format!("Adres anlaşılamadı: {e}"))?;
    if allowed(&url, app.config().build.dev_url.as_ref()) {
        Ok(url)
    } else {
        Err("Tarayıcıda yalnızca web sayfaları açılabilir.".into())
    }
}

fn find(app: &AppHandle, id: &str) -> Result<Webview, String> {
    app.get_webview(&format!("{PREFIX}{id}"))
        .ok_or_else(|| "Tarayıcı açık değil. Önce bir sayfa aç.".into())
}

/// Opens `url` in the chat's page, which stays hidden until it gets a place.
pub fn open(app: &AppHandle, window: &str, id: &str, url: &str) -> Result<(), String> {
    // Empty, for pages that the agent writes itself.
    let url = if url == "about:blank" {
        Url::parse(url).map_err(|e| e.to_string())?
    } else {
        parse(app, url)?
    };
    let failed = |e: tauri::Error| format!("Sayfa açılamadı: {e}");
    if let Ok(webview) = find(app, id) {
        return webview.navigate(url).map_err(failed);
    }
    // A new view does not load an empty page by itself, and nobody would hear that it is there.
    let empty = (url.as_str() == "about:blank").then(|| url.clone());
    let dev = app.config().build.dev_url.clone();
    let owner = window.to_owned();
    let news = {
        let (id, owner) = (id.to_owned(), owner.clone());
        move |webview: &Webview, url: &Url, loading: bool| {
            let news = News {
                id: id.clone(),
                url: url.to_string(),
                loading,
            };
            if let Err(e) = webview.emit_to(owner.as_str(), "browser", news) {
                eprintln!("cswitchdeck: {e}");
            }
        }
    };
    let popups = (app.clone(), id.to_owned());
    let builder = WebviewBuilder::new(format!("{PREFIX}{id}"), WebviewUrl::External(url))
        .profile_identifier(PROFILE)
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .on_navigation(move |url| {
            is_empty(url) || url.scheme() == "blob" || allowed(url, dev.as_ref())
        })
        // There are no tabs, so it opens in place.
        .on_new_window(move |url, _| {
            let (app, id) = popups.clone();
            std::thread::spawn(move || {
                let opened = parse(&app, url.as_str())
                    .and_then(|url| find(&app, &id)?.navigate(url).map_err(|e| e.to_string()));
                if let Err(e) = opened {
                    eprintln!("cswitchdeck: {e}");
                }
            });
            NewWindowResponse::Deny
        })
        .on_download(|_, _| false)
        .on_page_load(move |webview, page| {
            news(&webview, page.url(), page.event() == PageLoadEvent::Started);
        });
    let window = app.get_window(&owner).ok_or("Pencere bulunamadı.")?;
    // A usual size, so that pages lay out well before the panel is shown.
    window
        .add_child(
            builder,
            LogicalPosition::new(0.0, 0.0),
            LogicalSize::new(1100.0, 800.0),
        )
        .and_then(|webview| {
            webview.hide()?;
            empty.map_or(Ok(()), |url| webview.navigate(url))
        })
        .map_err(failed)
}

/// Puts the page at `bounds`, or hides it without them.
pub fn place(app: &AppHandle, id: &str, bounds: Option<Bounds>) -> Result<(), String> {
    let webview = find(app, id)?;
    let placed = match bounds {
        None => webview.hide(),
        Some(Bounds {
            x,
            y,
            width,
            height,
        }) => webview
            .set_position(LogicalPosition::new(x, y))
            .and_then(|()| webview.set_size(LogicalSize::new(width, height)))
            .and_then(|()| webview.show()),
    };
    placed.map_err(|e| e.to_string())
}

/// Runs a script in the page; the result comes back as JSON.
pub fn run(app: &AppHandle, id: &str, script: &str) -> Result<String, String> {
    let (sender, receiver) = channel();
    find(app, id)?
        .eval_with_callback(script, move |result| {
            // Nobody waits any more after the timeout below.
            let _ = sender.send(result);
        })
        .map_err(|e| format!("Sayfada çalıştırılamadı: {e}"))?;
    receiver
        .recv_timeout(TIMEOUT)
        .map_err(|_| "Sayfa zamanında yanıt vermedi.".into())
}

/// What the page looks like now, as PNG.
#[cfg(target_os = "macos")]
pub fn picture(app: &AppHandle, id: &str) -> Result<Vec<u8>, String> {
    use block2::RcBlock;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    use objc2_web_kit::WKWebView;

    fn png(image: &NSImage) -> Option<Vec<u8>> {
        let bitmap = NSBitmapImageRep::imageRepWithData(&*image.TIFFRepresentation()?)?;
        // SAFETY: an empty dictionary has no property of a wrong type.
        let data = unsafe {
            bitmap.representationUsingType_properties(
                NSBitmapImageFileType::PNG,
                &NSDictionary::new(),
            )
        }?;
        Some(data.to_vec())
    }

    let (sender, receiver) = channel();
    find(app, id)?
        .with_webview(move |platform| {
            let done = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
                // SAFETY: WebKit passes valid objects or null.
                let result = match (unsafe { image.as_ref() }, unsafe { error.as_ref() }) {
                    (Some(image), _) => png(image).ok_or_else(|| "görsel çevrilemedi".into()),
                    (None, Some(error)) => Err(error.localizedDescription().to_string()),
                    (None, None) => Err("bilinmeyen neden".into()),
                };
                // Nobody waits any more after the timeout below.
                let _ = sender.send(result);
            });
            // SAFETY: on macOS this is the page's WKWebView, and `with_webview`
            // runs us on the main thread.
            unsafe {
                let view = &*platform.inner().cast::<WKWebView>();
                view.takeSnapshotWithConfiguration_completionHandler(None, &done);
            }
        })
        .map_err(|e| e.to_string())?;
    receiver
        .recv_timeout(TIMEOUT)
        .map_err(|_| "Sayfa zamanında yanıt vermedi.".to_owned())
        .flatten()
        .map_err(|e| format!("Ekran görüntüsü alınamadı: {e}"))
}

#[cfg(not(target_os = "macos"))]
pub fn picture(_: &AppHandle, _: &str) -> Result<Vec<u8>, String> {
    Err("Ekran görüntüsü şimdilik yalnızca macOS'ta alınabiliyor.".into())
}

pub fn close(app: &AppHandle, id: &str) -> Result<(), String> {
    match find(app, id) {
        Ok(webview) => webview.close().map_err(|e| e.to_string()),
        // It never had a page.
        Err(_) => Ok(()),
    }
}

/// Closes what a window left behind when its page was reloaded.
pub fn close_in(app: &AppHandle, window: &str) {
    for (label, webview) in app.webviews() {
        if label.starts_with(PREFIX)
            && webview.window().label() == window
            && let Err(e) = webview.close()
        {
            eprintln!("cswitchdeck: {e}");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opens_web_pages_but_not_the_app_or_files() {
        let app = Url::parse("http://localhost:1420").unwrap();
        let allowed = |url: &str| allowed(&Url::parse(url).unwrap(), Some(&app));
        assert!(allowed("https://example.com/a") && allowed("http://localhost:3000/"));
        for url in [
            "http://localhost:1420/x",
            "tauri://localhost/",
            "http://tauri.localhost/",
            "file:///etc/hosts",
            "javascript:alert(1)",
        ] {
            assert!(!allowed(url), "{url}");
        }
        let is_empty = |url: &str| is_empty(&Url::parse(url).unwrap());
        assert!(is_empty("about:blank#part") && is_empty("about:srcdoc"));
        assert!(!is_empty("about:config"));
    }
}
