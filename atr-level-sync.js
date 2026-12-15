// TradingView Desktop page context. Sync the dedicated feed and keep the overlay above horizontal drawings.
(() => {
    const api = window.TradingViewApi
    const supported = new Map([
        ['ATR/E + Микробары + Лимитки', ['Горизонтали · авто', 'У моих уровней']],
        ['ATR/E Microbars and Repeated Highs and Lows', ['Reference prices', 'Near levels']]
    ])
    const key = '__atrManualLevels'
    window[key]?.stop()
    const handlers = []
    const panes = new Map()
    const pending = new Set()
    const attempted = new WeakSet()
    const stats = { scans: 0, writes: 0, errors: 0, deferred: 0, repaints: 0, templateHits: 0 }
    // Warm only the two hourly/daily styles of a selected horizontal line.
    // The toolbar still applies the template through TradingView's own undo command.
    const templates = new Map()
    const prepared = new WeakSet()
    function prepareTemplates(p) {
        const toolbar = window.lineToolPropertiesToolbar
        const list = toolbar?._templatesList
        const backend = toolbar?._actionsProviderServices?.saveLoad?.backend
        if (stopped || list?._toolName !== 'LineToolHorzLine' || prepared.has(list) ||
            typeof backend?.loadDrawingTemplate !== 'function' ||
            typeof list.loadTemplate !== 'function' || typeof list._applyTemplate !== 'function') return
        const selected = toolbar._selectedLineDataSources?.()
        if (selected?.length !== 1 || !p.shapes.has(selected[0])) return
        const current = () => !stopped && toolbar._templatesList === list &&
            toolbar._selectedLineDataSources?.()?.[0] === selected[0] && p.shapes.has(selected[0])
        prepared.add(list)
        const original = list.loadTemplate
        const fresh = entry => entry && performance.now() - entry.at < 90000
        const invalidate = () => templates.clear()
        for (const method of ['saveTemplate', 'removeTemplate']) {
            const fn = list[method]
            if (typeof fn === 'function') list[method] = function(...args) {
                invalidate()
                return fn.apply(this, args)
            }
        }
        list.loadTemplate = function(name, done) {
            const entry = templates.get(name)
            if (!current() || !fresh(entry) || !entry.style || !list.getData?.()?.includes(name)) {
                return original.apply(this, arguments)
            }
            stats.templateHits++
            return Promise.resolve(list._applyTemplate(structuredClone(entry.style))).then(() => done?.())
        }
        Promise.resolve(list.templatesLoaded?.()).then(() => {
            if (!current()) return
            for (const name of ['1H','1D']) {
                if (!list.getData?.()?.includes(name) || fresh(templates.get(name))) continue
                const entry = {at: performance.now()}
                templates.set(name, entry)
                Promise.resolve().then(() => backend.loadDrawingTemplate('LineToolHorzLine', name))
                    .then(style => {
                        if (typeof style?.linecolor !== 'string') throw Error('Missing line colour')
                        entry.style = structuredClone(style)
                    }).catch(() => { if (templates.get(name) === entry) templates.delete(name) })
            }
        }).catch(invalidate)
    }
    let stopped = false, dragging = false, queued = false, rebind = false

    function listen(event, callback, cleanup) {
        if (!event?.subscribe || !event.unsubscribe) return
        const owner = {}
        event.subscribe(owner, callback)
        cleanup.push(() => event.unsubscribe(owner, callback))
    }
    function dispose(list) {
        for (const off of list.splice(0)) {
            try { off() } catch { /* pane was closed */ }
        }
    }
    // Never update a Pine input during a drag. A change restarts that study.
    function schedule(pane) {
        if (stopped) return
        if (pane) pending.add(pane)
        if (dragging || queued) return
        queued = true
        queueMicrotask(() => {
            queued = false
            if (stopped || dragging) return
            if (rebind) {
                rebind = false
                sync()
                return
            }
            const batch = [...pending]
            pending.clear()
            for (const p of batch) if (panes.get(p.chart) === p) scan(p, [])
        })
    }
    function bind(chart, i) {
        const p = {chart, i, off: [], shapes: new Map(), change: null, retries: 0}
        p.change = () => schedule(p)
        p.off.push(() => clearTimeout(p.timer))
        const model = chart._chartWidget?.model()?.model?.()
        listen(model?.dataSourceCollectionChanged?.(), p.change, p.off)
        const switching = () => {
            p.retries = 0
            p.settleUntil = performance.now() + 180
            p.change()
        }
        listen(chart.onSymbolChanged(), switching, p.off)
        listen(chart.onIntervalChanged(), switching, p.off)
        p.off.push(() => clearTimeout(p.styleTimer))
        listen(chart.selection?.()?.onChanged?.(), () => {
            clearTimeout(p.styleTimer)
            if (!p.shapes.size || stopped) return
            // TradingView builds the toolbar asynchronously after selection.
            requestAnimationFrame(() => prepareTemplates(p))
            p.styleTimer = setTimeout(() => prepareTemplates(p), 200)
        }, p.off)
        listen(chart.onDataLoaded(), () => {
            if (!p.waiting) return
            p.retries = 0
            p.change()
        }, p.off)
        panes.set(chart, p)
        return p
    }
    function clearShapes(p) {
        for (const off of p.shapes.values()) dispose(off)
        p.shapes.clear()
    }
    // Let TradingView finish applying a template and propagating its colour.
    // Invalidate only the affected source, never the study or the whole layout.
    function watchStyle(p, src, off) {
        let frame = null
        const repaint = () => {
            if (frame !== null || stopped) return
            frame = requestAnimationFrame(() => {
                frame = null
                if (stopped || !p.shapes.has(src) || p.waiting) return
                try {
                    const model = src.model()
                    if (model.dataSourceForId?.(src.id()) !== src) return
                    src.updateAllViews()
                    model.updateSource(src)
                    stats.repaints++
                } catch { stats.errors++ }
            })
        }
        listen(src._onTemplateApplied, repaint, off)
        listen(src.properties?.().childs().linecolor, repaint, off)
        off.push(() => { if (frame !== null) cancelAnimationFrame(frame) })
    }
    function defer(p, settle = 0) {
        if (!p.waiting) stats.deferred++
        p.waiting = true
        if (!p.timer && p.retries < 6) {
            p.timer = setTimeout(() => {
                p.timer = undefined
                p.change()
            }, Math.max(settle, Math.min(1200, 100 * 2 ** p.retries++)))
        }
    }
    function scan(p, results) {
        const {chart, i} = p
        try {
            if (window.WSBackendConnection?.isConnected?.() === false) {
                p.disconnected = true
                defer(p)
                return
            }
            const symbol = chart.symbol()
            const widget = chart._chartWidget
            const series = widget?.model()?.mainSeries?.()
            if (series?.isCompleted?.() === false || series?.isStarted?.() === false) {
                defer(p)
                return
            }
            if (p.disconnected) {
                p.disconnected = false
                p.settleUntil = performance.now() + 180
                p.retries = 0
            }
            // TradingView may temporarily remove all drawings while loading a symbol.
            // Do not feed this intermediate empty set back to Pine.
            const settle = p.settleUntil ? p.settleUntil - performance.now() : 0
            if (!symbol || settle > 0 || widget?.isReady?.() === false ||
                series?.isLoading?.() ||
                widget?.lineToolsSynchronizer?.()?.hasPendingLoadRequests?.()) {
                defer(p, settle)
                return
            }
            clearTimeout(p.timer)
            p.timer = undefined
            p.retries = 0
            p.waiting = false
            const studies = chart.getAllStudies().filter(x => supported.has(x.name))
            if (!studies.length) { clearShapes(p); return }
            stats.scans++
            const prices = new Set(), live = new Set()
            let top = -Infinity
            for (const item of chart.getAllShapes()) {
                if (!['horizontal_line', 'horizontal_ray'].includes(item.name)) continue
                const shape = chart.getShapeById(item.id)
                const src = shape._source
                live.add(src)
                if (!p.shapes.has(src)) {
                    const off = []
                    p.shapes.set(src, off)
                    listen(src.normalizedPointsChanged?.(), p.change, off)
                    listen(src.properties?.().childs().visible, p.change, off)
                    watchStyle(p, src, off)
                }
                if (shape.isHidden()) continue
                const price = shape.getPoints()[0]?.price
                if (!Number.isFinite(price)) continue
                prices.add(+price.toPrecision(14))
                top = Math.max(top, src.zorder())
            }
            for (const [src, off] of p.shapes) {
                if (!live.has(src)) { dispose(off); p.shapes.delete(src) }
            }
            const value = prices.size ? symbol + '|' + [...prices].sort((a,b) => a-b).join(',') : ''
            for (const item of studies) {
                const labels = supported.get(item.name)
                const study = chart.getStudyById(item.id)
                const meta = study._study.metaInfo()
                const feed = meta.inputs.find(x => x.name === labels[0])
                const toggle = meta.inputs.find(x => x.name === labels[1])
                if (!feed || !toggle) continue
                const inputs = study.getInputValues()
                const current = inputs.find(x => x.id === feed.id)
                if (!current || typeof current.value !== 'string' || symbol !== chart.symbol()) continue
                if (current.value !== value) {
                    study.setInputValues([{id: feed.id, value}])
                    stats.writes++
                }
                // Do not reorder the entire pane again on every edit.
                if (inputs.find(x => x.id === toggle.id)?.value && study._study.zorder() < top && !attempted.has(study._study)) {
                    attempted.add(study._study)
                    study.bringToFront()
                }
                results.push([i, symbol, prices.size])
            }
        } catch (error) {
            stats.errors++
            stats.lastError = String(error).slice(0, 120)
            results.push([i, String(error)])
        }
    }
    function sync() {
        const results = [], live = new Set()
        if (stopped) return results
        pending.clear()
        for (let i = 0; i < api.chartsCount(); i++) {
            const chart = api.chart(i)
            live.add(chart)
            const p = panes.get(chart) || bind(chart, i)
            p.i = i
            scan(p, results)
        }
        for (const [chart, p] of panes) {
            if (!live.has(chart)) { dispose(p.off); clearShapes(p); panes.delete(chart) }
        }
        return results
    }
    function startDrag() { dragging = true }
    function finishDrag() {
        dragging = false
        if (pending.size || rebind) schedule()
    }
    for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'blur']) {
        const fn = type === 'pointerdown' ? startDrag : finishDrag
        window.addEventListener(type, fn, true)
        handlers.push(() => window.removeEventListener(type, fn, true))
    }
    function layout() { rebind = true; schedule() }
    for (const event of ['layout_changed', 'chart_loaded']) {
        try {
            api.subscribe(event, layout)
            handlers.push(() => api.unsubscribe(event, layout))
        } catch { /* optional Desktop events */ }
    }
    window[key] = {sync, stats, stop() {
        stopped = true
        dispose(handlers)
        for (const p of panes.values()) { dispose(p.off); clearShapes(p) }
        panes.clear()
        templates.clear()
        pending.clear()
        delete window[key]
    }}
    return sync()
})()
