#!/usr/bin/env bash
set -e

BASE_URL="https://raw.githubusercontent.com/pawjects/Pawtify/main/cli"
DEST_DIR="${HOME}/pawtify-cli"

mkdir -p "$DEST_DIR"
cd "$DEST_DIR"

curl -fsSL "${BASE_URL}/pawtify.py" -o pawtify.py
curl -fsSL "${BASE_URL}/requirements.txt" -o requirements.txt

if [ -n "$PREFIX" ] && command -v pkg >/dev/null 2>&1; then
    pkg update -y
    pkg install -y python mpv python-pillow
    pip install -r requirements.txt
else
    python3 -m pip install --user -r requirements.txt
fi

chmod +x pawtify.py
python3 -c 'import pawtify; pawtify.init_storage(); pawtify.self_install()'

echo "Done. Run 'pawtify' from any directory."
