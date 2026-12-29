//! New versions from the releases on GitHub. Only a package that is signed with
//! our key is installed.

use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_updater::{Error, Update, UpdaterExt};

/// A connection that says nothing for this long is given up; a large package may take longer.
const SILENCE: Duration = Duration::from_secs(30);

/// The newer version that was found, and its package once it is here.
#[derive(Default)]
pub struct Updates(Mutex<Option<Found>>);

struct Found {
    update: Update,
    package: Option<Vec<u8>>,
}

/// Bytes that are here, of how many if that is known.
#[derive(Clone, Serialize)]
pub struct Progress {
    done: u64,
    total: Option<u64>,
}

impl Updates {
    fn found(&self) -> MutexGuard<'_, Option<Found>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The number of a newer version; none when this is the newest.
    pub async fn check(&self, app: &AppHandle) -> Result<Option<String>, String> {
        let failed = |e: Error| match e {
            Error::ReleaseNotFound => "Yayımlanmış sürüm bilgisi alınamadı.".to_owned(),
            e => format!("Güncelleme denetlenemedi: {e}"),
        };
        let updater = app
            .updater_builder()
            .configure_client(|client| client.connect_timeout(SILENCE).read_timeout(SILENCE))
            .build()
            .map_err(failed)?;
        let update = updater.check().await.map_err(failed)?;
        let version = update.as_ref().map(|update| update.version.clone());
        let mut found = self.found();
        // Another window may have fetched it already.
        let package = found
            .take()
            .filter(|before| Some(&before.update.version) == version.as_ref())
            .and_then(|before| before.package);
        *found = update.map(|update| Found { update, package });
        Ok(version)
    }

    pub async fn download(&self, tell: impl Fn(Progress)) -> Result<(), String> {
        let update = self.found().as_ref().map(|found| found.update.clone());
        let update = update.ok_or("Önce güncelleme denetlenmeli.")?;
        let mut done = 0;
        let package = update
            .download(
                |length, total| {
                    done += length as u64;
                    tell(Progress { done, total });
                },
                || {},
            )
            .await
            .map_err(|e| format!("Güncelleme indirilemedi: {e}"))?;
        // Another check may have found another version meanwhile.
        match self.found().as_mut() {
            Some(found) if found.update.version == update.version => found.package = Some(package),
            _ => return Err("Önce güncelleme denetlenmeli.".into()),
        }
        Ok(())
    }

    /// Puts the new version in the place of this one, which runs on until it is
    /// started again. On Windows the installer ends the app at once.
    pub fn install(&self) -> Result<(), String> {
        // Not held on to, as the system may ask for a password meanwhile. After
        // a failure the package is fetched anew.
        let found = self
            .found()
            .as_mut()
            .and_then(|found| Some((found.update.clone(), found.package.take()?)));
        let (update, package) = found.ok_or("Önce güncelleme indirilmeli.")?;
        update
            .install(package)
            .map_err(|e| format!("Güncelleme kurulamadı: {e}"))
    }
}
