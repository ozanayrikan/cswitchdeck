<p align="center">
  <img src="docs/logo.png" width="120" alt="CSwitchDeck logosu">
</p>

<h1 align="center">CSwitchDeck</h1>

<p align="center"><strong>Birden fazla hesap, otomatik hesap geçişi ve yan yana oturumlarla Claude Code için masaüstü uygulaması (arayüz).</strong></p>

<p align="center">
  Ajanları yan yana çalıştır, her birinin ne yaptığını gör, seni bekleyene yanıt ver.<br>
  Bir hesap limitine yaklaşınca sıradaki devralır, sohbet sürer.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/macOS%20%7C%20Windows%20%7C%20Linux-desktop-3a6ea5?style=flat-square" alt="macOS, Windows, Linux">
  <img src="https://img.shields.io/badge/Tauri-2-24c8db?style=flat-square&logo=tauri&logoColor=white" alt="Tauri 2">
  <img src="https://img.shields.io/badge/Rust-2024-B7410E?style=flat-square&logo=rust&logoColor=white" alt="Rust 2024">
  <img src="https://img.shields.io/badge/UI-14%20languages-5bb594?style=flat-square" alt="14 arayüz dili">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square" alt="MIT lisansı"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Türkçe</b>
</p>

<p align="center">
  <img src="docs/chat.png" width="820" alt="Etkileşimli grafik içeren bir sohbet ve kenar çubuğunda projeler">
</p>

---

## Neler yapar

- **Aynı anda birden fazla sohbet.** Tek sohbet ya da boyutu ve yeri değişebilen 2, 3, 4, 6, 9 kartlık bir pano. İstersen yeni pencereler de açarsın.
- **Birden fazla hesap.** Limit dolmadan kendiliğinden geçer ya da sohbeti tek hesaba bağlar. Projeler ve sohbetler hesaplar arasında
  ortaktır. Bütün hesaplar doluysa ilk hangisinin açılacağını söyler ve istersen o zaman kendiliğinden devam eder.
- **Gizli bir şey yok.** Düşünceler, araç çağrıları, alt ajanlar, çalışan komutlar, değişen dosyalar, bağlam, token ve tahmini maliyet.
- **Her sohbete bir yan panel.** Arka plandaki işler, oturum ayrıntıları, gerçek bir terminal ve ajanın sayfa açıp okuyabildiği, tıklayabildiği bir tarayıcı.
- **Sohbette grafik ve sayfa.** Ajan etkileşimli grafik çizebilir, kendi yazdığı sayfayı gösterebilir. Tablolar tıklayınca sıralanır.
- **Dosya ve görseller.** Görsel yapıştır, dosya adının üzerinde durup önizle, tıklayıp aç.
- **Her yerde arama.** `Ctrl/Cmd+Shift+F` bütün projelerdeki mesajlarda arar ve sohbeti eşleşen yerde açar.
- **Gerektiğinde haber verir.** Projede ve sohbette işaret, sistem bildirimi ve hafif bir ses.
- **Kendine göre düzenle.** Projelerin adı, ikonu ve sırası, yazı boyutu, yazı tipi, renk ve başlangıç ekranındaki kar.

<p align="center">
  <img src="docs/board.png" width="820" alt="Yan yana sohbetlerden oluşan pano">
</p>

## Hesaplar

**Ayarlar**, kenar çubuğunun altındaki düğmeyle ya da `Ctrl/Cmd+,` ile açılır.

| Yol | Ne zaman |
|---|---|
| Tarayıcıda giriş yap | Aboneliğin var ve eklemek istiyorsun |
| Claude Code'daki hesabı ekle | Terminalde zaten giriş yaptın |
| Anahtarla ekle | Elinde `setup-token` ya da API anahtarı var |

