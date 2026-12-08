#!/usr/bin/env bash
set -euo pipefail

# Pawtify CLI — Universal curl installer (Linux, macOS, Termux, WSL, Git Bash)
# Usage:
#   curl -fsSL https://pawtify-meow.vercel.app/install.sh | bash
#   curl -fsSL https://raw.githubusercontent.com/pawjects/Pawtify/main/cli/install.sh | bash

PAWTIFY_HOME="${HOME}/.pawtify"
CLI_DIR="${PAWTIFY_HOME}/cli"
VENV_DIR="${PAWTIFY_HOME}/venv"
SKIP_PATH=0
UNINSTALL=0
LOCAL_SRC=""

while [ $# -gt 0 ]; do
  case "$1" in
    --uninstall)
      UNINSTALL=1
      shift
      ;;
    --no-path)
      SKIP_PATH=1
      shift
      ;;
    --local)
      LOCAL_SRC="${2:-}"
      shift 2
      ;;
    -h|--help)
      cat <<'EOF'
Pawtify CLI Universal Installer
Usage:
  curl -fsSL https://pawtify-meow.vercel.app/install.sh | bash
  curl -fsSL https://pawtify-meow.vercel.app/install.sh | bash -s -- [options]

Options:
  --uninstall      Remove Pawtify CLI binary and virtualenv (preserves ~/.pawtify/library.json)
  --no-path        Skip updating shell PATH profiles
  --local <dir>    Install from a local cli/ directory instead of downloading
EOF
      exit 0
      ;;
    *)
      shift
      ;;
  esac
done

info()  { printf "\033[1;32m[pawtify]\033[0m %s\n" "$*"; }
warn()  { printf "\033[1;33m[pawtify]\033[0m %s\n" "$*"; }
error() { printf "\033[1;31m[pawtify]\033[0m %s\n" "$*" >&2; }

IS_TERMUX=0
if [ -n "${PREFIX:-}" ] && command -v pkg >/dev/null 2>&1; then
  IS_TERMUX=1
fi

if [ "$IS_TERMUX" -eq 1 ]; then
  BIN_DIR="${PREFIX}/bin"
else
  BIN_DIR="${HOME}/.local/bin"
fi
LAUNCHER="${BIN_DIR}/pawtify"

if [ "$UNINSTALL" -eq 1 ]; then
  info "Uninstalling Pawtify CLI..."
  rm -f "$LAUNCHER"
  rm -rf "$CLI_DIR" "$VENV_DIR"
  info "Uninstalled. Your saved library at ${PAWTIFY_HOME}/library.json was preserved."
  exit 0
fi

if ! command -v curl >/dev/null 2>&1; then
  error "curl is required to install Pawtify CLI."
  exit 1
fi

mkdir -p "$CLI_DIR" "$BIN_DIR"

download_file() {
  local filename="$1"
  local dest="$2"
  local tmp="${dest}.tmp"

  if [ -n "$LOCAL_SRC" ] && [ -f "${LOCAL_SRC}/${filename}" ]; then
    cp "${LOCAL_SRC}/${filename}" "$dest"
    return 0
  fi

  local urls=()
  if [ -n "${PAWTIFY_BASE_URL:-}" ]; then
    urls+=("${PAWTIFY_BASE_URL%/}/${filename}")
  fi
  urls+=(
    "https://pawtify-meow.vercel.app/cli/${filename}"
    "https://raw.githubusercontent.com/pawjects/Pawtify/main/cli/${filename}"
  )

  for url in "${urls[@]}"; do
    if curl -fsSL --connect-timeout 10 --max-time 30 "$url" -o "$tmp" 2>/dev/null; then
      if [ "$filename" = "pawtify.py" ]; then
        if head -n 1 "$tmp" | grep -q "python3"; then
          mv "$tmp" "$dest"
          return 0
        fi
      elif [ -s "$tmp" ] && ! grep -qi "<!doctype html" "$tmp"; then
        mv "$tmp" "$dest"
        return 0
      fi
      rm -f "$tmp"
    fi
  done

  error "Failed to download ${filename} from all mirrors."
  return 1
}

info "Downloading Pawtify CLI..."
download_file "pawtify.py" "${CLI_DIR}/pawtify.py"
download_file "requirements.txt" "${CLI_DIR}/requirements.txt"
chmod +x "${CLI_DIR}/pawtify.py"

install_system_audio_if_possible() {
  if command -v mpv >/dev/null 2>&1; then
    return 0
  fi

  if [ "$IS_TERMUX" -eq 1 ]; then
    info "Installing Termux packages (python, mpv, python-pillow)..."
    pkg update -y >/dev/null 2>&1 || true
    pkg install -y python mpv python-pillow || true
    return 0
  fi

  if [ "$(uname -s)" = "Darwin" ] && command -v brew >/dev/null 2>&1; then
    info "Installing mpv via Homebrew..."
    brew install mpv || warn "Could not auto-install mpv via Homebrew."
    return 0
  fi

  # Non-interactive system package install only when root or passwordless sudo is available
  local runner=""
  if [ "$(id -u)" -eq 0 ]; then
    runner=""
  elif command -v sudo >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
    runner="sudo -n"
  else
    return 0
  fi

  if command -v apt-get >/dev/null 2>&1; then
    info "Installing mpv via apt..."
    DEBIAN_FRONTEND=noninteractive $runner apt-get update -qq && DEBIAN_FRONTEND=noninteractive $runner apt-get install -y --no-install-recommends -qq mpv >/dev/null 2>&1 || true
  elif command -v pacman >/dev/null 2>&1; then
    info "Installing mpv via pacman..."
    $runner pacman -Sy --noconfirm mpv >/dev/null 2>&1 || true
  elif command -v dnf >/dev/null 2>&1; then
    info "Installing mpv via dnf..."
    $runner dnf install -y -q mpv >/dev/null 2>&1 || true
  elif command -v zypper >/dev/null 2>&1; then
    info "Installing mpv via zypper..."
    $runner zypper --non-interactive install mpv >/dev/null 2>&1 || true
  elif command -v apk >/dev/null 2>&1; then
    info "Installing mpv via apk..."
    $runner apk add --no-cache mpv >/dev/null 2>&1 || true
  fi
}

