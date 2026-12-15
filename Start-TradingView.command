#!/bin/zsh
set -eu
if /usr/bin/pgrep -x TradingView >/dev/null; then
  echo "TradingView уже запущен. Если синхронизация недоступна, сохраните работу и завершите TradingView через ⌘Q."
  exit 1
fi
/usr/bin/open -a TradingView --args --remote-debugging-address=127.0.0.1 --remote-debugging-port=9222
echo "Откройте график с ATR/E и запустите ATR-levels.command."
