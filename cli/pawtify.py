#!/usr/bin/env python3
"""
Pawtify CLI — Terminal music streaming client
Part of Pawtify by @pawjects (https://github.com/pawjects/Pawtify)
"""

from datetime import datetime
import io
import json
import os
import random
import re
import shutil
import socket
import stat
import subprocess
import tempfile
import webbrowser
import requests
from textual import events, on, work
from textual.app import App, ComposeResult
from textual.containers import Horizontal, Vertical
from textual.widgets import Button, Input, ListItem, ListView, Static

try:
    from PIL import Image
    HAS_PIL = True
except ImportError:
    HAS_PIL = False

IS_WIN = os.name == "nt"
IPC_ADDR = "127.0.0.1:41982" if IS_WIN else os.path.join(tempfile.gettempdir(), "mpv-pawtify.sock")

APP_DIR = os.path.expanduser("~/.pawtify")
BACKUP_DIR = os.path.join(APP_DIR, "backups")
DATA_FILE = os.path.join(APP_DIR, "library.json")

PAWJECTS_URL = "https://github.com/pawjects"
REPO_URL = "https://github.com/pawjects/Pawtify"

HOME_CARDS = {
    "card-lofi": ("Lo-Fi Chill", "Focus & Study", "lofi hip hop beats to relax study"),
    "card-bolly": ("Bollywood", "Romantic Hits", "latest bollywood romantic hit songs"),
    "card-phonk": ("Phonk Drift", "Heavy Bass", "brazilian phonk drift bass boosted"),
    "card-trend": ("Trending", "Top India", "top trending songs india youtube music"),
}

QUALITY_PROFILES = [
    ("Best Opus", "bestaudio[acodec=opus]/bestaudio/best"),
    ("M4A Std", "bestaudio[ext=m4a]/bestaudio/best"),
    ("Data Saver", "worstaudio[abr>=48]/worstaudio/bestaudio"),
]


def init_storage() -> None:
    os.makedirs(APP_DIR, exist_ok=True)
    os.makedirs(BACKUP_DIR, exist_ok=True)

    legacy_main = os.path.expanduser("~/.pawtify_data.json")
    legacy_favs = os.path.expanduser("~/.pawtify_favs.json")
    if not os.path.exists(DATA_FILE):
        if os.path.exists(legacy_main):
            try:
                shutil.copy2(legacy_main, DATA_FILE)
            except Exception:
                pass
        elif os.path.exists(legacy_favs):
            try:
                with open(legacy_favs) as f:
                    old_favs = json.load(f)
                for k, v in old_favs.items():
                    if isinstance(v, dict):
                        v.setdefault("id", k)
                with open(DATA_FILE, "w") as out:
                    json.dump({"liked": old_favs, "recent": [], "settings": {}}, out, indent=2)
            except Exception:
                pass


def self_install() -> None:
    if IS_WIN:
        return
    prefix = os.environ.get("PREFIX", "")
    if prefix and os.path.isdir(os.path.join(prefix, "bin")):
        bin_dir = os.path.join(prefix, "bin")
    else:
        bin_dir = os.path.expanduser("~/.local/bin")
        os.makedirs(bin_dir, exist_ok=True)

    target = os.path.join(bin_dir, "pawtify")
    src = os.path.abspath(__file__)
    if src != target:
        try:
            shutil.copy2(src, target)
            os.chmod(target, os.stat(target).st_mode | stat.S_IEXEC)
        except Exception:
            pass


def set_wake_lock(enable: bool) -> None:
    cmd = "termux-wake-lock" if enable else "termux-wake-unlock"
    if shutil.which(cmd):
        subprocess.run([cmd], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)