install_system_audio_if_possible

PYTHON_BIN=""
if command -v python3 >/dev/null 2>&1; then
  PYTHON_BIN="$(command -v python3)"
elif command -v python >/dev/null 2>&1; then
  PYTHON_BIN="$(command -v python)"
else
  error "Python 3.8+ is required. Please install python3 and re-run."
  exit 1
fi

if ! "$PYTHON_BIN" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 8) else 1)'; then
  error "Python 3.8 or newer is required (found: $("$PYTHON_BIN" --version 2>&1))."
  exit 1
fi

RUNTIME_PYTHON=""

if [ "$IS_TERMUX" -eq 1 ]; then
  info "Installing Python dependencies in Termux..."
  "$PYTHON_BIN" -m pip install --upgrade --no-cache-dir -r "${CLI_DIR}/requirements.txt"
  RUNTIME_PYTHON="$PYTHON_BIN"
else
  info "Setting up isolated Python environment (${VENV_DIR})..."
  VENV_PYTHON="${VENV_DIR}/bin/python"
  if [ -f "${VENV_DIR}/Scripts/python.exe" ]; then
    VENV_PYTHON="${VENV_DIR}/Scripts/python.exe"
  fi

  if [ ! -x "$VENV_PYTHON" ]; then
    rm -rf "$VENV_DIR"
    if ! "$PYTHON_BIN" -m venv "$VENV_DIR" >/dev/null 2>&1; then
      # Fallback for Debian/Ubuntu systems without python3-venv/ensurepip (PEP 668 safe, zero sudo)
      info "Bootstrapping pip into isolated virtualenv..."
      rm -rf "$VENV_DIR"
      "$PYTHON_BIN" -m venv --without-pip "$VENV_DIR"
      if [ -f "${VENV_DIR}/Scripts/python.exe" ]; then
        VENV_PYTHON="${VENV_DIR}/Scripts/python.exe"
      else
        VENV_PYTHON="${VENV_DIR}/bin/python"
      fi
      curl -fsSL https://bootstrap.pypa.io/get-pip.py | "$VENV_PYTHON" - --disable-pip-version-check --no-warn-script-location
    else
      if [ -f "${VENV_DIR}/Scripts/python.exe" ]; then
        VENV_PYTHON="${VENV_DIR}/Scripts/python.exe"
      else
        VENV_PYTHON="${VENV_DIR}/bin/python"
      fi
    fi
  fi

  if ! "$VENV_PYTHON" -m pip --version >/dev/null 2>&1; then
    info "Bootstrapping pip into virtualenv..."
    curl -fsSL https://bootstrap.pypa.io/get-pip.py | "$VENV_PYTHON" - --disable-pip-version-check --no-warn-script-location
  fi

  info "Installing Pawtify CLI dependencies..."
  "$VENV_PYTHON" -m pip install --upgrade --no-cache-dir --disable-pip-version-check -r "${CLI_DIR}/requirements.txt"
  RUNTIME_PYTHON="$VENV_PYTHON"
fi

cat > "$LAUNCHER" <<EOF
#!/usr/bin/env sh
# PAWTIFY_LAUNCHER_WRAPPER
exec "${RUNTIME_PYTHON}" "${CLI_DIR}/pawtify.py" "\$@"
EOF
chmod +x "$LAUNCHER"

# Ensure ~/.local/bin is on PATH for future shells
if [ "$IS_TERMUX" -eq 0 ] && [ "$SKIP_PATH" -eq 0 ]; then
  case ":${PATH}:" in
    *":${BIN_DIR}:"*) ;;
    *)
      PATH_LINE='export PATH="$HOME/.local/bin:$PATH"'
      for rc in "${HOME}/.bashrc" "${HOME}/.zshrc" "${HOME}/.profile"; do
        if [ -f "$rc" ]; then
          if ! grep -Fq '.local/bin' "$rc"; then
            printf '\n# Added by Pawtify CLI installer\n%s\n' "$PATH_LINE" >> "$rc"
          fi
        fi
      done
      if [ -d "${HOME}/.config/fish" ]; then
        mkdir -p "${HOME}/.config/fish/conf.d"
        echo 'fish_add_path -g $HOME/.local/bin' > "${HOME}/.config/fish/conf.d/pawtify.fish"
      fi
      ;;
  esac
fi

info "Verifying installation..."
"$LAUNCHER" --doctor || true

if ! command -v mpv >/dev/null 2>&1; then
  if command -v ffplay >/dev/null 2>&1; then
    warn "mpv not found — using ffplay fallback. For seek/speed/live volume controls, install mpv."
  else
    warn "mpv was not found. Install mpv (e.g., 'sudo apt install mpv', 'brew install mpv', or 'pkg install mpv') for audio playback."
  fi
fi

info "Pawtify CLI installed successfully!"
case ":${PATH}:" in
  *":${BIN_DIR}:"*)
    info "Run 'pawtify' from any terminal (or 'pawtify \"song name\"')."
    ;;
  *)
    info "Restart your terminal (or run 'export PATH=\"\$HOME/.local/bin:\$PATH\"') and then run 'pawtify'."
    ;;
esac
