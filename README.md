<p align="center">
  <img src="docs/logo.png" width="120" alt="CSwitchDeck logo">
</p>

<h1 align="center">CSwitchDeck</h1>

<p align="center"><strong>A desktop app (GUI) for Claude Code with multiple accounts, automatic account switching and parallel sessions.</strong></p>

<p align="center">
  Run agents next to each other, see what each one does, and answer the one that waits for you.<br>
  When an account nears its limit, the next one takes over and the chat goes on.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/macOS%20%7C%20Windows%20%7C%20Linux-desktop-3a6ea5?style=flat-square" alt="macOS, Windows, Linux">
  <img src="https://img.shields.io/badge/Tauri-2-24c8db?style=flat-square&logo=tauri&logoColor=white" alt="Tauri 2">
  <img src="https://img.shields.io/badge/Rust-2024-B7410E?style=flat-square&logo=rust&logoColor=white" alt="Rust 2024">
  <img src="https://img.shields.io/badge/UI-14%20languages-5bb594?style=flat-square" alt="14 interface languages">
  <a href="https://github.com/ozanayrikan/cswitchdeck/releases/latest"><img src="https://img.shields.io/github/v/release/ozanayrikan/cswitchdeck?style=flat-square&color=2ea44f" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square" alt="MIT licence"></a>
</p>

<p align="center">
  <b>English</b> · <a href="README.tr.md">Türkçe</a>
</p>

<p align="center">
  <a href="https://github.com/ozanayrikan/cswitchdeck/releases/latest"><b>Download</b></a> · <a href="#install">Install</a> · <a href="#what-it-adds-to-claude-code-in-the-terminal">Features</a> · <a href="#accounts">Accounts</a>
</p>

<p align="center">
  <img src="docs/board.gif" width="820" alt="Two, three, four, six and nine chats working side by side">
</p>

---

## Install

