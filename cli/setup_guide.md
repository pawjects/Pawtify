# Pawtify CLI

Terminal music streaming client for **Termux (Android)**, **Linux**, **macOS**, and **Windows**.
Part of [Pawtify](https://github.com/pawjects/Pawtify) by [@pawjects](https://github.com/pawjects).

---

## Quick Install (`curl`)

Downloads only the `cli/` files without cloning the rest of the repository.

### One-Line Setup (Termux / Linux / macOS)
```bash
curl -fsSL https://raw.githubusercontent.com/pawjects/Pawtify/main/cli/install.sh | bash
```

### Manual `curl` Setup
```bash
mkdir -p ~/pawtify-cli && cd ~/pawtify-cli
curl -fsSLO https://raw.githubusercontent.com/pawjects/Pawtify/main/cli/pawtify.py \
          -O https://raw.githubusercontent.com/pawjects/Pawtify/main/cli/requirements.txt
```

#### Termux (Android)
Run inside native Termux (not `proot` Ubuntu) for direct hardware audio:
```bash
termux-setup-storage
pkg update && pkg upgrade -y
pkg install -y python mpv python-pillow
pip install -r requirements.txt
python pawtify.py
```

#### Debian / Ubuntu
```bash
sudo apt update && sudo apt install -y python3 python3-pip mpv
pip install --user -r requirements.txt
python3 pawtify.py
```

#### Arch Linux
```bash
sudo pacman -S --noconfirm python python-pip mpv
pip install --user -r requirements.txt
python3 pawtify.py
```

#### macOS
```bash
brew install python mpv
pip3 install -r requirements.txt
python3 pawtify.py
```

#### Windows (PowerShell)
```powershell
winget install mpv.net
mkdir $HOME\pawtify-cli; cd $HOME\pawtify-cli
curl.exe -fsSLO https://raw.githubusercontent.com/pawjects/Pawtify/main/cli/pawtify.py -O https://raw.githubusercontent.com/pawjects/Pawtify/main/cli/requirements.txt
pip install -r requirements.txt
python pawtify.py
```

On Unix systems, running `pawtify.py` once copies the executable to `$PREFIX/bin/pawtify` or `~/.local/bin/pawtify` so you can launch it from anywhere with:

```bash
pawtify
```

---

## Data & Backups

User data is stored in `~/.pawtify/`:
* `~/.pawtify/library.json` — Liked tracks, history, and playback settings
* `~/.pawtify/backups/` — Timestamped JSON backups created via **Settings → Export JSON** (also mirrored to `/sdcard/Download/` on Android)

---

## Controls

| Key / Tap | Action |
| :--- | :--- |
| `1` – `4` | Switch tabs (`Home`, `Search`, `Library`, `Settings`) |
| `/` | Open Search |
| `Tap Mini-Player` / `f` | Open Fullscreen Player |
| `⌄` / `Esc` | Minimize Fullscreen Player |
| `Space` | Play / Pause |
| `n` / `p` | Next / Previous track |
| `s` / `r` | Toggle Shuffle / Repeat |
| `l` | Toggle Synced Lyrics (LRCLIB) |
| `Click Scrubber` | Seek to timestamp |
| `q` | Quit |