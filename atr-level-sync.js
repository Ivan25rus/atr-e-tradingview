// TradingView Desktop page context. Sync the dedicated feed and keep the overlay above horizontal drawings.
(() => {
    const api = window.TradingViewApi
    const supported = new Map([
        ['ATR/E + Микробары + Лимитки', ['Горизонтали · авто', 'У моих уровней']],
        ['ATR/E Microbars and Repeated Highs and Lows', ['Reference prices', 'Near levels']]
    ])
    const key = '__atrManualLevels'
    window[key]?.stop()
    const subscriptions = []
    const charts = new Set()
    const attempted = new WeakMap()
    let timer
    function schedule() {
        clearTimeout(timer)
        timer = setTimeout(sync, 450)
    }
    function sync() {
        const results = []
        for (let i = 0; i < api.chartsCount(); i++) {
            try {
                const chart = api.chart(i)
                if (!charts.has(chart)) {
                    charts.add(chart)
                    for (const event of [chart.onSymbolChanged(), chart.onIntervalChanged(), chart.onDataLoaded()]) {
                        event.subscribe(null, schedule)
                        subscriptions.push(() => event.unsubscribe(null, schedule))
                    }
                }
                const symbol = chart.symbol()
                if (!symbol) continue
                const prices = new Set()
                let top = -Infinity
                for (const item of chart.getAllShapes()) {
                    if (!['horizontal_line', 'horizontal_ray'].includes(item.name)) continue
                    const shape = chart.getShapeById(item.id)
                    if (shape.isHidden()) continue
                    const price = shape.getPoints()[0]?.price
                    if (Number.isFinite(price)) {
                        prices.add(+price.toPrecision(14))
                        top = Math.max(top, shape._source.zorder())
                    }
                }
                const value = prices.size ? symbol + '|' + [...prices].sort((a,b) => a-b).join(',') : ''
                for (const item of chart.getAllStudies()) {
                    const labels = supported.get(item.name)
                    if (!labels) continue
                    const study = chart.getStudyById(item.id)
                    const meta = study._study.metaInfo()
                    const feed = meta.inputs.find(x => x.name === labels[0])
                    const toggle = meta.inputs.find(x => x.name === labels[1])
                    if (!feed || !toggle) continue
                    const inputs = study.getInputValues()
                    const current = inputs.find(x => x.id === feed.id)
                    if (!current || typeof current.value !== 'string' || symbol !== chart.symbol()) continue
                    if (current.value !== value)
                        study.setInputValues([{id: feed.id, value}])
                    const orderKey = value + '/' + top
                    if (inputs.find(x => x.id === toggle.id)?.value && study._study.zorder() < top && attempted.get(study._study) !== orderKey) {
                        attempted.set(study._study, orderKey)
                        study.bringToFront()
                    }
                    results.push([i, symbol, prices.size])
                }
            } catch (error) {
                results.push([i, String(error)])
            }
        }
        return results
    }
    for (const event of ['drawing_event', 'drawing', 'layout_changed', 'chart_loaded', 'study_event']) {
        try {
            api.subscribe(event, schedule)
            subscriptions.push(() => api.unsubscribe(event, schedule))
        } catch { /* Optional events differ between Desktop releases. */ }
    }
    window[key] = {sync, stop() {
        clearTimeout(timer)
        for (const unsubscribe of subscriptions) {
            try { unsubscribe() } catch { /* disposed chart */ }
        }
        delete window[key]
    }}
    schedule()
    return sync()
})()
