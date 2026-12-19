// Hardware illustrations drawn with CSS so they also work in Riff’s offline frame.
const powerArt = (() => {
  const logo = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path stroke="#609cff" d="M12 3 3.4 8v8L12 21l8.6-5V8Z"/><path stroke="#48d6bf" d="m3.4 8 8.6 5 8.6-5M12 13v8"/><path stroke="#9c8bff" d="m7.7 5.5 8.6 5V15"/></svg>`
  const lines = {
    right: 'm9 6 6 6-6 6',
    recall: 'M9 5 3 11l6 6M3 11h12a6 6 0 0 1 6 6v2',
    stop: 'M5 5h14v14H5Z',
    arrow: 'M4 12h16m-6-6 6 6-6 6',
    net: 'M12 10v4M3 17v-3h18v3M8 3h8v6H8zM1 17h5v5H1zM10 17h4v5h-4zM18 17h5v5h-5z',
  }
  const ic = (k, n = 14) =>
    `<svg width="${n}" height="${n}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="${lines[k]}"/></svg>`
  function hw(id) {
    return `<span aria-hidden="true" class="silicon d${id}">${
      id < 2
        ? '<i class="box-front"><i></i><b></b><em></em></i><i class="box-top"><svg viewBox="0 0 24 24" width="11" height="11"><path d="m12 3-9 5v8l9 5 9-5V8Zm0 10L3 8m9 5 9-5m-9 5v8" stroke="#525961" fill="none" stroke-width="2.3" stroke-linejoin="round"/></svg></i>'
        : '<i class="lid"><i></i></i><i class="base"></i>'
    }</span>`
  }
  function route(id, count, enabled, pulse) {
    const x = (344 * (id - 0.5)) / count
    const start = 172 + (x - 172) * 0.135
    const d = `M${start} 80 C${start} 104 ${x} 94 ${x} 136`
    const path = (cls, offset = 0) => `<path d="${d}" class="${cls}" style="--start:${offset}ms"/>`
    return `<g class="pipe hue-${id} ${enabled ? 'enabled' : ''}">${path('trace')}${pulse ? path('stream', -330 * id) + path('mark', -330 * id) : ''}</g>`
  }
  return { logo, ic, hw, route }
})()
