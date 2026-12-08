# Pawtify CLI

Terminal music streaming client for **Termux (Android)**, **Linux**, **macOS**, and **Windows**.
Part of [Pawtify](https://github.com/pawjects/Pawtify) by [@pawjects](https://github.com/pawjects).

---

## Universal `curl` Install

### Linux / macOS / Termux / WSL / Git Bash
```bash
curl -fsSL https://pawtify-meow.vercel.app/install.sh | bash
```
Or directly from GitHub:
```bash
curl -fsSL https://raw.githubusercontent.com/pawjects/Pawtify/main/cli/install.sh | bash
```

What the universal installer does automatically:
- Downloads only `pawtify.py` and `requirements.txt` into `~/.pawtify/cli/`
- Creates a PEP 668–safe isolated virtual environment at `~/.pawtify/venv/` (automatically bootstrapping `pip` if `ensurepip` is missing—no `sudo` required)
- Installs `mpv` when package permissions allow (and falls back cleanly to `ffplay` if available)
- Installs a global `pawtify` command in `~/.local/bin/pawtify` (or `$PREFIX/bin/pawtify` on Termux) and configures `PATH`
- Verifies your setup with `pawtify --doctor`

### Windows (PowerShell)
```powershell
curl.exe -fsSL https://pawtify-meow.vercel.app/install.ps1 | powershell -Command -
```
(Optional for full seek/speed/volume controls on Windows: `winget install shinchiro.mpv`)

### Update or Uninstall via `curl`
```bash
# Update in place
pawtify --update

# Uninstall (preserves ~/.pawtify/library.json)
curl -fsSL https://pawtify-meow.vercel.app/install.sh | bash -s -- --uninstall
```

---

## CLI Commands & Flags

```bash
pawtify                  # Launch interactive TUI
pawtify "daft punk"      # Open Search directly for a query
pawtify --doctor         # Check Python, dependencies, and audio backend
pawtify --update         # Self-update via curl
pawtify --version        # Print installed CLI version
```

---

## Data & Backups

User data is stored locally in `~/.pawtify/`:
* `~/.pawtify/library.json` — Liked tracks, history, and playback settings
* `~/.pawtify/backups/` — Timestamped JSON backups created via **Settings → Export JSON** (also mirrored to `/sdcard/Download/` on Android)

---

## Controls

| Key / Tap | Action |
| :--- | :--- |
| `1` – `4` | Switch tabs (`Home`, `Search`, `Library`, `Settings`) |
| `/` | Open Search |
| `Tap Mini-Player` / `f` | Open Fullscreen Player |
| `⌄` / `Esc` | Minimize Fullscreen Player (or exit search input) |
| `Space` | Play / Pause |
| `n` / `p` | Next / Previous track |
| `s` / `r` | Toggle Shuffle / Repeat |
| `l` | Toggle Synced Lyrics (LRCLIB) |
| `m` / `−` / `+` | Mute / Volume Down / Volume Up |
| `Click Scrubber` | Seek to timestamp |
| `q` | Quit |