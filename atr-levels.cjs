// Only connect to local TradingView Desktop chart pages.
const fs = require('node:fs')
const path = require('node:path')
const origin = 'http://127.0.0.1:9222'
const preset = process.argv[2] === '--preset'
const expression = fs.readFileSync(path.join(__dirname, preset ? 'atr-preset.js' : 'atr-level-sync.js'), 'utf8')

function attach(target) {
    const endpoint = new URL(target.webSocketDebuggerUrl)
    if (endpoint.protocol !== 'ws:' || endpoint.host !== '127.0.0.1:9222' ||
        endpoint.pathname !== '/devtools/page/' + target.id) throw Error('Неожиданный адрес вкладки')
    return new Promise((resolve, reject) => {
        const ws = new WebSocket(endpoint.href)
        const timer = setTimeout(() => finish(Error('Вкладка не ответила за 8 секунд')), 8000)
        function finish(err, rows) {
            clearTimeout(timer)
            ws.close()
            if (err) reject(err)
            else resolve(rows)
        }
        ws.onopen = () => ws.send(JSON.stringify({
            method: 'Runtime.evaluate', id: 1, params: {expression, returnByValue: true}
        }))
        ws.onerror = () => finish(Error('Не удалось подключиться к вкладке'))
        ws.onmessage = event => {
            const message = JSON.parse(event.data)
            if (message.id !== 1) return
            const rows = message.result?.result?.value
            if (!Array.isArray(rows)) return finish(Error('Дождитесь загрузки графика и повторите запуск'))
            finish(null, rows)
        }
    })
}

async function main() {
    if (typeof WebSocket !== 'function' || Number(process.versions.node.split('.')[0]) < 22)
        throw Error('Требуется Node.js 24 LTS или новее.')
    const response = await fetch(origin + '/json/list', {
        redirect: 'error', signal: AbortSignal.timeout(4000)
    }).catch(() => { throw Error('Нет подключения. Запустите TradingView через Start-TradingView.command.') })
    const targets = await response.json()
    let count = 0
    for (const target of targets) {
        if (target.type !== 'page' || !/^https:\/\/(?:[a-z0-9-]+\.)*tradingview\.com\/chart\//i.test(target.url)) continue
        try {
            for (const [pane, symbol, size] of await attach(target)) {
                if (size === undefined) console.warn('Окно', pane + 1, symbol)
                else {
                    console.log(symbol, preset ? '— изменено настроек:' : '— горизонталей:', size)
                    count++
                }
            }
        } catch (error) { console.warn(error.message) }
    }
    if (!count) throw Error(preset ? 'Не найдены новые графики с подходящими настройками.' : 'Не найден график с поддерживаемым ATR/E. Добавьте индикатор из комплекта и повторите запуск.')
    console.log(preset ? 'Настройки проверены. Графиков:' : 'Синхронизация подключена. Графиков:', count)
}
main().catch(error => { console.error(error.message); process.exitCode = 1 })
