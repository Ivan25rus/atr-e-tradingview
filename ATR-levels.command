#!/bin/zsh
set -eu
cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
NODE="$(command -v node || echo /Applications/ChatGPT.app/Contents/Resources/node)"
if [[ ! -x "$NODE" ]]; then
  echo "Установите Node.js 24 LTS с nodejs.org и повторите запуск."
  exit 1
fi
exec "$NODE" atr-levels.cjs "$@"
