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
  <a href="https://github.com/ozanayrikan/cswitchdeck/releases/latest"><img src="https://img.shields.io/github/v/release/ozanayrikan/cswitchdeck?style=flat-square&color=2ea44f" alt="Son sürüm"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square" alt="MIT lisansı"></a>
</p>

<p align="center">
  <a href="README.md">English</a> · <b>Türkçe</b>
</p>

<p align="center">
  <a href="https://github.com/ozanayrikan/cswitchdeck/releases/latest"><b>İndir</b></a> · <a href="#kurulum">Kurulum</a> · <a href="#terminaldeki-claude-codea-ne-katar">Özellikler</a> · <a href="#hesaplar">Hesaplar</a>
</p>

<p align="center">
  <img src="docs/board.gif" width="820" alt="Yan yana çalışan iki, üç, dört, altı ve dokuz sohbet">
</p>

---

## Kurulum

**1. Sistemine uygun dosyayı [son sürümden](https://github.com/ozanayrikan/cswitchdeck/releases/latest) indir:**

| Sistem | Dosya |
|---|---|
| macOS, Apple silicon (M1 ve sonrası) | `…_aarch64.dmg` |
| macOS, Intel | `…_x64.dmg` |
| Windows | `…_x64-setup.exe` |
| Linux | `…_amd64.AppImage`, `…_amd64.deb` ya da `….x86_64.rpm` |

**2. Yoksa [Claude Code](https://code.claude.com/docs)'u kur** ve `claude` ile bir kez giriş yap.

**3. CSwitchDeck'i aç.** Tek hesap için hepsi bu. Birden fazla hesap için [cswap'ı ekle](#birden-fazla-claude-hesabın-mı-var-cswapı-ekle).

> [!NOTE]
> Uygulama henüz tanınan bir geliştirici imzası taşımıyor, bu yüzden sistem ilk açılışta uyarır.
> **macOS:** bir kez açmayı dene, sonra Sistem Ayarları → Gizlilik ve Güvenlik'te **Yine de Aç**'ı seç.
> **Windows:** **Ek bilgi → Yine de çalıştır**'ı seç.

## Terminaldeki Claude Code'a ne katar

Altta Claude Code değiştirilmeden çalışır. Üstüne şunlar gelir:

| | |
|---|---|
| [Yan yana sohbetler](#yan-yana-sohbetler) | Tek pencerede aynı anda çalışan 1, 2, 3, 4, 6 ya da 3×3 sohbet |
| [Birden fazla hesap](#birden-fazla-hesap-ortak-sohbetler) | Limit dolmadan geçer; projeler ve sohbetler ortak kalır |
| [Dosya ve görseller](#dosya-ve-görsellere-hızlı-bakış) | Adın üzerinde dur, içini gör; tıkla, açılsın |
| [Yerleşik tarayıcı](#ajanın-kullanabildiği-tarayıcı) | Ajan sayfa açar, okur, yazar, tıklar ve ekran görüntüsü alır |
| [Çalıştır düğmeleri](#komutları-tek-tıkla-çalıştır) | Yanıttaki her komutta bir düğme, çıktısı hemen altında; sohbetin yanında gerçek bir terminal |
| [Arama](#bütün-sohbetlerde-arama) | Bütün projelerdeki mesajların içinde arar |

### Yan yana sohbetler

Yukarıdaki kayıtta görüldüğü gibi üstten **2'li, 3'lü, 4'lü, 6'lı ya da 3×3** düzeni seç. Her kart kendi projesi, modeli ve hesabı olan tam bir sohbettir. Kartların boyutunu ve
yerini değiştirebilir, birini büyütebilirsin. Seni bekleyen sohbet renkli kenarlıkla belli olur. İstersen yeni pencereler de açarsın.

### Birden fazla hesap, ortak sohbetler

<p align="center">
  <img src="docs/accounts.gif" width="820" alt="Limit yaklaşınca uygulama öteki hesaba geçiyor ve sohbet sürüyor">
</p>

Bir hesabın limiti yaklaşınca sıradaki devralır ve sohbet sürer. **Projeler ve sohbetler hesaplar arasında ortaktır**, hiçbir şeyi taşıman gerekmez. İstersen bir sohbeti
tek hesaba bağlarsın. Bütün hesaplar doluysa uygulama ilk hangisinin açılacağını söyler ve istersen o zaman kendiliğinden devam eder.
Bu bölüm için [`cswap`](#birden-fazla-claude-hesabın-mı-var-cswapı-ekle) gerekir.

### Dosya ve görsellere hızlı bakış

<p align="center">
  <img src="docs/files.gif" width="820" alt="Dosya adının üzerinde durunca içeriği, görselin üzerinde durunca görsel görünüyor">
</p>

Yanıttaki bir dosya adının üzerinde durunca içini görürsün; kod da olur, görsel de. **Tıklayınca** her zamanki programında açılır. Betikler metin düzenleyicide açılır, asla
çalıştırılmaz. Mesaja görsel de yapıştırabilirsin.

### Ajanın kullanabildiği tarayıcı

<p align="center">
  <img src="docs/browser.gif" width="820" alt="Ajan yerel bir sayfayı açıyor, formu dolduruyor, reddedilen adresi görüp yeniden deniyor">
</p>

Her sohbetin bir tarayıcı paneli vardır, yerel geliştirme sunucularını da açar. Ajanın orada **sayfa açma, okuma, yazma, tıklama, ekran görüntüsü alma ve JavaScript çalıştırma**
araçları vardır; o çalışırken sen de aynı sayfayı görürsün. Claude Code'un izin kuralları bu araçlar için de geçerlidir. Ekran görüntüsü şimdilik yalnızca macOS'ta çalışır.

### Komutları tek tıkla çalıştır

<p align="center">
  <img src="docs/run.gif" width="820" alt="Komutun yanındaki Çalıştır düğmesi onu başlatıyor, çıktı hemen altında beliriyor">
</p>

Yanıttaki komutların üstünde bir **Çalıştır** düğmesi olur. Komutu sohbetin klasöründe başlatır ve çıktısını çalışırken hemen altında gösterir. Aynı düğme komutu durdurur ya da yeniden çalıştırır. `cd` ve `source venv/bin/activate` sonraki komutta da geçerli kalır. Program girdi ya da tam ekran isterse **Terminalde aç** onu yeniden başlatmadan terminal paneline taşır. Windows'ta komutlar şimdilik terminal panelinde açılır.

### Bütün sohbetlerde arama

<p align="center">
  <img src="docs/search.gif" width="820" alt="Bütün projelerin mesajlarında arama ve bulunan sohbeti açma">
</p>

`Ctrl/Cmd+Shift+F` yalnızca başlıklarda değil, bütün projelerde **konuşulanların içinde** arar. Eşleşmeyi geçtiği konuşmada görür, sohbeti oradan açarsın.

### Ayrıca

- **Sohbette grafik ve sayfa.** Sayı içeren tablolar, ajan araç çağırmadan etkileşimli grafiğe dönüşür. Tablolar tıklayınca sıralanır, ajan kendi yazdığı sayfayı da gösterebilir.
- **Kendini günceller.** Ayarlar → Güncelleme yeni sürümü bulur, tek tıkla kurar ve uygulamayı yeniden açar.
- **Gizli bir şey yok.** Düşünceler, araç çağrıları, alt ajanlar, çalışan komutlar, değişen dosyalar, bağlam, token ve tahmini maliyet.
- **Gerektiğinde haber verir.** Projede ve sohbette işaret, sistem bildirimi ve hafif bir ses.
- **Kendine göre düzenle.** Projelerin adı, ikonu ve sırası, yazı boyutu, yazı tipi, renk ve başlangıç ekranındaki kar.

<p align="center">
  <img src="docs/chat.png" width="820" alt="Etkileşimli grafik içeren bir sohbet ve kenar çubuğunda projeler">
</p>

<sub>Kayıtlar gerçek arayüzü uydurma projeler, hesaplar ve yanıtlarla gösterir.</sub>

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

### Birden fazla Claude hesabın mı var? cswap'ı ekle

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
- Ajan tarayıcı paneline kendi sürecinin JSON kanalından ulaşır. Ağ kapısı açılmaz ve izin kuralları geçerlidir.
- Dosyalar hiçbir zaman çalıştırılmaz: tıklayınca betikler metin düzenleyicide açılır, programlar klasöründe gösterilir.
- Projesiz sohbetler `~/CSwitchDeck` klasöründe çalışır.

## Bilinen sınırlar

- macOS'ta geliştirildi. **Windows ve Linux'ta henüz denenmedi.**
- Ajanın istediği tarayıcı paneli görüntüleri yalnızca macOS'ta çalışır.
- Windows'ta ses ve görev çubuğu işareti var, bildirim penceresi yok.
- Maliyetler liste fiyatından tahmindir, aboneliğe eklenmez.

## Geliştirme

### Kaynaktan derle

```bash
git clone https://github.com/ozanayrikan/cswitchdeck
cd cswitchdeck
pnpm install
pnpm tauri build
```

Bunun için [Rust](https://rustup.rs), Node.js, [pnpm](https://pnpm.io) ve
[Tauri'nin sistem paketleri](https://v2.tauri.app/start/prerequisites/) gerekir. Sonuç `src-tauri/target/release/bundle` klasöründedir.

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
