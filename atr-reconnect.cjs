// Watch only local TradingView chart targets. No chart reloads or quote polling.
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const origin = 'http://127.0.0.1:9222'
const source = fs.readFileSync(path.join(__dirname, 'atr-level-sync.js'), 'utf8')
const version = crypto.createHash('sha256').update(source).digest('hex').slice(0, 16)
const isChart = url => /^https:\/\/(?:[a-z0-9-]+\.)*tradingview\.com\/chart\//i.test(url)
const install = `(() => {
    if (window !== window.top || !(${isChart})(location.href)) return 'skip'
    const api = window.TradingViewApi
    if (!api?.chartsCount?.() || !api.chart || document.readyState === 'loading') return 'wait'
    if (window.__atrManualLevels?.version === '${version}') return 'ready'
    for (let i = 0; i < api.chartsCount(); i++) {
        const chart = api.chart(i)
        const w = chart?._chartWidget
        if (!w?.isReady?.() || w.model().mainSeries().isLoading() ||
            w.lineToolsSynchronizer?.()?.hasPendingLoadRequests?.()) return 'wait'
    }
    const rows = ${source.trim()}
    if (!window.__atrManualLevels || rows.some(row => row.length !== 3)) return 'wait'
    window.__atrManualLevels.version = '${version}'
    return 'ready'
})()`

function watchPage(id, Socket, disconnected) {
    const ws = new Socket('ws://127.0.0.1:9222/devtools/page/' + id)
    let timer, seq = 1, attempt = 0, closed = false, waiting = 0
    function schedule(delay) {
        clearTimeout(timer)
        if (closed) return
        timer = setTimeout(() => {
            if (closed || ws.readyState !== 1) return
            waiting = ++seq
            ws.send(JSON.stringify({id: waiting, method: 'Runtime.evaluate',
                params: {expression: install, returnByValue: true}}))
            timer = setTimeout(() => ws.close(), 10000)
        }, delay)
    }
    ws.onopen = () => {
        ws.send(JSON.stringify({id: 1, method: 'Page.enable'}))
        schedule(0)
    }
    ws.onmessage = ({ data }) => {
        const msg = JSON.parse(data)
        if (msg.method === 'Page.frameNavigated' && !msg.params.frame.parentId) {
            waiting = 0
            attempt = 0
            schedule(350)
        } else if (msg.method === 'Page.loadEventFired') {
            waiting = 0
            attempt = 0
            schedule(150)
        } else if (waiting && msg.id === waiting) {
            clearTimeout(timer)
            waiting = 0
            const state = msg.result?.result?.value
            if (state !== 'ready' && state !== 'skip' && attempt < 18)
                schedule(Math.min(4000, 200 * 2 ** attempt++))
        }
    }
    ws.onerror = () => ws.close()
    ws.onclose = () => {
        clearTimeout(timer)
        if (!closed) disconnected()
    }
    return () => { closed = true; clearTimeout(timer); ws.close() }
}

function observe(endpoint, Socket = WebSocket) {
    if (!/^ws:\/\/127\.0\.0\.1:9222\/devtools\/browser\/[a-f0-9-]+$/i.test(endpoint))
        throw Error('Unexpected local endpoint')
    return new Promise((resolve, reject) => {
        const browser = new Socket(endpoint)
        const pages = new Map()
        let started = false
        function drop(id) {
            const entry = pages.get(id)
            if (!entry) return
            pages.delete(id)
            clearTimeout(entry.retry)
            entry.close?.()
        }
        function connect(id, entry) {
            entry.close = watchPage(id, Socket, () => {
                if (pages.get(id) !== entry) return
                entry.retry = setTimeout(() => connect(id, entry), 2000)
            })
        }
        browser.onopen = () => browser.send(JSON.stringify({id:1,method:'Target.setDiscoverTargets',
            params:{discover:true,filter:[{type:'page'}]}}))
        browser.onmessage = ({data}) => {
            const {id, method, params, error} = JSON.parse(data)
            if (id === 1) {
                started = !error
                if (error) browser.close()
                return
            }
            if (method === 'Target.targetDestroyed') return drop(params.targetId)
            const info = params?.targetInfo
            if (!info || !/^[a-f0-9]+$/i.test(info.targetId)) return
            if (info.type !== 'page' || !isChart(info.url)) return drop(info.targetId)
            if (pages.has(info.targetId)) return
            const entry = {}
            pages.set(info.targetId, entry)
            connect(info.targetId, entry)
        }
        browser.onerror = () => browser.close()
        browser.onclose = () => {
            for (const id of pages.keys()) drop(id)
            if (started) resolve()
            else reject(Error('Local discovery unavailable'))
        }
    })
}

async function main() {
    let delay = 1000
    for (;;) {
        try {
            const response = await fetch(origin + '/json/version', {redirect:'error', signal:AbortSignal.timeout(3000)})
            await observe((await response.json()).webSocketDebuggerUrl)
            delay = 1000
        } catch { delay = Math.min(delay * 2, 30000) }
        await new Promise(resolve => setTimeout(resolve, delay))
    }
}
if (require.main === module) main()
module.exports = {observe, install, version}
