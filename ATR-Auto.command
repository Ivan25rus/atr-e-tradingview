#!/bin/zsh
set -eu
umask 077
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
NODE="$(command -v node || echo /Applications/ChatGPT.app/Contents/Resources/node)"
if [[ ! -x "$NODE" ]] || ! "$NODE" -e 'process.exit(typeof WebSocket === "function" ? 0 : 1)'; then
  echo "Установите Node.js 24 LTS или новее."
  exit 1
fi
"$NODE" --check atr-reconnect.cjs
"$NODE" --check atr-level-sync.js
label="local.atr-e.levels"
domain="gui/$(id -u)"
dest="$HOME/Library/Application Support/ATR-E Levels"
plist="$HOME/Library/LaunchAgents/$label.plist"
mkdir -p "$dest" "$HOME/Library/LaunchAgents"
for file in atr-reconnect.cjs atr-level-sync.js; do
  install -m 600 "$file" "$dest/$file"
done
tmp="$(mktemp "$dest/agent.XXXXXX")"
plutil -create xml1 "$tmp"
plutil -insert Label -string "$label" "$tmp"
plutil -insert ProgramArguments -json '[]' "$tmp"
plutil -insert ProgramArguments.0 -string "$NODE" "$tmp"
plutil -insert ProgramArguments.1 -string "$dest/atr-reconnect.cjs" "$tmp"
plutil -insert RunAtLoad -bool true "$tmp"
plutil -insert KeepAlive -bool true "$tmp"
plutil -insert ThrottleInterval -integer 15 "$tmp"
plutil -lint "$tmp"
if launchctl print "$domain/$label" >/dev/null 2>&1; then
  launchctl bootout "$domain/$label"
fi
mv "$tmp" "$plist"
launchctl bootstrap "$domain" "$plist"
echo "Автоподключение ATR/E включено. TradingView должен быть запущен с локальным портом 9222."
