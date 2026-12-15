#!/bin/zsh
set -eu
label="local.atr-e.levels"
domain="gui/$(id -u)"
plist="$HOME/Library/LaunchAgents/$label.plist"
if launchctl print "$domain/$label" >/dev/null 2>&1; then
  launchctl bootout "$domain/$label"
fi
if [[ -f "$plist" ]]; then
  mv "$plist" "$HOME/Library/Application Support/ATR-E Levels/disabled.plist"
fi
echo "Автоподключение ATR/E отключено. Установленные обработчики действуют до перезагрузки вкладки."