Hesapları adlandırmak, girişi yenilemek, bir hesabı geçişin dışında tutmak ve hangi kullanımda geçileceğini seçmek de oradadır.
Giriş, uygulamanın içindeki bir terminalde [`cswap`](https://github.com/realiti4/claude-swap) ile yapılır.
**CSwitchDeck giriş bilgilerini saklamaz, kayıtlı olanları okumaz.**

<p align="center">
  <img src="docs/settings.png" width="820" alt="Hesapları ve kullanımlarını gösteren ayarlar ekranı">
</p>

## Kurulum

### 1. Claude Code

[Kendi belgelerinde](https://code.claude.com/docs) anlatıldığı gibi kur ve `claude` ile bir kez giriş yap.

### 2. CSwitchDeck

Henüz indirilecek hazır paket yok. Kaynaktan derle:

```bash
git clone https://github.com/ozanayrikan/cswitchdeck
cd cswitchdeck
pnpm install
pnpm tauri build
```

Bunun için [Rust](https://rustup.rs), Node.js, [pnpm](https://pnpm.io) ve
[Tauri'nin sistem paketleri](https://v2.tauri.app/start/prerequisites/) gerekir. Sonuç `src-tauri/target/release/bundle` klasöründedir.

### 3. Birden fazla Claude hesabın mı var? cswap'ı ekle

**Yalnızca birden fazla Claude hesabı kullanıyorsan gereklidir.** Tek hesabın varsa bu adımı atla: sohbetler yalnızca Claude Code ile çalışır,
başlangıç ekranındaki `cswap` notunu da dikkate almayabilirsin.

[`cswap`](https://github.com/realiti4/claude-swap), hesapları tutan ve aralarında geçen ayrı bir açık kaynak programdır. O olmadan hesap listesi,
kullanım göstergesi, otomatik geçiş ve sohbeti bir hesaba bağlama çalışmaz.

| Sistem | Terminalde |
|---|---|
| macOS | `brew install uv && uv tool install claude-swap` |
| Windows | `winget install --id=astral-sh.uv -e`, ardından yeni bir terminalde `uv tool install claude-swap` |
| Linux | `curl -LsSf https://astral.sh/uv/install.sh \| sh`, ardından yeni bir terminalde `uv tool install claude-swap` |

`cswap`'ı [uv](https://docs.astral.sh/uv/getting-started/installation/) kurar, gereken Python'u da getirir. pipx kullanıyorsan `pipx install claude-swap` da olur.

Sonra CSwitchDeck'i yeniden aç ve **Ayarlar → Hesaplar**'a git: **Claude Code'daki hesabı ekle** giriş yapmış olduğun hesabı,
**Tarayıcıda giriş yap** ise öteki hesapları ekler. `cswap`'ı sonradan güncellemek için `cswap upgrade` çalıştır.

## Nasıl çalışır

| Parça | Görevi |
|---|---|
| `claude` | Her sohbet için değiştirilmeden arka planda çalışır, JSON konuşur (`--output-format stream-json`) |
| `cswap` | Hesapları tutar ve aralarında geçer |
| Rust | Süreçleri başlatır, kayıtlı sohbetleri okur ve arar, terminalleri ve tarayıcı panelini çalıştırır |
| React | Hepsini gösterir |

- **Otomatik modda** `claude` etkin hesapla açılır. CSwitchDeck dakikada bir `cswap auto --once` ile geçmek gerekip gerekmediğini sorar. Terminalde
  `cswap auto` açık tutman gerekmez; açıksa da çakışmazlar.
- **Tek hesaba bağlı sohbet** `cswap run N` ile çalışır. O hesap aynı zamanda etkin hesapsa `cswap` düz `claude` açar; sonraki bir geçiş bu sohbeti de etkiler.
- Sohbetler Claude Code'un tuttuğu yerde, `~/.claude/projects` altındadır. Başka hesapta başlamış bir sohbet yeniden açılınca önce sana sorulur; otomatik moddaki sohbet geçişi izler.
- Ajan tarayıcı paneline ve grafiklere kendi sürecinin JSON kanalından ulaşır. Ağ kapısı açılmaz ve izin kuralları geçerlidir.
- Dosyalar hiçbir zaman çalıştırılmaz: tıklayınca betikler metin düzenleyicide açılır, programlar klasöründe gösterilir.
- Projesiz sohbetler `~/CSwitchDeck` klasöründe çalışır.

## Bilinen sınırlar

- macOS'ta geliştirildi. **Windows ve Linux'ta henüz denenmedi.**
- Ajanın istediği tarayıcı paneli görüntüleri yalnızca macOS'ta çalışır.
- Windows'ta ses ve görev çubuğu işareti var, bildirim penceresi yok.
- Maliyetler liste fiyatından tahmindir, aboneliğe eklenmez.

## Geliştirme

```bash
pnpm tauri dev                    # canlı yenilemeyle çalıştır
pnpm test && pnpm build           # arayüz: testler ve türler
cd src-tauri && cargo test        # Rust tarafı
```

### Çeviriler

English, Türkçe, Deutsch, Español, Français, Italiano, 日本語, 한국어, Nederlands, Polski, Português (Brasil), Русский, Українська, 简体中文.

Metinler [`src/locales`](src/locales) klasöründe, her dil bir dosyada; anahtar Türkçe metindir. Çoğunu ana dili o olan biri denetlemedi, düzeltmeler
memnuniyetle karşılanır. Bir test, hiçbir dilde eksik metin kalmadığını denetler.

## Teşekkürler

- Hesaplar için [claude-swap](https://github.com/realiti4/claude-swap)
- [Tauri](https://tauri.app), [React](https://react.dev) ve [xterm.js](https://xtermjs.org)

## Lisans

[MIT](LICENSE). CSwitchDeck bağımsız bir projedir; Anthropic ile bağlantılı değildir ve onun tarafından desteklenmez. Claude ve Claude Code, Anthropic'in ticari markalarıdır.
