# Pawtify CLI

A privacy-first, AMOLED dark terminal music streaming client for **Linux**, **macOS**, **Termux (Android)**, **WSL**, and **Windows**, powered by [Textual](https://textual.textualize.io/), `mpv`, and `yt-dlp`.

Part of [Pawtify](https://github.com/pawjects/Pawtify) by [@pawjects](https://github.com/pawjects).

---

## Table of Contents

1. [Features](#features)
2. [Requirements](#requirements)
3. [Quick Install (Universal `curl`)](#quick-install-universal-curl)
4. [Platform-Specific Setup](#platform-specific-setup)
5. [Manual & Local Development Setup](#manual--local-development-setup)
6. [Installer Options & Environment Variables](#installer-options--environment-variables)
7. [Usage & CLI Flags](#usage--cli-flags)
8. [Keyboard Shortcuts & Mouse Controls](#keyboard-shortcuts--mouse-controls)
9. [Settings, Audio Quality & Backups](#settings-audio-quality--backups)
10. [File Locations & Directory Layout](#file-locations--directory-layout)
11. [Updating & Uninstalling](#updating--uninstalling)
12. [Troubleshooting](#troubleshooting)

---

## Features

- **AMOLED Dark Textual TUI:** High-contrast pitch-black interface with emerald accents across four tabs (`Home`, `Search`, `Library`, `Settings`), a persistent Mini-Player, and an expandable Fullscreen Player.
- **Universal `curl` Installer:** Zero-sudo, PEP 668–safe installation into an isolated virtual environment (`~/.pawtify/venv`), with automatic `pip` bootstrapping if `python3-venv` / `ensurepip` is missing.
- **Full IPC Audio Engine (`mpv` + `ffplay` fallback):** Real-time seek, playback speed (`0.75x`, `1x`, `1.25x`, `1.5x`), volume, mute, pause/resume, and automatic direct-stream fallback via `yt-dlp`.
- **True-Color Terminal Album Art:** Crisp Unicode half-block cover art rendered directly inside the terminal via `Pillow` (can be toggled in Settings).
- **Live Synced Lyrics:** Time-synced lyrics fetched from [LRCLIB](https://lrclib.net/) and highlighted in real time inside the fullscreen player.
- **Animated Wavy Scrubber:** Interactive click-to-seek progress bar and clickable volume bar.
- **100% Local Privacy-First Library:** Liked tracks, recent history, and preferences stay locally in `~/.pawtify/library.json` with one-click JSON backup export and restore.
- **Termux-Native Enhancements:** Automatic `$PREFIX/bin/pawtify` installation, `termux-wake-lock` during playback, `termux-open-url` support, and Android `/sdcard/Download/` backup mirroring.

---

## Requirements

| Component | Requirement | Notes |
| :--- | :--- | :--- |
| **Python** | `3.8+` | Required (`python3` / `python`) |
| **`curl`** | Any recent version | Required by the universal installer (`curl.exe` is built into Windows 10/11) |
| **Audio Player** | `mpv` (recommended) | Full IPC controls (seek, speed, live volume, pause). Automatically falls back to `ffplay` if `mpv` is unavailable |
| **Python Packages** | `textual`, `rich`, `yt-dlp`, `requests`, `pillow` | Automatically installed inside `~/.pawtify/venv` from [`requirements.txt`](requirements.txt) |

---

## Quick Install (Universal `curl`)

### Linux, macOS, Termux, WSL, and Git Bash

```bash
curl -fsSL https://pawtify-meow.vercel.app/install.sh | bash
```

Or directly from GitHub:

```bash
curl -fsSL https://raw.githubusercontent.com/pawjects/Pawtify/main/cli/install.sh | bash
```

### Windows (PowerShell)

```powershell
curl.exe -fsSL https://pawtify-meow.vercel.app/install.ps1 | powershell -Command -
```

Or directly from GitHub:

```powershell
curl.exe -fsSL https://raw.githubusercontent.com/pawjects/Pawtify/main/cli/install.ps1 | powershell -Command -
```

### What the Installer Does Automatically

1. Downloads only `pawtify.py` and `requirements.txt` into `~/.pawtify/cli/` (automatically falling back to GitHub if the primary host is unreachable).
2. Attempts to install `mpv` automatically when supported without interactive prompts (`pkg` on Termux, `brew` on macOS, or `apt-get` / `pacman` / `dnf` / `zypper` / `apk` when running as root or with passwordless `sudo`).
3. Creates an isolated Python virtual environment at `~/.pawtify/venv/` (or installs directly in Termux's Python environment) so system Python packages are never touched.
4. Installs all Python dependencies (`textual`, `rich`, `yt-dlp`, `requests`, `pillow`).
5. Creates a global `pawtify` launcher in:
   - `~/.local/bin/pawtify` on Linux / macOS / WSL / Git Bash
   - `$PREFIX/bin/pawtify` on Termux
   - `%USERPROFILE%\.pawtify\bin\pawtify.cmd` on Windows
6. Adds the launcher directory to your shell `PATH` (`~/.bashrc`, `~/.zshrc`, `~/.profile`, `~/.config/fish/conf.d/pawtify.fish`, or Windows User `Path`).
7. Runs `pawtify --doctor` to verify Python, libraries, `yt-dlp`, and your audio backend.

---

## Platform-Specific Setup

### Linux (Debian / Ubuntu / Arch / Fedora / openSUSE / Alpine)

If the installer ran without `sudo`, install `mpv` manually for full playback controls:

```bash
# Debian / Ubuntu / Mint / Pop!_OS
sudo apt update && sudo apt install -y mpv

# Arch / Manjaro / EndeavourOS
sudo pacman -S mpv

# Fedora / RHEL
sudo dnf install -y mpv

# openSUSE
sudo zypper install mpv

# Alpine Linux
sudo apk add mpv
```

Then run the universal `curl` installer:

```bash
curl -fsSL https://pawtify-meow.vercel.app/install.sh | bash
```

If `pawtify` is not immediately recognized in your current shell, reload your shell or export `PATH`:

```bash
export PATH="$HOME/.local/bin:$PATH"
pawtify
```

### macOS

Install [Homebrew](https://brew.sh/) if you do not have it, then ensure `python3` and `mpv` are available (the installer will automatically run `brew install mpv` if Homebrew is detected):

```bash
brew install python mpv
curl -fsSL https://pawtify-meow.vercel.app/install.sh | bash
```

### Termux (Android)

1. Install Termux from [F-Droid](https://f-droid.org/packages/com.termux/) (recommended over the Play Store build).
2. Ensure `curl` is installed and run the universal installer:
   ```bash
   pkg update && pkg install -y curl
   curl -fsSL https://pawtify-meow.vercel.app/install.sh | bash
   ```
   The installer automatically runs `pkg install -y python mpv python-pillow` and places `pawtify` in `$PREFIX/bin/pawtify`.
3. *(Optional)* Grant storage permission if you want JSON backups mirrored to `/sdcard/Download/`:
   ```bash
   termux-setup-storage
   ```
4. *(Optional)* Install the `Termux:API` app and `pkg install termux-api` to enable `termux-wake-lock` (keeps audio playing smoothly with the screen off) and `termux-open-url`.

### Windows (PowerShell / Windows Terminal)

1. Install Python 3.8+ (from [python.org](https://www.python.org/downloads/) or via `winget`):
   ```powershell
   winget install Python.Python.3.12
   ```
2. Install `mpv` for full seek, speed, and live volume controls:
   ```powershell
   winget install shinchiro.mpv
   ```
3. Run the Windows universal installer:
   ```powershell
   curl.exe -fsSL https://pawtify-meow.vercel.app/install.ps1 | powershell -Command -
   ```
4. Open a new terminal window (Windows Terminal is recommended for true-color album art and Unicode symbols) and run:
   ```powershell
   pawtify
   ```

---

## Manual & Local Development Setup

If you have already cloned the Pawtify repository and want to install or run directly from your local checkout:

### Option A: Install from Local `cli/` Directory

```bash
git clone https://github.com/pawjects/Pawtify.git
cd Pawtify
bash cli/install.sh --local ./cli
```

### Option B: Run Manually in Your Own Virtual Environment

```bash
git clone https://github.com/pawjects/Pawtify.git
cd Pawtify/cli

python3 -m venv .venv
source .venv/bin/activate        # On Windows PowerShell: .\.venv\Scripts\Activate.ps1

pip install --upgrade pip
pip install -r requirements.txt

python pawtify.py --doctor
python pawtify.py
```

---

## Installer Options & Environment Variables

### `install.sh` Options

Pass flags to `install.sh` using `bash -s -- <options>`:

```bash
curl -fsSL https://pawtify-meow.vercel.app/install.sh | bash -s -- [options]
```

| Flag | Description |
| :--- | :--- |
| `--uninstall` | Removes the `pawtify` launcher, `~/.pawtify/cli/`, and `~/.pawtify/venv/` while preserving `~/.pawtify/library.json` and backups |
| `--no-path` | Skips modifying shell startup files (`~/.bashrc`, `~/.zshrc`, `~/.profile`, Fish config) |
| `--local <dir>` | Copies `pawtify.py` and `requirements.txt` from a local directory instead of downloading |
| `-h`, `--help` | Prints installer usage and options |

### Environment Variables

| Variable | Default | Purpose |
| :--- | :--- | :--- |
| `PAWTIFY_API_URL` | `https://pawtify-meow.vercel.app` | Overrides the Pawtify backend base URL used for search queries (e.g., `http://localhost:3000` for local development) |
| `PAWTIFY_BASE_URL` | *(unset)* | Overrides the primary download base URL checked first by `install.sh` and `install.ps1` (useful for self-hosted mirrors, e.g., `http://localhost:3000/cli`) |

Example running against a local Pawtify server:

```bash
PAWTIFY_API_URL=http://localhost:3000 pawtify "daft punk"
```

Example installing from a local Pawtify server:

```bash
PAWTIFY_BASE_URL=http://localhost:3000/cli curl -fsSL http://localhost:3000/install.sh | bash
```

---

## Usage & CLI Flags

```bash
pawtify                    # Launch the interactive TUI on the Home tab
pawtify "lofi beats"       # Launch directly into Search with an initial query
pawtify --doctor           # Verify Python, Textual, requests, Pillow, yt-dlp, and mpv/ffplay
pawtify --update           # Update Pawtify CLI in place via curl
pawtify --version          # Print installed CLI version (also: -V)
pawtify --help             # Show CLI help and exit (also: -h)
```

---

## Keyboard Shortcuts & Mouse Controls

All interactive controls also support clicking / tapping directly in the terminal.

| Key / Input | Action |
| :--- | :--- |
| `1` | Switch to **Home** tab (curated mood cards: Lo-Fi Chill, Bollywood, Phonk Drift, Trending) |
| `2` or `/` | Switch to **Search** tab and focus search input |
| `3` | Switch to **Library** tab (Liked Songs & Recent History) |
| `4` | Switch to **Settings** tab |
| `f` or Click Mini-Player | Open **Fullscreen Player** |
| `Esc` or `⌄` | Minimize Fullscreen Player (or blur Search input) |
| `Space` | Play / Pause |
| `n` | Next track |
| `p` | Previous track |
| `s` | Toggle Shuffle |
| `r` | Toggle Repeat |
| `l` | Toggle Synced Lyrics view (LRCLIB) |
| `m` | Mute / Unmute |
| `−` / `+` buttons or Click Volume Bar | Adjust playback volume (0–100%) |
| Click Scrubber Bar | Seek to any timestamp (`mpv` backend) |
| `◈ 1x` button | Cycle playback speed (`1x` → `1.25x` → `1.5x` → `0.75x`) |
| `♡` / `♥` button | Like / Unlike current track |
| `+ Queue` / `≡ Queue` | Append selected track to queue / Toggle fullscreen queue drawer |
| `q` | Cleanly stop playback, release wake-lock, and quit |

---

## Settings, Audio Quality & Backups

Inside the **Settings** (`4`) tab you can configure:

- **Audio Quality Profile** (cycled via the quality pill):
  - **Best Opus** — `bestaudio[acodec=opus]/bestaudio/best` (default, highest quality)
  - **M4A Std** — `bestaudio[ext=m4a]/bestaudio/best` (broad compatibility)
  - **Data Saver** — `worstaudio[abr>=48]/worstaudio/bestaudio` (low bandwidth)
- **Terminal Album Art:** Toggle true-color Unicode half-block cover art `ON` / `OFF`.
- **Export JSON:** Saves a timestamped backup of your library and settings into `~/.pawtify/backups/` (and also mirrors it to `/sdcard/Download/` when running on Android/Termux).
- **Restore Latest:** Restores your most recent backup from `~/.pawtify/backups/`.

---

## File Locations & Directory Layout

### Installed Runtime Files

```text
~/.pawtify/
├── cli/
│   ├── pawtify.py           # Main Textual TUI, mpv IPC controller & LRCLIB lyrics client
│   └── requirements.txt     # Pinned minimum dependency list
├── venv/                    # Isolated Python virtual environment (non-Termux platforms)
├── bin/
│   └── pawtify.cmd          # Windows launcher (Windows only)
├── backups/                 # Timestamped JSON library backups
└── library.json             # Local Liked tracks, Recent history, and Settings
```

- **Unix Launcher:** `~/.local/bin/pawtify` (or `$PREFIX/bin/pawtify` on Termux)
- **Legacy Migration:** Existing `~/.pawtify_data.json` or `~/.pawtify_favs.json` files from older versions are automatically migrated to `~/.pawtify/library.json` on first launch.

### Repository `cli/` Directory

```text
cli/
├── README.md                # Full CLI setup, configuration, and troubleshooting guide (this file)
├── install.sh               # Universal curl installer for Linux, macOS, Termux, WSL, Git Bash
├── install.ps1              # Universal curl.exe installer for Windows PowerShell
├── pawtify.py               # Standalone CLI application
├── requirements.txt         # Python dependencies
└── setup_guide.md           # Quick-reference setup sheet
```

---

## Updating & Uninstalling

### Update

**Linux / macOS / Termux / WSL:**
```bash
pawtify --update
```
*(Or re-run the `curl ... | bash` install command.)*

**Windows (PowerShell):**
```powershell
curl.exe -fsSL https://pawtify-meow.vercel.app/install.ps1 | powershell -Command -
```

### Uninstall

**Linux / macOS / Termux / WSL:**
```bash
curl -fsSL https://pawtify-meow.vercel.app/install.sh | bash -s -- --uninstall
```
This removes the `pawtify` launcher, `~/.pawtify/cli/`, and `~/.pawtify/venv/`, while keeping `~/.pawtify/library.json` and `~/.pawtify/backups/` intact. To wipe your local library as well, run `rm -rf ~/.pawtify`.

**Windows (PowerShell):**
```powershell
Remove-Item -Recurse -Force "$HOME\.pawtify\cli", "$HOME\.pawtify\venv", "$HOME\.pawtify\bin"
```
*(Your library at `%USERPROFILE%\.pawtify\library.json` is preserved unless you remove `%USERPROFILE%\.pawtify` entirely.)*

---

## Troubleshooting

### 1. Run Diagnostics First

```bash
pawtify --doctor
```

This checks Python version, `textual`, `requests`, `Pillow`, `yt-dlp`, audio backend (`mpv` / `ffplay`), and storage path.

### 2. `pawtify: command not found` After Install

Your current terminal session has not loaded the updated `PATH` yet:

```bash
export PATH="$HOME/.local/bin:$PATH"
```

Open a new terminal window or run `source ~/.bashrc` (or `source ~/.zshrc`). On Windows, close and reopen PowerShell / Windows Terminal.

### 3. No Audio / Limited Controls (`ffplay` Fallback)

`mpv` is required for real-time seeking, speed changes, and live volume control. If `pawtify --doctor` shows `ffplay` or no audio backend:

- **Debian/Ubuntu:** `sudo apt install mpv`
- **Arch:** `sudo pacman -S mpv`
- **Fedora:** `sudo dnf install mpv`
- **macOS:** `brew install mpv`
- **Termux:** `pkg install mpv`
- **Windows:** `winget install shinchiro.mpv`

### 4. Playback Fails or YouTube Streams Stop Resolving

YouTube frequently updates its streaming signatures. Update `yt-dlp` inside Pawtify's isolated environment by running:

```bash
pawtify --update
```

Or manually upgrade `yt-dlp`:

```bash
~/.pawtify/venv/bin/pip install --upgrade yt-dlp
```

### 5. Album Art Looks Distorted or Missing

- Make sure your terminal supports **24-bit TrueColor** and UTF-8 Unicode block characters (`▀`, `▄`).
- Check `pawtify --doctor` to confirm `Pillow` is installed (on Termux, run `pkg install python-pillow`).
- You can toggle album art off anytime under **Settings (`4`) → Album Art → OFF**.

### 6. Externally-Managed Python Environment (PEP 668 Error)

Modern Debian, Ubuntu, Fedora, and Arch systems block global `pip install`. Always use the universal `curl` installer (`install.sh`), which automatically isolates dependencies inside `~/.pawtify/venv/` and bootstraps `pip` without needing `sudo` or `--break-system-packages`.
