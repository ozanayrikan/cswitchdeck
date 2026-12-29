//! Notifications of the app itself on macOS, so that a click on one comes back to it.

use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::channel;
use std::time::Duration;

use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{AnyThread, DefinedClass, define_class, msg_send};
use objc2_foundation::{NSBundle, NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNMutableNotificationContent, UNNotification,
    UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse,
    UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};

/// The system may be asking the user for permission; the notification follows the answer.
const TIMEOUT: Duration = Duration::from_secs(10);

type OnClick = Box<dyn Fn(&str) + Send + Sync>;

define_class!(
    // SAFETY: NSObject has no rules for subclasses, and there is no `Drop`.
    #[unsafe(super(NSObject))]
    #[name = "CSwitchDeckNotificationDelegate"]
    #[ivars = OnClick]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        /// Without this nothing shows while the app is in front, such as with another chat open.
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(
            &self,
            _: &UNUserNotificationCenter,
            _: &UNNotification,
            done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            done.call((
                UNNotificationPresentationOptions::Banner | UNNotificationPresentationOptions::List,
            ));
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(
            &self,
            _: &UNUserNotificationCenter,
            response: &UNNotificationResponse,
            done: &DynBlock<dyn Fn()>,
        ) {
            let id = response.notification().request().identifier();
            (self.ivars())(&id.to_string());
            done.call(());
        }
    }
);

/// Only an app bundle has a notification center; asking for it elsewhere, as in
/// a development build, ends the process.
pub fn is_available() -> bool {
    NSBundle::mainBundle().bundleIdentifier().is_some()
}

/// To be called while the app starts, or a click that started it gets lost.
pub fn on_click(handle: impl Fn(&str) + Send + Sync + 'static) {
    if !is_available() {
        return;
    }
    let delegate = Delegate::alloc().set_ivars(Box::new(handle) as OnClick);
    // SAFETY: the plain initialiser of NSObject.
    let delegate: Retained<Delegate> = unsafe { msg_send![super(delegate), init] };
    UNUserNotificationCenter::currentNotificationCenter()
        .setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    // The center does not keep it, and it is needed as long as the app runs.
    std::mem::forget(delegate);
}

fn reason(error: *mut NSError) -> Option<String> {
    // SAFETY: the system passes a valid error or null.
    let error = NonNull::new(error).map(|error| unsafe { error.as_ref() })?;
    Some(error.localizedDescription().to_string())
}

/// Shows a notification in the place of an earlier one with the same `id`.
pub fn show(id: &str, title: &str, body: &str) -> Result<(), String> {
    /// Saying it once is enough; it is the user's choice.
    static REFUSED: AtomicBool = AtomicBool::new(false);

    let (sender, receiver) = channel();
    let (id, title, body) = (id.to_owned(), title.to_owned(), body.to_owned());
    let answered = RcBlock::new(move |granted: Bool, _: *mut NSError| {
        // Nobody waits any more after the timeout below, here and further down.
        if !granted.as_bool() {
            let said = REFUSED.load(Ordering::Relaxed)
                || sender
                    .send(Err(
                        "Bildirimlere izin verilmemiş. Sistem Ayarları'ndan açabilirsin."
                            .to_owned(),
                    ))
                    .is_ok();
            REFUSED.store(said, Ordering::Relaxed);
            return;
        }
        let content = UNMutableNotificationContent::new();
        content.setTitle(&NSString::from_str(&title));
        content.setBody(&NSString::from_str(&body));
        let request = UNNotificationRequest::requestWithIdentifier_content_trigger(
            &NSString::from_str(&id),
            &content,
            None,
        );
        let sender = sender.clone();
        let added = RcBlock::new(move |error: *mut NSError| {
            let _ = sender.send(match reason(error) {
                Some(reason) => Err(format!("Bildirim gösterilemedi: {reason}")),
                None => Ok(()),
            });
        });
        UNUserNotificationCenter::currentNotificationCenter()
            .addNotificationRequest_withCompletionHandler(&request, Some(&added));
    });
    UNUserNotificationCenter::currentNotificationCenter()
        .requestAuthorizationWithOptions_completionHandler(
            UNAuthorizationOptions::Alert,
            &answered,
        );
    // Also when the sender is gone, as nothing more is to be said then.
    receiver.recv_timeout(TIMEOUT).unwrap_or(Ok(()))
}
