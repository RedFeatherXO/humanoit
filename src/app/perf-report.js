// Perf feedback for Meik: records load/panel/slider latencies, frame times
// and longtasks, copies a JSON report to the clipboard on demand.
// Inert until the button is used; observers are passive and cheap.
const PANELS = ['Hair', 'Face', 'Body', 'Eyes', 'Style', 'Clothing', 'Hands', 'Feet', 'Pose', 'Animation', 'Presets', 'Wire', 'Studio', 'Clay', 'Rig']
const data = {
  startedAt: new Date().toISOString(),
  load: {},
  panels: {},
  sliders: [],
  longtasks: [],
  frames: [],
}
let lastClick = null

function record(bucket, name, ms) {
  const list = bucket[name] ??= []
  list.push(Math.round(ms))
  if (list.length > 50) list.shift()
}

function settle(start, done) {
  requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now() - start)))
}

export function installPerfReport() {
  if (window.__perfReport) return
  window.__perfReport = data
  const nav = performance.getEntriesByType('navigation')[0]
  if (nav) data.load = {
    domContentLoadedMs: Math.round(nav.domContentLoadedEventEnd),
    loadEventMs: Math.round(nav.loadEventEnd),
    responseEndMs: Math.round(nav.responseEnd),
  }
  data.load.readyMs = Math.round(performance.now())

  try {
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) {
        data.longtasks.push({ atMs: Math.round(e.startTime), durationMs: Math.round(e.duration) })
        if (data.longtasks.length > 200) data.longtasks.shift()
      }
    }).observe({ entryTypes: ['longtask'] })
  } catch {}

  // Frame times via rAF deltas, capped ring buffer.
  let lastFrame = performance.now()
  const tick = now => {
    const delta = now - lastFrame
    lastFrame = now
    if (delta > 0 && delta < 5000) {
      data.frames.push(Math.round(delta * 10) / 10)
      if (data.frames.length > 600) data.frames.shift()
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)

  document.addEventListener('click', event => {
    const el = event.target.closest?.('button,[role=button]')
    const label = el?.textContent?.trim()
    if (label && PANELS.includes(label)) {
      const start = performance.now()
      settle(start, ms => record(data.panels, label, ms))
    }
  }, true)

  document.addEventListener('input', event => {
    const el = event.target
    if (el?.type !== 'range') return
    const start = performance.now()
    const name = el.getAttribute('aria-label') || el.name || 'slider'
    settle(start, ms => {
      data.sliders.push({ name, ms: Math.round(ms), atMs: Math.round(start) })
      if (data.sliders.length > 100) data.sliders.shift()
    })
  }, true)

  const btn = document.createElement('button')
  btn.textContent = 'Perf-Bericht kopieren'
  btn.title = 'Kopiert einen JSON-Perf-Bericht in die Zwischenablage'
  Object.assign(btn.style, {
    position: 'fixed', right: '12px', bottom: '12px', zIndex: 99999,
    padding: '8px 12px', borderRadius: '8px', border: '1px solid #555',
    background: 'rgba(20,20,20,.85)', color: '#eee', fontSize: '13px',
    cursor: 'pointer', opacity: '.75',
  })
  btn.addEventListener('mouseenter', () => btn.style.opacity = '1')
  btn.addEventListener('mouseleave', () => btn.style.opacity = '.75')
  btn.addEventListener('click', async () => {
    const report = buildReport()
    const text = JSON.stringify(report, null, 2)
    try {
      await navigator.clipboard.writeText(text)
      btn.textContent = 'Kopiert! Einfach bei Muse einfügen'
    } catch {
      const ta = document.createElement('textarea')
      ta.value = text
      document.body.append(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
      btn.textContent = 'Kopiert! Einfach bei Muse einfügen'
    }
    setTimeout(() => btn.textContent = 'Perf-Bericht kopieren', 3000)
  })
  document.body.append(btn)
}

function stats(values) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const avg = values.reduce((a, b) => a + b, 0) / values.length
  return {
    count: values.length,
    avgMs: Math.round(avg * 10) / 10,
    p95Ms: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
    maxMs: sorted[sorted.length - 1],
  }
}

function gpuInfo() {
  try {
    const canvas = document.createElement('canvas')
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl')
    if (!gl) return null
    const ext = gl.getExtension('WEBGL_debug_renderer_info')
    return {
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
      maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
    }
  } catch { return null }
}

export function buildReport() {
  return {
    type: 'humanoit-perf-report',
    version: 1,
    timestamp: new Date().toISOString(),
    startedAt: data.startedAt,
    url: location.href,
    userAgent: navigator.userAgent,
    hardwareConcurrency: navigator.hardwareConcurrency,
    deviceMemoryGB: navigator.deviceMemory ?? null,
    gpu: gpuInfo(),
    load: data.load,
    panelsMs: Object.fromEntries(Object.entries(data.panels).map(([k, v]) => [k, { values: v, ...stats(v) }])),
    sliders: data.sliders,
    sliderStats: stats(data.sliders.map(s => s.ms)),
    frames: stats(data.frames),
    longtasks: {
      count: data.longtasks.length,
      totalMs: data.longtasks.reduce((a, t) => a + t.durationMs, 0),
      worst: [...data.longtasks].sort((a, b) => b.durationMs - a.durationMs).slice(0, 20),
    },
  }
}
