// One-shot display settings for a fresh Russian ATR/E study. Never copy prices or money inputs.
(() => {
    const api = window.TradingViewApi
    const results = []
    for (let i = 0; i < api.chartsCount(); i++) {
        const chart = api.chart(i)
        const symbol = chart.symbol()
        const tf = chart.resolution()
        const nas = symbol === 'CAPITALCOM:NAS100'
        if (!(nas || symbol === 'SPREADEX:SPX') || !['1', '5'].includes(tf)) continue
        const day = 'Текущий торговый день'
        const changes = tf === '1' ? {
            1: nas ? 0.1 : 1, 6: 0.05, 8: 2, 11: 10, 15: 2, 16: 2,
            26: 10, 27: 2, 31: 0.05, 74: '1', 78: 0.08, 108: false, 111: true,
            ...(nas ? {12: day} : {})
        } : {23: day, 24: '% дневного ATR(5)', 25: 0.15, ...(nas ? {} : {21: 2})}
        for (const item of chart.getAllStudies()) {
            if (item.name !== 'ATR/E + Микробары + Лимитки') continue
            const study = chart.getStudyById(item.id)
            const meta = study._study.metaInfo().inputs.filter(x => /^in_\d+$/.test(x.id))
            const label = symbol + ' ' + tf + 'м'
            if (![119, 120, 123].includes(meta.length) || meta[118].name !== 'Горизонтали · авто' ||
                (meta.length === 123 && meta[122].name !== 'Сначала свежие пары') ||
                meta[74].name !== 'TF' || meta[111].name !== 'Пройдено') {
                results.push([i, label + ' — другая версия, пропущено'])
                continue
            }
            const values = new Map(study.getInputValues().map(x => [x.id, x.value]))
            const updates = Object.entries(changes).map(([k, value]) => ({id: 'in_' + k, value}))
                .filter(x => values.get(x.id) !== x.value)
            if (updates.some(x => values.get(x.id) !== meta.find(m => m.id === x.id)?.defval)) {
                results.push([i, label + ' — уже настроен, пропущено'])
                continue
            }
            if (updates.length) study.setInputValues(updates)
            results.push([i, label, updates.length])
        }
    }
    return results
})()