def open_external_url(url: str) -> None:
    if shutil.which("termux-open-url"):
        subprocess.run(["termux-open-url", url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
    else:
        try:
            webbrowser.open(url)
        except Exception:
            pass


def parse_lrc(lrc_text: str) -> list[tuple[float, str]]:
    lines = []
    pat = re.compile(r"\[(\d+):(\d+(?:\.\d+)?)\](.*)")
    for raw in lrc_text.splitlines():
        m = pat.match(raw.strip())
        if m:
            lines.append((int(m.group(1)) * 60 + float(m.group(2)), m.group(3).strip() or "♪"))
    return sorted(lines, key=lambda x: x[0])


def image_to_halfblocks(img_bytes: bytes, width: int, height_chars: int) -> str:
    if not HAS_PIL or width < 4 or height_chars < 2:
        return ""
    img = Image.open(io.BytesIO(img_bytes)).convert("RGB")
    w, h = img.size
    side = min(w, h)
    img = img.crop(((w - side) // 2, (h - side) // 2, (w + side) // 2, (h + side) // 2))
    img = img.resize((width, height_chars * 2), Image.Resampling.LANCZOS)
    px = img.load()

    rows = []
    for y in range(0, height_chars * 2, 2):
        line = []
        for x in range(width):
            r1, g1, b1 = px[x, y]
            r2, g2, b2 = px[x, y + 1]
            line.append(f"[#{r1:02x}{g1:02x}{b1:02x} on #{r2:02x}{g2:02x}{b2:02x}]▀[/]")
        rows.append("".join(line))
    return "\n".join(rows)


class SquigglyScrubber(Static):
    def __init__(self, *args, **kwargs) -> None:
        super().__init__(*args, **kwargs)
        self.pos = 0.0
        self.dur = 0.0
        self.phase = 0.0

    def update_state(self, pos: float, dur: float, active: bool = False) -> None:
        self.pos = pos
        self.dur = dur
        if active:
            self.phase += 0.45
        w = max(14, self.size.width)
        ratio = min(1.0, max(0.0, pos / dur)) if dur > 0 else 0.0
        idx = min(w - 1, int(round(ratio * (w - 1))))

        chars = []
        for i in range(w):
            if i < idx:
                ch = "〜" if int((i + self.phase) % 2) == 0 else "〰"
                chars.append(f"[b #1ED760]{ch}[/]")
            elif i == idx:
                chars.append("[b #1ED760]┃[/]")
            else:
                chars.append("[#26302A]─[/]")
        self.update("".join(chars))

    def on_click(self, event: events.Click) -> None:
        if self.dur > 0 and self.size.width > 0:
            ratio = min(1.0, max(0.0, event.x / self.size.width))
            self.app.seek_to(ratio * self.dur)


class VolumeSlider(Static):
    def __init__(self, *args, **kwargs) -> None:
        super().__init__(*args, **kwargs)
        self.vol = 100

    def render_vol(self, vol: int) -> None:
        self.vol = vol
        w = max(10, self.size.width)
        idx = min(w - 1, int(round((vol / 100.0) * (w - 1))))
        left = "━" * idx
        right = "─" * (w - 1 - idx)
        self.update(f"[#FFFFFF]{left}[/][b #1ED760]◉[/][#26302A]{right}[/]")

    def on_click(self, event: events.Click) -> None:
        if self.size.width > 0:
            pct = int(round(min(1.0, max(0.0, event.x / self.size.width)) * 100))
            self.app.set_volume(pct)


class MiniPlayerBar(Horizontal):
    def on_click(self, event: events.Click) -> None:
        if not isinstance(event.widget, Button):
            self.app.open_fullscreen_player()


class HomeCard(Vertical):
    def __init__(self, title: str, subtitle: str, **kwargs) -> None:
        super().__init__(**kwargs)
        self.card_title = title
        self.card_sub = subtitle

    def compose(self) -> ComposeResult:
        yield Static(f"[b #1ED760]♪ {self.card_title}[/]\n[dim #8A968E]{self.card_sub}[/]")

    def on_click(self) -> None:
        self.app.trigger_home_card(self.id or "")


class TrackItem(ListItem):
    def __init__(self, track: dict, prefix: str = "", active: bool = False) -> None:
        super().__init__()
        self.track = track
        self.prefix = prefix
        self.active = active

    def compose(self) -> ComposeResult:
        title = self.track.get("title", "Unknown")
        artist = self.track.get("artist", "Unknown")
        dur = self.track.get("duration", "??:??")
        color = "#1ED760" if self.active else "#F2F5F3"
        badge = f"[b #1ED760]{self.prefix}[/] " if self.prefix else ""
        yield Static(f"{badge}[b {color}]{title}[/]\n[dim #8A968E]{artist} • {dur}[/]")


class PawtifyCLI(App):
    CSS = """
    Screen {
        background: #030504;
        color: #F2F5F3;
        align: center middle;
    }

    #shell {
        width: 100%;
        max-width: 54;
        height: 100%;
        margin: 1 2;
        padding: 0 1;
        border: round #2A3D33;
        background: #060A08;
    }

    #app-header {
        height: 1;
        margin-top: 1;
        padding: 0 1;
    }
    #header-title {
        width: 1fr;
        color: #1ED760;
        text-style: bold;
    }
    #header-sub {
        width: auto;
        color: #6B7870;
    }

    .page {
        height: 1fr;
        display: none;
    }
    .page.active {
        display: block;
    }

    ListView {
        height: 1fr;
        background: #080E0B;
        border: round #1E2C24;
    }
    ListItem {
        padding: 0 1;
        background: #080E0B;
        border-bottom: solid #111915;
    }
    ListItem.--highlight {
        background: #14261B;
    }

    /* 1. HOME FEED */
    .sec-label {
        height: 1;
        margin: 1 0 0 1;
        color: #A6B3AB;
        text-style: bold;
    }
    .card-grid-row {
        height: 4;
        margin-top: 1;
    }
    HomeCard {
        width: 1fr;
        height: 4;
        margin: 0 1;
        padding: 0 1;
        border: round #22332A;
        background: #0C1410;
        content-align: left middle;
    }
    HomeCard:hover {
        border: round #1ED760;
        background: #122119;
    }
    #home-list {
        margin-top: 1;
    }

    /* 2. SEARCH TAB */
    #search-bar-row {
        height: 3;
        margin-top: 1;
    }
    #search-input {
        width: 1fr;
        height: 3;
        border: round #1ED760;
        background: #060A08;
        color: #FFFFFF;
    }
    #btn-queue-selected {
        min-width: 7;
        width: 7;
        height: 3;
        margin-left: 1;
        background: #101A14;
        color: #1ED760;
        border: round #1ED760;
        padding: 0;
    }
    #btn-queue-selected:focus {
        background: #1ED760;
        color: #060A08;
        text-style: bold;
    }
    #search-status {
        height: 1;
        margin: 0 1;
        color: #7D8A82;
    }

    /* 3. LIBRARY TAB */
    #lib-tabs {
        height: 3;
        margin-top: 1;
    }
    .pill-tab {
        width: 1fr;
        height: 3;
        margin: 0 1;
        background: #0D1511;
        color: #D8E0DB;
        border: round #22332A;
        padding: 0;
    }
    .pill-tab.on {
        background: #142B1D;
        color: #1ED760;
        border: round #1ED760;
        text-style: bold;
    }

    /* 4. SETTINGS TAB */
    .set-card {
        height: auto;
        margin: 1 0 0 0;
        padding: 0 1 1 1;
        background: #0A110D;
        border: round #22332A;
    }
    .set-row {
        height: 3;
        margin-top: 1;
        align: left middle;
    }
    .set-label {
        width: 1fr;
        color: #E4ECE7;
    }
    .pill-action {
        min-width: 13;
        width: 15;
        height: 3;
        background: #101A14;
        color: #1ED760;
        border: round #1ED760;
        padding: 0;
    }
    .pill-action:focus {
        background: #1ED760;
        color: #060A08;
        text-style: bold;
    }
    #set-status {
        height: 1;
        margin: 1 1 0 1;
        color: #1ED760;
    }
    #credits-text {
        height: auto;
        margin-top: 1;
        color: #A6B3AB;
    }
    .link-row {
        height: 3;
        margin-top: 1;
    }
    .pill-link {
        width: 1fr;
        height: 3;
        margin: 0 1;
        background: #101A14;
        color: #E4ECE7;
        border: round #26382E;
        padding: 0;
    }
    .pill-link:focus {
        background: #1ED760;
        color: #060A08;
        border: round #1ED760;
        text-style: bold;
    }

    /* FULLSCREEN PLAYER */
    #player-top-bar {
        height: 3;
        align: left middle;
    }
    #btn-minimize {
        min-width: 6;
        width: 6;
        height: 3;
        background: #0D1511;
        color: #E4ECE7;
        border: round #24362C;
        padding: 0;
    }
    #btn-minimize:focus {
        border: round #1ED760;
        color: #1ED760;
    }
    #player-top-label {
        width: 1fr;
        text-align: center;
        color: #8A968E;
        text-style: bold;
    }
    #btn-player-q {
        min-width: 8;
        width: 9;
        height: 3;
        background: #0D1511;
        color: #E4ECE7;
        border: round #24362C;
        padding: 0;
    }
    #btn-player-q.on {
        border: round #1ED760;
        color: #1ED760;
    }

    #art-card {
        height: 1fr;
        min-height: 4;
        margin: 0 1;
        border: round #24362C;
        background: #101814;
        align: center middle;
        content-align: center middle;
    }
    #art-card.hidden {
        display: none;
    }
    #art-view {
        width: 100%;
        content-align: center middle;
        text-align: center;
    }

    #lyrics-card {
        height: 1fr;
        min-height: 4;
        margin: 0 1;
        border: round #1ED760;
        background: #0B140E;
        padding: 0 1;
        align: center middle;
        display: none;
    }
    #lyrics-card.visible {
        display: block;
    }
    #lyrics-text {
        height: 1fr;
        content-align: center middle;
        text-align: center;
    }

    #pqueue-card {
        height: 1fr;
        min-height: 4;
        margin: 0 1;
        border: round #1ED760;
        background: #0A100D;
        padding: 0 1;
        display: none;
    }
    #pqueue-card.visible {
        display: block;
    }
    #pq-top {
        height: 1;
        margin-bottom: 1;
    }
    #pq-label {
        width: 1fr;
        color: #1ED760;
        text-style: bold;
    }
    #btn-pq-clear {
        min-width: 7;
        width: 7;
        height: 1;
        background: #141E18;
        color: #E4ECE7;
        border: none;
        padding: 0;
    }

    #meta-row {
        height: 3;
        margin: 1 1 0 1;
        align: left middle;
    }
    #meta-text {
        width: 1fr;
        height: 2;
    }
    #btn-fav {
        min-width: 5;
        width: 5;
        height: 3;
        background: #0D1511;
        color: #6B7870;
        border: round #22332A;
        padding: 0;
    }
    #btn-fav.on {
        color: #1ED760;
        border: round #1ED760;
    }

    #scrubber {
        height: 1;
        margin: 0 1;
        content-align: center middle;
    }
    #time-row {
        height: 1;
        margin: 0 1;
    }
    #t-cur {
        width: 1fr;
        color: #7D8A82;
    }
    #t-tot {
        width: auto;
        color: #7D8A82;
    }

    #transport-row {
        height: 3;
        margin: 1 0 0 0;
        align: center middle;
    }
    .icon-pill {
        min-width: 5;
        width: 5;
        height: 3;
        background: #0D1511;
        color: #D8E0DB;
        border: round #22332A;
        padding: 0;
    }
    .icon-pill.on {
        color: #1ED760;
        border: round #1ED760;
    }
    .skip-pill {
        min-width: 6;
        width: 6;
        height: 3;
        margin: 0 1;
        background: #131D18;
        color: #FFFFFF;
        border: round #26382E;
        padding: 0;
    }
    .skip-pill:focus {
        border: round #1ED760;
        color: #1ED760;
    }
    #btn-play {
        min-width: 8;
        width: 9;
        height: 3;
        margin: 0 1;
        background: #1ED760;
        color: #060A08;
        border: round #1ED760;
        text-style: bold;
        padding: 0;
    }
    #btn-play:focus {
        background: #4AE882;
        border: round #FFFFFF;
    }

    #pill-row {
        height: 3;
        margin: 1 0 0 0;
        align: center middle;
    }
    .sub-pill {
        width: 1fr;
        min-width: 7;
        height: 3;
        margin: 0 1;
        background: #0D1511;
        color: #E4ECE7;
        border: round #22332A;
        padding: 0;
    }
    .sub-pill.on {
        background: #142B1D;
        color: #1ED760;
        border: round #1ED760;
        text-style: bold;
    }

    #vol-row {
        height: 1;
        margin: 1 1 0 1;
        align: center middle;
    }
    .vol-icon {
        min-width: 3;
        width: 3;
        height: 1;
        background: #060A08;
        color: #9BA8A0;
        border: none;
        padding: 0;
    }
    #vol-slider {
        width: 1fr;
        height: 1;
        margin: 0 1;
        content-align: center middle;
    }

    /* MINI PLAYER + BOTTOM NAV */
    MiniPlayerBar {
        height: 4;
        margin-top: 1;
        padding: 0 1;
        border: round #1ED760;
        background: #0E1813;
        align: left middle;
    }
    MiniPlayerBar.hidden {
        display: none;
    }
    #mini-info {
        width: 1fr;
        height: 2;
    }
    .mini-btn {
        min-width: 5;
        width: 5;
        height: 2;
        margin-left: 1;
        background: #1ED760;
        color: #060A08;
        border: none;
        text-style: bold;
        padding: 0;
    }
    #mini-next {
        background: #18261E;
        color: #FFFFFF;
    }

    #bottom-nav {
        height: 3;
        margin-top: 1;
        align: center middle;
    }
    #bottom-nav.hidden {
        display: none;
    }
    .nav-pill {
        width: 1fr;
        min-width: 6;
        height: 3;
        margin: 0 1;
        background: #0B120E;
        color: #7D8A82;
        border: round #1E2C24;
        padding: 0;
    }
    .nav-pill.on {
        background: #142B1D;
        color: #1ED760;
        border: round #1ED760;
        text-style: bold;
    }
    """

    BINDINGS = [
        ("1", "nav_home", "Home"),
        ("2", "nav_search", "Search"),
        ("3", "nav_library", "Library"),
        ("4", "nav_settings", "Settings"),
        ("f", "open_player", "Fullscreen Player"),
        ("escape", "minimize_player", "Minimize Player"),
        ("/", "nav_search", "Search"),
        ("space", "toggle_pause", "Play/Pause"),
        ("n", "next_track", "Next"),
        ("p", "prev_track", "Prev"),
        ("s", "toggle_shuffle", "Shuffle"),
        ("r", "toggle_repeat", "Repeat"),
        ("l", "toggle_lyrics", "Lyrics"),
        ("q", "quit_app", "Quit"),
    ]

    def __init__(self) -> None:
        super().__init__()
        self.proc: subprocess.Popen | None = None
        self.paused = True
        self.shuffle = False
        self.repeat = False
        self.active_tab = "home"
        self.fullscreen_player = False
        self.player_center = "art"
        self.lib_submode = "liked"
        self.speeds = [1.0, 1.25, 1.5, 0.75]
        self.speed_idx = 0

        self.store = self._load_store()
        cfg = self.store.setdefault("settings", {})
        self.vol: int = int(cfg.get("volume", 100))
        self.quality_idx: int = int(cfg.get("quality_idx", 0)) % len(QUALITY_PROFILES)
        self.show_art: bool = bool(cfg.get("show_art", True))

        self.home_tracks: list[dict] = []
        self.search_tracks: list[dict] = []
        self.queue: list[dict] = list(self.store.get("recent", [])[:10])
        self.q_idx: int = 0 if self.queue else -1
        self.lrc: list[tuple[float, str]] = []
        self.last_art_bytes: bytes | None = None

    def _load_store(self) -> dict:
        if os.path.exists(DATA_FILE):
            try:
                with open(DATA_FILE) as f:
                    data = json.load(f)
                    if isinstance(data, dict):
                        liked = data.get("liked", {})
                        if isinstance(liked, dict):
                            for k, v in liked.items():
                                if isinstance(v, dict):
                                    v.setdefault("id", k)
                        recent = [t for t in data.get("recent", []) if isinstance(t, dict) and t.get("id")]
                        data["liked"] = liked
                        data["recent"] = recent
                        data.setdefault("settings", {})
                        return data
            except Exception:
                pass
        return {"liked": {}, "recent": [], "settings": {}}

    def _save_store(self) -> None:
        self.store["settings"] = {
            "volume": self.vol,
            "quality_idx": self.quality_idx,
            "show_art": self.show_art,
        }
        try:
            with open(DATA_FILE, "w") as f:
                json.dump(self.store, f, indent=2)
        except Exception:
            pass

    def compose(self) -> ComposeResult:
        with Vertical(id="shell"):
            with Horizontal(id="app-header"):
                yield Static("PAWTIFY", id="header-title")
                yield Static("HOME", id="header-sub")

            # 1. HOME FEED
            with Vertical(id="view-home", classes="page active"):
                yield Static("Featured Mixes", classes="sec-label")
                with Horizontal(classes="card-grid-row"):
                    yield HomeCard("Lo-Fi Chill", "Focus & Study", id="card-lofi")
                    yield HomeCard("Bollywood", "Romantic Hits", id="card-bolly")
                with Horizontal(classes="card-grid-row"):
                    yield HomeCard("Phonk Drift", "Heavy Bass", id="card-phonk")
                    yield HomeCard("Trending", "Top India", id="card-trend")
                yield Static("For You & Recent", id="home-feed-title", classes="sec-label")
                yield ListView(id="home-list")

            # 2. SEARCH TAB
            with Vertical(id="view-search", classes="page"):
                with Horizontal(id="search-bar-row"):
                    yield Input(placeholder="Search songs, artists...", id="search-input")
                    yield Button("+ Queue", id="btn-queue-selected")
                yield Static("Press Enter to search YouTube Music", id="search-status")
                yield ListView(id="search-list")

            # 3. LIBRARY TAB
            with Vertical(id="view-library", classes="page"):
                with Horizontal(id="lib-tabs"):
                    yield Button("♥ Liked (0)", id="tab-liked", classes="pill-tab on")
                    yield Button("History (0)", id="tab-recent", classes="pill-tab")
                yield ListView(id="lib-list")

            # 4. SETTINGS TAB
            with Vertical(id="view-settings", classes="page"):
                with Vertical(classes="set-card"):
                    yield Static("[b #1ED760]Playback & Visuals[/]")
                    with Horizontal(classes="set-row"):
                        yield Static("Stream Quality", classes="set-label")
                        yield Button(QUALITY_PROFILES[self.quality_idx][0], id="btn-quality", classes="pill-action")
                    with Horizontal(classes="set-row"):
                        yield Static("Album Cover Art", classes="set-label")
                        yield Button("ON" if self.show_art else "OFF", id="btn-art-toggle", classes="pill-action")

                with Vertical(classes="set-card"):
                    yield Static("[b #1ED760]Storage & Backup[/] [dim](~/.pawtify)[/]")
                    with Horizontal(classes="set-row"):
                        yield Static("Backup Library", classes="set-label")
                        yield Button("Export JSON", id="btn-backup", classes="pill-action")
                    with Horizontal(classes="set-row"):
                        yield Static("Restore Backup", classes="set-label")
                        yield Button("Restore Latest", id="btn-restore", classes="pill-action")

                with Vertical(classes="set-card"):
                    yield Static(
                        "[b #FFFFFF]Pawtify CLI[/] [dim]by[/] [b #1ED760]@pawjects[/]\n"
                        "[dim #8A968E]github.com/pawjects/Pawtify (cli/)[/]",
                        id="credits-text",
                    )
                    with Horizontal(classes="link-row"):
                        yield Button("@pawjects", id="btn-link-org", classes="pill-link")
                        yield Button("Pawtify Repo", id="btn-link-repo", classes="pill-link")

                yield Static("", id="set-status")

            # FULLSCREEN PLAYER
            with Vertical(id="view-player", classes="page"):
                with Horizontal(id="player-top-bar"):
                    yield Button("⌄", id="btn-minimize")
                    yield Static("NOW PLAYING", id="player-top-label")
                    yield Button("≡ Queue", id="btn-player-q")

                with Vertical(id="art-card"):
                    yield Static("[b #1ED760]PAWTIFY[/]\n[dim #8A968E]Ready to stream[/]", id="art-view")

                with Vertical(id="lyrics-card"):
                    yield Static("[dim]No lyrics loaded[/]", id="lyrics-text")

                with Vertical(id="pqueue-card"):
                    with Horizontal(id="pq-top"):
                        yield Static("Up Next", id="pq-label")
                        yield Button("Clear", id="btn-pq-clear")
                    yield ListView(id="pqueue-list")

                with Horizontal(id="meta-row"):
                    yield Static("[b #FFFFFF]Nothing Playing[/]\n[dim #8A968E]Select a track[/]", id="meta-text")
                    yield Button("♡", id="btn-fav")

                yield SquigglyScrubber("[#26302A]──────────────────────────────[/]", id="scrubber")
                with Horizontal(id="time-row"):
                    yield Static("0:00", id="t-cur")
                    yield Static("0:00", id="t-tot")

                with Horizontal(id="transport-row"):
                    yield Button("⇄", id="btn-shuf", classes="icon-pill")
                    yield Button("⏮", id="btn-prev", classes="skip-pill")
                    yield Button("▶", id="btn-play")
                    yield Button("⏭", id="btn-next", classes="skip-pill")
                    yield Button("↻", id="btn-rep", classes="icon-pill")

                with Horizontal(id="pill-row"):
                    yield Button("◈ 1x", id="btn-speed", classes="sub-pill")
                    yield Button("Lyrics", id="btn-lyrics", classes="sub-pill")
                    yield Button("Art", id="btn-art-mode", classes="sub-pill on")

                with Horizontal(id="vol-row"):
                    yield Button("−", id="btn-mute", classes="vol-icon")
                    yield VolumeSlider("[#FFFFFF]━━━━━━━━━━━━━━[/][b #1ED760]◉[/]", id="vol-slider")
                    yield Button("+", id="btn-maxvol", classes="vol-icon")

            # MINI PLAYER
            with MiniPlayerBar(id="mini-player", classes="hidden"):
                yield Static("[b #1ED760]♪ Not playing[/]\n[dim #8A968E]Tap to expand player[/]", id="mini-info")
                yield Button("▶", id="mini-play", classes="mini-btn")
                yield Button("⏭", id="mini-next", classes="mini-btn")

            # 4-TAB BOTTOM NAVIGATION
            with Horizontal(id="bottom-nav"):
                yield Button("Home", id="nav-home", classes="nav-pill on")
                yield Button("Search", id="nav-search", classes="nav-pill")
                yield Button("Library", id="nav-library", classes="nav-pill")
                yield Button("Settings", id="nav-settings", classes="nav-pill")

    def on_mount(self) -> None:
        set_wake_lock(True)
        self.call_after_refresh(lambda: self.query_one("#vol-slider", VolumeSlider).render_vol(self.vol))
        self.set_interval(0.2, self.tick)

        seed = list(self.store["recent"])
        for vid, item in self.store["liked"].items():
            if not any(t["id"] == vid for t in seed):
                seed.append(item)
        if seed:
            self.home_tracks = seed[:20]
            self._render_list("#home-list", self.home_tracks)
        else:
            self.query_one("#home-feed-title", Static).update("Loading Trending India...")
            self.fetch_tracks("top trending songs india youtube music", target="home")

        self._refresh_queue_ui()
        self._refresh_library_ui()
        self._sync_mini_player()

    def on_resize(self) -> None:
        self.query_one("#vol-slider", VolumeSlider).render_vol(self.vol)
        if self.last_art_bytes and self.fullscreen_player and self.player_center == "art":
            self._render_cached_art()

    def _sync_chrome(self) -> None:
        header = self.query_one("#app-header", Horizontal)
        nav = self.query_one("#bottom-nav", Horizontal)
        mini = self.query_one("#mini-player", MiniPlayerBar)
        player_view = self.query_one("#view-player", Vertical)

        if self.fullscreen_player:
            header.display = False
            nav.add_class("hidden")
            mini.add_class("hidden")
            for name in ["home", "search", "library", "settings"]:
                self.query_one(f"#view-{name}", Vertical).remove_class("active")
            player_view.add_class("active")
            if self.last_art_bytes and self.player_center == "art":
                self.call_after_refresh(self._render_cached_art)
        else:
            header.display = True
            nav.remove_class("hidden")
            player_view.remove_class("active")
            for name in ["home", "search", "library", "settings"]:
                self.query_one(f"#view-{name}", Vertical).set_class(name == self.active_tab, "active")
                self.query_one(f"#nav-{name}", Button).set_class(name == self.active_tab, "on")
            has_track = 0 <= self.q_idx < len(self.queue)
            mini.set_class(not has_track, "hidden")

    def switch_tab(self, tab: str) -> None:
        self.active_tab = tab
        self.fullscreen_player = False
        titles = {
            "home": "HOME",
            "search": "SEARCH",
            "library": "LIBRARY",
            "settings": "SETTINGS",
        }
        self.query_one("#header-sub", Static).update(titles.get(tab, ""))
        self._sync_chrome()

        if tab == "search":
            self.query_one("#search-input", Input).focus()
        elif tab == "library":
            self._refresh_library_ui()

    def open_fullscreen_player(self) -> None:
        self.fullscreen_player = True
        self._sync_chrome()

    def action_open_player(self) -> None:
        if self.queue:
            self.open_fullscreen_player()

    @on(Button.Pressed, "#btn-minimize")
    def action_minimize_player(self) -> None:
        if self.fullscreen_player:
            self.fullscreen_player = False
            self._sync_chrome()

    @on(Button.Pressed, "#nav-home")
    def action_nav_home(self) -> None:
        self.switch_tab("home")

    @on(Button.Pressed, "#nav-search")
    def action_nav_search(self) -> None:
        self.switch_tab("search")

    @on(Button.Pressed, "#nav-library")
    def action_nav_library(self) -> None:
        self.switch_tab("library")

    @on(Button.Pressed, "#nav-settings")
    def action_nav_settings(self) -> None:
        self.switch_tab("settings")

    def set_player_center(self, mode: str) -> None:
        self.player_center = mode
        self.query_one("#art-card", Vertical).set_class(mode != "art", "hidden")
        self.query_one("#lyrics-card", Vertical).set_class(mode == "lyrics", "visible")
        self.query_one("#pqueue-card", Vertical).set_class(mode == "queue", "visible")

        self.query_one("#btn-art-mode", Button).set_class(mode == "art", "on")
        self.query_one("#btn-lyrics", Button).set_class(mode == "lyrics", "on")
        self.query_one("#btn-player-q", Button).set_class(mode == "queue", "on")

        if mode == "art" and self.last_art_bytes:
            self.call_after_refresh(self._render_cached_art)
        elif mode == "queue":
            self._refresh_queue_ui()

    @on(Button.Pressed, "#btn-art-mode")
    def on_art_mode(self) -> None:
        self.set_player_center("art")

    @on(Button.Pressed, "#btn-lyrics")
    def action_toggle_lyrics(self) -> None:
        self.set_player_center("lyrics" if self.player_center != "lyrics" else "art")

    @on(Button.Pressed, "#btn-player-q")
    def on_player_queue_toggle(self) -> None:
        self.set_player_center("queue" if self.player_center != "queue" else "art")

    def _render_list(self, selector: str, tracks: list[dict], active_id: str = "") -> None:
        lv = self.query_one(selector, ListView)
        lv.clear()
        for i, tr in enumerate(tracks, 1):
            is_cur = bool(active_id and tr.get("id") == active_id)
            prefix = "▶" if is_cur else f"{i}."
            lv.append(TrackItem(tr, prefix=prefix, active=is_cur))

    @work(thread=True)
    def fetch_tracks(self, query: str, target: str = "search") -> None:
        res = subprocess.run(
            ["yt-dlp", f"ytsearch15:{query} audio", "--dump-json", "--flat-playlist", "--no-warnings"],
            capture_output=True,
            text=True,
        )
        items = []
        for line in res.stdout.strip().splitlines():
            try:
                d = json.loads(line)
                vid = d.get("id", "")
                if vid:
                    items.append(
                        {
                            "id": vid,
                            "title": d.get("title", "Unknown"),
                            "artist": d.get("uploader", "Unknown"),
                            "duration": d.get("duration_string", "??:??"),
                        }
                    )
            except Exception:
                pass
        self.call_from_thread(self._on_tracks_loaded, items, target)

    def _on_tracks_loaded(self, items: list[dict], target: str) -> None:
        if target == "home":
            self.home_tracks = items
            self._render_list("#home-list", items)
        else:
            self.search_tracks = items
            self.query_one("#search-status", Static).update(
                f"{len(items)} results • Enter: Play | + Queue: Add"
            )
            self._render_list("#search-list", items)
            if items:
                self.query_one("#search-list", ListView).focus()

    def trigger_home_card(self, card_id: str) -> None:
        if card_id in HOME_CARDS:
            title, _, q = HOME_CARDS[card_id]
            self.query_one("#home-feed-title", Static).update(f"Mix: {title} (Loading...)")
            self.fetch_tracks(q, target="home")

    @on(ListView.Selected, "#home-list")
    def on_home_pick(self, event: ListView.Selected) -> None:
        lv = self.query_one("#home-list", ListView)
        if lv.index is not None and 0 <= lv.index < len(self.home_tracks):
            self.queue = list(self.home_tracks)
            self.play_queue_index(lv.index)
            self.open_fullscreen_player()

    @on(Input.Submitted, "#search-input")
    def on_search_submit(self, event: Input.Submitted) -> None:
        q = event.value.strip()
        if q:
            self.query_one("#search-status", Static).update(f"Searching '{q}'...")
            self.fetch_tracks(q, target="search")

    @on(ListView.Selected, "#search-list")
    def on_search_pick(self, event: ListView.Selected) -> None:
        lv = self.query_one("#search-list", ListView)
        if lv.index is not None and 0 <= lv.index < len(self.search_tracks):
            picked = self.search_tracks[lv.index]
            self.queue.append(picked)
            self.play_queue_index(len(self.queue) - 1)
            self.open_fullscreen_player()

    @on(Button.Pressed, "#btn-queue-selected")
    def on_add_to_queue(self) -> None:
        lv = self.query_one("#search-list", ListView)
        if lv.index is not None and 0 <= lv.index < len(self.search_tracks):
            tr = self.search_tracks[lv.index]
            self.queue.append(tr)
            self._refresh_queue_ui()
            self._sync_mini_player()
            self.query_one("#search-status", Static).update(f"[#1ED760]+ Queued:[/] {tr['title'][:26]}")

    def _refresh_queue_ui(self) -> None:
        self.query_one("#pq-label", Static).update(f"Up Next ({len(self.queue)})")
        cur_id = self.queue[self.q_idx]["id"] if 0 <= self.q_idx < len(self.queue) else ""
        self._render_list("#pqueue-list", self.queue, active_id=cur_id)

    @on(ListView.Selected, "#pqueue-list")
    def on_queue_pick(self, event: ListView.Selected) -> None:
        lv = self.query_one("#pqueue-list", ListView)
        if lv.index is not None and 0 <= lv.index < len(self.queue):
            self.play_queue_index(lv.index)
            self.set_player_center("art")

    @on(Button.Pressed, "#btn-pq-clear")
    def on_queue_clear(self) -> None:
        self.queue.clear()
        self.q_idx = -1
        self._refresh_queue_ui()
        self._sync_mini_player()

    def _refresh_library_ui(self) -> None:
        liked_list = list(self.store["liked"].values())
        recent_list = list(self.store["recent"])
        self.query_one("#tab-liked", Button).label = f"♥ Liked ({len(liked_list)})"
        self.query_one("#tab-recent", Button).label = f"History ({len(recent_list)})"
        self.query_one("#tab-liked", Button).set_class(self.lib_submode == "liked", "on")
        self.query_one("#tab-recent", Button).set_class(self.lib_submode == "recent", "on")

        active_items = liked_list if self.lib_submode == "liked" else recent_list
        cur_id = self.queue[self.q_idx]["id"] if 0 <= self.q_idx < len(self.queue) else ""
        self._render_list("#lib-list", active_items, active_id=cur_id)

    @on(Button.Pressed, "#tab-liked")
    def on_lib_liked(self) -> None:
        self.lib_submode = "liked"
        self._refresh_library_ui()

    @on(Button.Pressed, "#tab-recent")
    def on_lib_recent(self) -> None:
        self.lib_submode = "recent"
        self._refresh_library_ui()

    @on(ListView.Selected, "#lib-list")
    def on_lib_pick(self, event: ListView.Selected) -> None:
        items = list(self.store["liked"].values()) if self.lib_submode == "liked" else list(self.store["recent"])
        lv = self.query_one("#lib-list", ListView)
        if lv.index is not None and 0 <= lv.index < len(items):
            self.queue = list(items)
            self.play_queue_index(lv.index)
            self.open_fullscreen_player()

    @on(Button.Pressed, "#btn-quality")
    def on_toggle_quality(self) -> None:
        self.quality_idx = (self.quality_idx + 1) % len(QUALITY_PROFILES)
        label = QUALITY_PROFILES[self.quality_idx][0]
        self.query_one("#btn-quality", Button).label = label
        self._save_store()
        self.query_one("#set-status", Static).update(f"Audio quality: {label}")

    @on(Button.Pressed, "#btn-art-toggle")
    def on_toggle_art(self) -> None:
        self.show_art = not self.show_art
        self.query_one("#btn-art-toggle", Button).label = "ON" if self.show_art else "OFF"
        self._save_store()
        if not self.show_art:
            self.query_one("#art-view", Static).update("[b #1ED760]PAWTIFY[/]\n[dim #8A968E]Cover art disabled[/]")
        elif self.last_art_bytes:
            self._render_cached_art()

    @on(Button.Pressed, "#btn-backup")
    def on_export_backup(self) -> None:
        self._save_store()
        stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
        fname = f"pawtify_backup_{stamp}.json"
        dest = os.path.join(BACKUP_DIR, fname)
        try:
            shutil.copy2(DATA_FILE, dest)
            extra = ""
            dl_dir = "/sdcard/Download"
            if os.path.isdir(dl_dir):
                shutil.copy2(DATA_FILE, os.path.join(dl_dir, fname))
                extra = " + Download"
            self.query_one("#set-status", Static).update(f"Saved: {fname}{extra}")
        except Exception as e:
            self.query_one("#set-status", Static).update(f"Backup error: {e}")

    @on(Button.Pressed, "#btn-restore")
    def on_restore_backup(self) -> None:
        try:
            files = sorted(
                [os.path.join(BACKUP_DIR, f) for f in os.listdir(BACKUP_DIR) if f.endswith(".json")],
                reverse=True,
            )
            if not files:
                self.query_one("#set-status", Static).update("No backups in ~/.pawtify/backups/")
                return
            shutil.copy2(files[0], DATA_FILE)
            self.store = self._load_store()
            self._refresh_library_ui()
            self.query_one("#set-status", Static).update(f"Restored: {os.path.basename(files[0])}")
        except Exception as e:
            self.query_one("#set-status", Static).update(f"Restore error: {e}")

    @on(Button.Pressed, "#btn-link-org")
    def on_open_org(self) -> None:
        open_external_url(PAWJECTS_URL)
        self.query_one("#set-status", Static).update(f"Opened {PAWJECTS_URL}")

    @on(Button.Pressed, "#btn-link-repo")
    def on_open_repo(self) -> None:
        open_external_url(REPO_URL)
        self.query_one("#set-status", Static).update(f"Opened {REPO_URL}")

    def _sync_mini_player(self) -> None:
        has_track = 0 <= self.q_idx < len(self.queue)
        mini = self.query_one("#mini-player", MiniPlayerBar)
        if has_track:
            tr = self.queue[self.q_idx]
            title = tr["title"][:24] + ("…" if len(tr["title"]) > 24 else "")
            artist = tr["artist"][:24] + ("…" if len(tr["artist"]) > 24 else "")
            self.query_one("#mini-info", Static).update(
                f"[b #1ED760]♪[/] [b #FFFFFF]{title}[/]\n[dim #8A968E]  {artist}[/]"
            )
        mini.set_class(self.fullscreen_player or not has_track, "hidden")

    def play_queue_index(self, index: int) -> None:
        if not (0 <= index < len(self.queue)):
            return
        self.q_idx = index
        tr = self.queue[index]

        self.store["recent"] = [t for t in self.store["recent"] if t["id"] != tr["id"]]
        self.store["recent"].insert(0, tr)
        self.store["recent"] = self.store["recent"][:30]
        self._save_store()

        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
            self.proc.wait(timeout=2)
        if not IS_WIN and os.path.exists(IPC_ADDR):
            os.remove(IPC_ADDR)

        speed = self.speeds[self.speed_idx]
        ytdl_fmt = QUALITY_PROFILES[self.quality_idx][1]
        self.proc = subprocess.Popen(
            [
                "mpv",
                "--no-video",
                f"--volume={self.vol}",
                f"--speed={speed}",
                f"--ytdl-format={ytdl_fmt}",
                f"--input-ipc-server={IPC_ADDR}",
                f"https://music.youtube.com/watch?v={tr['id']}",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        self.paused = False
        self.last_art_bytes = None
        self.query_one("#btn-play", Button).label = "❚❚"
        self.query_one("#mini-play", Button).label = "❚❚"

        short_t = tr["title"][:30] + ("…" if len(tr["title"]) > 30 else "")
        short_a = tr["artist"][:30] + ("…" if len(tr["artist"]) > 30 else "")
        self.query_one("#meta-text", Static).update(f"[b #FFFFFF]{short_t}[/]\n[dim #8A968E]{short_a}[/]")

        self._sync_mini_player()
        self._sync_fav_btn(tr["id"])
        self._refresh_queue_ui()
        self.lrc = []
        self.query_one("#lyrics-text", Static).update("[dim]Fetching synced lyrics...[/]")
        self.query_one("#art-view", Static).update(
            f"[b #1ED760]♪ {tr['title'][:22]}[/]\n[dim #8A968E]{tr['artist'][:22]}[/]"
        )
        if self.show_art:
            self.fetch_art(tr["id"])
        self.get_lyrics(tr["title"], tr["artist"])

    def _render_cached_art(self) -> None:
        if not self.last_art_bytes or not self.show_art:
            return
        card = self.query_one("#art-card", Vertical)
        h_chars = max(4, card.size.height - 2)
        w_chars = min(max(10, card.size.width - 4), h_chars * 2)
        art_str = image_to_halfblocks(self.last_art_bytes, width=w_chars, height_chars=h_chars)
        if art_str:
            self.query_one("#art-view", Static).update(art_str)

    @work(thread=True)
    def fetch_art(self, video_id: str) -> None:
        if not HAS_PIL or not video_id or not self.show_art:
            return
        for url in [
            f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg",
            f"https://i.ytimg.com/vi/{video_id}/mqdefault.jpg",
        ]:
            try:
                r = requests.get(url, timeout=5)
                if r.status_code == 200 and r.content:
                    self.last_art_bytes = r.content
                    self.call_from_thread(self._render_cached_art)
                    return
            except Exception:
                continue

    @work(thread=True)
    def get_lyrics(self, title: str, artist: str) -> None:
        clean = re.sub(r"\(.*?\)|\[.*?\]", "", title).strip()
        try:
            r = requests.get(
                "https://lrclib.net/api/search",
                params={"q": f"{clean} {artist}"},
                timeout=6,
            ).json()
            if r and isinstance(r, list):
                if r[0].get("syncedLyrics"):
                    self.lrc = parse_lrc(r[0]["syncedLyrics"])
                    return
                if r[0].get("plainLyrics"):
                    self.call_from_thread(
                        self.query_one("#lyrics-text", Static).update, r[0]["plainLyrics"]
                    )
                    return
        except Exception:
            pass
        self.call_from_thread(
            self.query_one("#lyrics-text", Static).update, "[dim]No synced lyrics found[/]"
        )

    def mpv(self, cmd: list):
        try:
            if IS_WIN:
                host, port = IPC_ADDR.split(":")
                s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                s.settimeout(0.15)
                s.connect((host, int(port)))
            else:
                if not os.path.exists(IPC_ADDR):
                    return None
                s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
                s.settimeout(0.15)
                s.connect(IPC_ADDR)
            with s:
                s.sendall((json.dumps({"command": cmd}) + "\n").encode())
                return json.loads(s.recv(1024).decode())
        except Exception:
            return None

    def seek_to(self, seconds: float) -> None:
        self.mpv(["seek", seconds, "absolute"])

    def set_volume(self, vol: int) -> None:
        self.vol = max(0, min(100, vol))
        self.mpv(["set_property", "volume", self.vol])
        self.query_one("#vol-slider", VolumeSlider).render_vol(self.vol)
        self._save_store()

    @staticmethod
    def fmt(sec: float | None) -> str:
        if not sec or sec < 0:
            return "0:00"
        m, s = divmod(int(sec), 60)
        return f"{m}:{s:02d}"

    def tick(self) -> None:
        if self.proc is not None and self.proc.poll() is not None:
            self.proc = None
            if self.repeat and 0 <= self.q_idx < len(self.queue):
                self.play_queue_index(self.q_idx)
            elif self.shuffle and len(self.queue) > 1:
                self.play_queue_index(random.choice([i for i in range(len(self.queue)) if i != self.q_idx]))
            elif self.q_idx + 1 < len(self.queue):
                self.play_queue_index(self.q_idx + 1)
            else:
                self.paused = True
                self.query_one("#btn-play", Button).label = "▶"
                self.query_one("#mini-play", Button).label = "▶"
            return

        p = self.mpv(["get_property", "time-pos"])
        d = self.mpv(["get_property", "duration"])
        if p and d and "data" in p and "data" in d and p["data"] is not None and d["data"]:
            pos, dur = p["data"], d["data"]
            self.query_one("#scrubber", SquigglyScrubber).update_state(
                pos, dur, active=(not self.paused)
            )
            self.query_one("#t-cur", Static).update(self.fmt(pos))
            self.query_one("#t-tot", Static).update(self.fmt(dur))
            if self.lrc and self.player_center == "lyrics":
                ai = 0
                for i, (ts, _) in enumerate(self.lrc):
                    if pos >= ts:
                        ai = i
                    else:
                        break
                out = [
                    f"[b #1ED760]{self.lrc[i][1]}[/]"
                    if i == ai
                    else f"[dim #6B7870]{self.lrc[i][1]}[/]"
                    for i in range(max(0, ai - 1), min(len(self.lrc), ai + 2))
                ]
                self.query_one("#lyrics-text", Static).update("\n\n".join(out))

    @on(Button.Pressed, "#btn-play")
    @on(Button.Pressed, "#mini-play")
    def action_toggle_pause(self) -> None:
        if self.proc is None and self.queue:
            self.play_queue_index(max(0, self.q_idx))
            return
        self.mpv(["cycle", "pause"])
        self.paused = not self.paused
        icon = "▶" if self.paused else "❚❚"
        self.query_one("#btn-play", Button).label = icon
        self.query_one("#mini-play", Button).label = icon

    @on(Button.Pressed, "#btn-next")
    @on(Button.Pressed, "#mini-next")
    def action_next_track(self) -> None:
        if self.shuffle and len(self.queue) > 1:
            self.play_queue_index(random.choice([i for i in range(len(self.queue)) if i != self.q_idx]))
        elif self.q_idx + 1 < len(self.queue):
            self.play_queue_index(self.q_idx + 1)

    @on(Button.Pressed, "#btn-prev")
    def action_prev_track(self) -> None:
        if self.q_idx - 1 >= 0:
            self.play_queue_index(self.q_idx - 1)

    @on(Button.Pressed, "#btn-shuf")
    def action_toggle_shuffle(self) -> None:
        self.shuffle = not self.shuffle
        self.query_one("#btn-shuf", Button).set_class(self.shuffle, "on")

    @on(Button.Pressed, "#btn-rep")
    def action_toggle_repeat(self) -> None:
        self.repeat = not self.repeat
        self.query_one("#btn-rep", Button).set_class(self.repeat, "on")

    @on(Button.Pressed, "#btn-speed")
    def on_speed(self) -> None:
        self.speed_idx = (self.speed_idx + 1) % len(self.speeds)
        spd = self.speeds[self.speed_idx]
        self.mpv(["set_property", "speed", spd])
        label = f"{int(spd)}x" if spd.is_integer() else f"{spd}x"
        self.query_one("#btn-speed", Button).label = f"◈ {label}"

    @on(Button.Pressed, "#btn-mute")
    def on_mute(self) -> None:
        self.set_volume(0 if self.vol > 0 else 100)

    @on(Button.Pressed, "#btn-maxvol")
    def on_maxvol(self) -> None:
        self.set_volume(min(100, self.vol + 15))

    def _sync_fav_btn(self, vid: str) -> None:
        liked = vid in self.store["liked"]
        btn = self.query_one("#btn-fav", Button)
        btn.label = "♥" if liked else "♡"
        btn.set_class(liked, "on")

    @on(Button.Pressed, "#btn-fav")
    def on_fav(self) -> None:
        if 0 <= self.q_idx < len(self.queue):
            tr = self.queue[self.q_idx]
            vid = tr["id"]
            if vid in self.store["liked"]:
                del self.store["liked"][vid]
            else:
                self.store["liked"][vid] = tr
            self._save_store()
            self._sync_fav_btn(vid)
            self._refresh_library_ui()

    def action_quit_app(self) -> None:
        if self.proc and self.proc.poll() is None:
            self.proc.terminate()
        if not IS_WIN and os.path.exists(IPC_ADDR):
            os.remove(IPC_ADDR)
        set_wake_lock(False)
        self.exit()


if __name__ == "__main__":
    init_storage()
    self_install()
    PawtifyCLI().run()