**1. Download the file for your system from the [latest release](https://github.com/ozanayrikan/cswitchdeck/releases/latest):**

| System | File |
|---|---|
| macOS, Apple silicon (M1 and later) | `…_aarch64.dmg` |
| macOS, Intel | `…_x64.dmg` |
| Windows | `…_x64-setup.exe` |
| Linux | `…_amd64.AppImage`, `…_amd64.deb` or `….x86_64.rpm` |

**2. Install [Claude Code](https://code.claude.com/docs)** if you do not have it yet, and sign in once with `claude`.

**3. Open CSwitchDeck.** That is all for one account. For more than one, [add cswap](#more-than-one-claude-account-add-cswap).

> [!NOTE]
> The app is not signed by a known developer yet, so the system warns at the first start.
> **macOS:** try to open it once, then choose **Open Anyway** in System Settings → Privacy & Security.
> **Windows:** choose **More info → Run anyway**.

## What it adds to Claude Code in the terminal

Claude Code itself runs unmodified underneath. On top of it you get:

| | |
|---|---|
| [Chats side by side](#chats-side-by-side) | 1, 2, 3, 4, 6 or 3×3 chats at work at the same time, in one window |
| [Several accounts](#several-accounts-shared-chats) | Switches before a limit is reached; projects and chats stay shared |
| [Files and pictures](#files-and-pictures-at-a-glance) | Point at a name to look inside, click to open |
| [A built-in browser](#a-browser-that-the-agent-can-use) | The agent opens pages, reads, types, clicks and takes screenshots |
| [Run buttons](#run-commands-with-a-click) | A button on every command in an answer, with its output right below it, and a real terminal beside the chat |
| [Search](#search-every-chat) | Finds words in the messages of all projects |

### Chats side by side

Choose **2, 3, 4, 6 or 3×3** at the top, as in the recording above. Each card is a full chat with its own project, model and account. Resize the cards,
swap them, or enlarge one. A coloured border shows which one waits for you. Open more windows if you like.

### Several accounts, shared chats

<p align="center">
  <img src="docs/accounts.gif" width="820" alt="A limit is near, the app switches to the other account and the chat goes on">
</p>

When an account nears its limit, the next one takes over and the chat goes on. **Projects and chats are shared between the accounts**, so nothing has to
be moved. You can also tie a chat to one account. When every account is full, the app tells you which one opens first, and can go on by itself then.
This part needs [`cswap`](#more-than-one-claude-account-add-cswap).

### Files and pictures at a glance

<p align="center">
  <img src="docs/files.gif" width="820" alt="Pointing at a file name shows its content, pointing at a picture shows the picture">
</p>

Point at a file name in an answer to see what is in it, whether code or a picture. **A click opens it** in its usual program. Scripts open in the text editor and are
never executed. You can also paste pictures into a message.

### A browser that the agent can use

<p align="center">
  <img src="docs/browser.gif" width="820" alt="The agent opens a local page, fills in a form, finds the refused address and tries again">
</p>

Each chat has a browser panel, also for local development servers. The agent has tools to **open, read, type, click, take screenshots and run JavaScript** there, and you see
the same page while it works. Claude Code's permission rules apply to these tools too. Screenshots work on macOS only for now.

### Run commands with a click

<p align="center">
  <img src="docs/run.gif" width="820" alt="The Run button beside a command starts it, and its output appears right below">
</p>

Commands in an answer get a **Run** button. It starts the command in the folder of the chat and shows the output right below it, while it runs. The same button stops it or runs it again. `cd` and `source venv/bin/activate` carry over to the next command. When a program needs input or the whole screen, **Open in terminal** moves it to the terminal panel without starting it again. On Windows, commands open in the terminal panel for now.

### Search every chat

<p align="center">
  <img src="docs/search.gif" width="820" alt="Searching the messages of all projects and opening the chat that was found">
</p>

`Ctrl/Cmd+Shift+F` searches **what was said** in all projects, not only the titles. You see the match in its conversation and open the chat from there.

### And also

- **Charts and pages in the chat.** A table of numbers is drawn as an interactive chart, without the agent calling a tool. Tables sort with a click, and the agent can show pages it wrote.
- **Updates itself.** Settings → Update finds a new version, installs it with one click and opens the app again.
- **Nothing hidden.** Thoughts, tool calls, subagents, running commands, changed files, context, tokens and estimated cost.
- **Tells you when it matters.** A mark on the project and the chat, a system notification and a soft sound.
- **Yours to arrange.** Names, icons and order of projects, text size, font, colour, and snow on the start screen.

<p align="center">
  <img src="docs/chat.png" width="820" alt="A chat with an interactive chart, projects in the sidebar">
</p>

<sub>The recordings show the real interface with made-up projects, accounts and answers.</sub>

## Accounts

Open **Settings** with the button at the foot of the sidebar or `Ctrl/Cmd+,`.

| Way | When to use it |
|---|---|
| Sign in with the browser | You have a subscription and want to add it |
| Add the account in Claude Code | You are already signed in in the terminal |
| Add with a key | You have a `setup-token` or an API key |

There you also rename accounts, renew a sign-in, leave an account out of switching, and set at which usage to switch.
Signing in happens in a terminal inside the app, run by [`cswap`](https://github.com/realiti4/claude-swap).
**CSwitchDeck does not store credentials and does not read the stored ones.**

<p align="center">
  <img src="docs/settings.png" width="820" alt="Settings with accounts and their usage">
</p>

### More than one Claude account? Add cswap

**Needed only if you use more than one Claude account.** With a single account you can skip this step: chats run with Claude Code alone,
and you can ignore the note about `cswap` on the start screen.

[`cswap`](https://github.com/realiti4/claude-swap) is a separate open-source program that keeps the accounts and switches between them. Without it there is
no account list, no usage display, no automatic switching, and no chat tied to an account.

| System | In a terminal |
|---|---|
| macOS | `brew install uv && uv tool install claude-swap` |
| Windows | `winget install --id=astral-sh.uv -e`, then in a new terminal `uv tool install claude-swap` |
| Linux | `curl -LsSf https://astral.sh/uv/install.sh \| sh`, then in a new terminal `uv tool install claude-swap` |

[uv](https://docs.astral.sh/uv/getting-started/installation/) installs `cswap` and brings the Python it needs. If you use pipx, `pipx install claude-swap` works too.

Then open CSwitchDeck again and go to **Settings → Accounts**: **Add the account in Claude Code** adds the one you are signed in with, and
**Sign in with the browser** adds each further one. To update `cswap` later, run `cswap upgrade`.

## How it works

| Part | What it does |
|---|---|
| `claude` | Runs unmodified in the background for each chat, and speaks JSON (`--output-format stream-json`) |
| `cswap` | Keeps the accounts and switches between them |
| Rust | Starts the processes, reads stored chats, searches them, runs terminals and the browser panel |
| React | Shows everything |

- **Automatic mode** opens `claude` with the active account. Once a minute CSwitchDeck asks `cswap auto --once` whether to switch. You do not have to keep
  `cswap auto` running in a terminal; if you do, the two do not get in each other's way.
- **A chat tied to an account** runs with `cswap run N`. If that account is also the active one, `cswap` opens plain `claude`, so a later switch affects this chat too.
- Chats are stored where Claude Code keeps them, in `~/.claude/projects`. Reopening a chat that began on another account asks you first; a chat in automatic mode follows the switch.
- The agent reaches the browser panel through the JSON channel of its own process. No network port is opened, and its permission rules apply.
- Files are never executed: a click opens scripts in the text editor and shows programs in their folder.
- Chats without a project run in `~/CSwitchDeck`.

## Known limits

- Developed on macOS. **Windows and Linux are not tested yet.**
- Pictures of the browser panel, which the agent asks for, work on macOS only.
- On Windows there is a sound and a taskbar mark, but no notification banner.
- Costs are estimates from list prices and are not added to a subscription.

## Development

### Build from source

```bash
git clone https://github.com/ozanayrikan/cswitchdeck
cd cswitchdeck
pnpm install
pnpm tauri build
```

This needs [Rust](https://rustup.rs), Node.js, [pnpm](https://pnpm.io) and the
[system packages for Tauri](https://v2.tauri.app/start/prerequisites/). The result is in `src-tauri/target/release/bundle`.

```bash
pnpm tauri dev                    # run it with live reload
pnpm test && pnpm build           # interface: tests and types
cd src-tauri && cargo test        # the Rust half
```

### Translations

English, Türkçe, Deutsch, Español, Français, Italiano, 日本語, 한국어, Nederlands, Polski, Português (Brasil), Русский, Українська, 简体中文.

The texts are in [`src/locales`](src/locales), one file per language, with the Turkish text as the key. Most were not checked by a native speaker, so corrections are
welcome. A test makes sure that no language misses a text.

## Credits

- [claude-swap](https://github.com/realiti4/claude-swap) for the accounts
- [Tauri](https://tauri.app), [React](https://react.dev) and [xterm.js](https://xtermjs.org)

## Licence

[MIT](LICENSE). CSwitchDeck is an independent project, not affiliated with or endorsed by Anthropic. Claude and Claude Code are trademarks of Anthropic.
