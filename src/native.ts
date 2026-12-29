/** Texts that the app's other half says in Turkish; `explain` shows them. */

import * as api from "./api";
import { t, tr } from "./i18n";

/** In the menu and the question at the end, where the page cannot translate. */
const OUTSIDE = [
  tr("CSwitchDeck'ten Çık"),
  tr("Düzen"),
  tr("Pencere"),
  tr("CSwitchDeck'ten çıkılsın mı?"),
  tr("Çık"),
  tr("Vazgeç"),
  tr(
    "Çalışan oturum: {0}. Gönderilmemiş mesajı olan sohbet: {1}. Çıkmak oturumları durdurur, bekleyen mesajlar kaybolur.",
  ),
];

/** Failures, which arrive as they are or with a reason after the colon. */
export const FAILURES = [
  tr("Adres anlaşılamadı: {0}"),
  tr("Bağlantı açılamadı: {0}"),
  tr("Bildirim gösterilemedi: {0}"),
  tr("Bildirimlere izin verilmemiş. Sistem Ayarları'ndan açabilirsin."),
  tr("Bu ad kullanılamaz."),
  tr("Bu dosya görsel değil."),
  tr("Bu görsel türü desteklenmiyor."),
  tr("Bu oturum zaten açık."),
  tr("Claude Code ayarları okunamadı: {0}"),
  tr("cswap çalıştırılamadı: {0}"),
  tr("cswap çıktısı okunamadı: {0}"),
  tr("cswap çıktısında hesap listesi yok."),
  tr("cswap zamanında yanıt vermedi."),
  tr("Çıktı okunamadı: {0}"),
  tr("Dosya açılamadı: {0}"),
  tr("Dosya bulunamadı: {0}"),
  tr("Dosya okunamadı: {0}"),
  tr("Ev dizini bulunamadı."),
  tr("Güncelleme denetlenemedi: {0}"),
  tr("Güncelleme indirilemedi: {0}"),
  tr("Güncelleme kurulamadı: {0}"),
  tr("Önce güncelleme denetlenmeli."),
  tr("Önce güncelleme indirilmeli."),
  tr("Yayımlanmış sürüm bilgisi alınamadı."),
  tr("Görsel kaydedilemedi: {0}"),
  tr("Görsel okunamadı."),
  tr("Dosya okunamadı."),
  tr("Dosya kaydedilemedi: {0}"),
  tr("İşlem tamamlanamadı: {0}"),
  tr("Klasör bulunamadı: {0}"),
  tr("Mesaj gönderilemedi: {0}"),
  tr("Otomatik geçiş durdu. CSwitchDeck'i yeniden aç."),
  tr("Oturum başlatılamadı: {0}"),
  tr("Oturum kapanmadı."),
  tr("Oturumlar okunamadı: {0}"),
  tr("Pencere açılamadı: {0}"),
  tr("Sayfa açılamadı: {0}"),
  tr("Sayfa zamanında yanıt vermedi."),
  tr("Sohbet bulunamadı."),
  tr("Sohbet okunamadı: {0}"),
  tr("Tarayıcıda yalnızca web sayfaları açılabilir."),
  tr("Terminal açılamadı: {0}"),
  tr("Terminal kapanmış."),
  tr("Terminale yazılamadı: {0}"),
  tr("Yalnızca web bağlantıları açılabilir."),
  tr("Yeniden giriş yapman gereken hesap: {0}"),
  tr("Bütün hesapların limiti dolu."),
  tr("Kurulu değil ya da PATH içinde değil: {0}"),
  tr("Pencere kapandı."),
  tr("Terminal boyutu değişmedi: {0}"),
  tr("Arama dizini oluşturulamadı."),
  tr("Klasör oluşturulamadı: {0}"),
  tr("Menü değişmedi: {0}"),
  tr("Pencere bulunamadı."),
  tr("Sayfada çalıştırılamadı: {0}"),
  tr("Ekran görüntüsü alınamadı: {0}"),
  tr("Ekran görüntüsü şimdilik yalnızca macOS'ta alınabiliyor."),
  tr("Bu oturum artık çalışmıyor."),
  tr("Oturum kapanıyor."),
];

export const translateOutside = () =>
  api.setTexts(Object.fromEntries(OUTSIDE.map((text) => [text, t(text)])));
