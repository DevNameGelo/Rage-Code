#!/usr/bin/env sh
# RageCode installer — works on Termux (Android), Linux, macOS, Windows (WSL/Git Bash).
# Run from inside the repo:  sh install.sh   (or: bash install.sh)
# Everything is auto-detected; there are NO manual steps afterwards.
set -e
DIR="$(cd "$(dirname "$0")" && pwd)"
PLATFORM="pc"
PREFIX="${PREFIX:-}"

# ---------- detect Termux ----------
if [ -n "$PREFIX" ] && command -v pkg >/dev/null 2>&1; then
  PLATFORM="termux"
fi

echo "==> Detected: $PLATFORM (Node $(node -v 2>/dev/null || echo 'missing'))"

# ---------- deps ----------
need() { command -v "$1" >/dev/null 2>&1; }

if [ "$PLATFORM" = "termux" ]; then
  echo "==> Installing packages (Termux)"
  pkg update -y || true
  pkg install -y nodejs-lts unzip ffmpeg termux-api || pkg install -y nodejs unzip ffmpeg termux-api || true
  echo "==> Chromium (browser testing + screenshots)"
  if pkg install -y x11-repo tur-repo >/dev/null 2>&1 && pkg update -y >/dev/null 2>&1 && pkg install -y chromium >/dev/null 2>&1; then
    echo "    Chromium OK"
  else
    echo "    !! Chromium not installed. RageCode still works; browser testing is off."
  fi
  [ -d "$HOME/storage" ] || { echo "==> Allow storage access in the popup (for the Download folder)"; termux-setup-storage || true; }
else
  # PC / laptop / mac / WSL
  MISSING=""
  need node || MISSING="$MISSING node"
  need unzip || MISSING="$MISSING unzip"
  need ffmpeg || MISSING="$MISSING ffmpeg"
  if [ -n "$MISSING" ]; then
    echo "!! Missing:$MISSING"
    echo "   Install them, then re-run this script:"
    echo "   Debian/Ubuntu/WSL:  sudo apt install$MISSING"
    echo "   macOS (brew):       brew install$MISSING"
    echo "   Fedora:             sudo dnf install$MISSING"
    echo "   Arch:               sudo pacman -S$MISSING"
    # node missing is fatal; unzip/ffmpeg are optional-but-warned
    need node && true || exit 1
  fi
  # Chromium: optional, for the browser tool. Common binary names + Windows chrome.
  if ! need chromium && ! need chromium-browser && ! need google-chrome && ! need chrome \
     && [ ! -x "/c/Program Files/Google/Chrome/Application/chrome.exe" ] && [ ! -d "/Applications/Google Chrome.app" ]; then
    echo "==> Chromium not found (optional: browser testing + screenshots will be off)."
    echo "   Install with: sudo apt install chromium  |  brew install chromium"
  fi
fi

# node version check (>= 22 recommended, >= 20 works)
NODE_MAJOR=$(node -v | sed 's/v\([0-9]*\).*/\1/')
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "!! RageCode needs Node 20+ (22 recommended). Current: $(node -v)"
  [ "$PLATFORM" = "termux" ] && echo "   Fix in Termux: pkg upgrade nodejs-lts"
  exit 1
fi

# ---------- the `ragecode` command (auto, no manual steps) ----------
# 1. Try a symlink into a bin dir that is already on PATH (cleanest, updates with git pull).
# 2. Fall back to a tiny wrapper script.
# 3. Last resort: add an alias to the shell rc.
install_cmd() {
  TARGET="$1"     # the launcher path we create
  MODE="$2"       # link | script
  mkdir -p "$(dirname "$TARGET")" 2>/dev/null || true
  rm -f "$TARGET" 2>/dev/null || true
  if [ "$MODE" = "link" ]; then
    ln -s "$DIR/bin/ragecode.js" "$TARGET" 2>/dev/null || return 1
  else
    printf '#!/bin/sh\nexec node "%s/bin/ragecode.js" "$@"\n' "$DIR" > "$TARGET" 2>/dev/null || return 1
    chmod +x "$TARGET" 2>/dev/null || return 1
  fi
}

DONE=""
if [ "$PLATFORM" = "termux" ]; then
  install_cmd "$PREFIX/bin/ragecode" link && DONE="$PREFIX/bin/ragecode" \
    || install_cmd "$PREFIX/bin/ragecode" script && DONE="$PREFIX/bin/ragecode"
else
  for BINDIR in "$HOME/.local/bin" "$HOME/bin" "/usr/local/bin"; do
    [ -d "$BINDIR" ] || mkdir -p "$BINDIR" 2>/dev/null || continue
    [ -w "$BINDIR" ] || continue
    if install_cmd "$BINDIR/ragecode" link; then DONE="$BINDIR/ragecode"; break; fi
    if install_cmd "$BINDIR/ragecode" script; then DONE="$BINDIR/ragecode"; break; fi
  done
fi

if [ -z "$DONE" ]; then
  # no writable bin dir: shell alias fallback
  RC=""
  for f in "$HOME/.bashrc" "$HOME/.zshrc" "$HOME/.profile"; do
    [ -f "$f" ] && RC="$f" && break
  done
  [ -z "$RC" ] && RC="$HOME/.profile" && touch "$RC"
  if ! grep -q "alias ragecode=" "$RC" 2>/dev/null; then
    printf '\nalias ragecode="node %s/bin/ragecode.js"\n' "$DIR" >> "$RC"
    echo "==> Added alias to $RC — run:  source $RC   (or open a new terminal)"
  fi
  DONE="alias"
fi

echo
echo "=============================================="
if [ "$PLATFORM" = "termux" ]; then
  echo " Done! Just type:   ragecode"
  echo " It starts in the background (wake-locked),"
  echo " optimized for your phone, and opens the UI."
else
  echo " Done! Just type:   ragecode"
  echo " Server: http://127.0.0.1:7860  (token in URL)"
fi
echo " Commands: ragecode | ragecode stop | status | log"
echo "=============================================="
