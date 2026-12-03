// One scope for the whole module: top-level names in a classic script are globals,
// shared with edrys.js.
;(() => {
  'use strict'

  // serial-plotter.py --emit hides its samples in the terminal output as OSC sequences,
  //   ESC ] 7770 ; edrys-plot ; {"type":"radar","samples":[[90,42],...]} BEL
  // and module-pyxtermjs at the station sends every piece of that output to the room as
  // `pty-output_<execute>`. This module listens to those messages (promiscuous), so the
  // terminal needs no change. A sequence can be split across two messages.
  const MARKER = '\x1b]7770;edrys-plot;'
  const END = '\x07'
  const MAX_PENDING = 65536 // an unterminated sequence longer than this is dropped
  const MAX_SERIES = 6
  const IDLE_MS = 3000
  const DEFAULTS = { execute: 'execute', maxPoints: 250, radarRange: 0 }

  // Configs can be an object, a string, '' or undefined; '' means "default"
  function settings() {
    const merged = { ...DEFAULTS }
    for (const c of [Edrys.module.config, Edrys.module[Edrys.role + 'Config']]) {
      if (!c || typeof c !== 'object') continue
      for (const [key, value] of Object.entries(c)) {
        if (value !== '' && value !== null && value !== undefined) merged[key] = value
      }
    }
    merged.execute = String(merged.execute)
    merged.maxPoints = Math.max(10, Math.min(5000, Math.round(Number(merged.maxPoints)) || DEFAULTS.maxPoints))
    merged.radarRange = Math.max(0, Number(merged.radarRange) || 0)
    return merged
  }

  // ---- reading the sequences out of the terminal output ----

  /** Splits terminal output into plot payloads; keeps an incomplete sequence for the next call. */
  class Extractor {
    constructor() {
      this.pending = ''
    }

    feed(text) {
      this.pending += text
      const payloads = []
      for (;;) {
        const first = this.pending.indexOf(MARKER)
        if (first < 0) {
          this.pending = markerStart(this.pending)
          break
        }
        const end = this.pending.indexOf(END, first + MARKER.length)
        if (end < 0) {
          this.pending = this.pending.slice(first)
          if (this.pending.length > MAX_PENDING) this.pending = ''
          break
        }
        // the last marker before the end: an earlier one is a cut-off sequence
        const start = this.pending.lastIndexOf(MARKER, end)
        try {
          payloads.push(JSON.parse(this.pending.slice(start + MARKER.length, end)))
        } catch (error) {
          // not ours, or damaged: skip it
        }
        this.pending = this.pending.slice(end + 1)
      }
      return payloads
    }
  }

  /** The end of `text` that could be the start of a marker cut off by the message boundary. */
  function markerStart(text) {
    for (let k = Math.min(text.length, MARKER.length - 1); k > 0; k--) {
      if (MARKER.startsWith(text.slice(-k))) return text.slice(-k)
    }
    return ''
  }

  // ---- the data ----

  const data = {
    type: null, // 'line' or 'radar', from the payloads
    stopped: false,
    receivedAt: 0,
    // line: name -> [[sample number, value], ...], in the order the names came
    series: new Map(),
    count: 0,
    // radar: one distance per degree, a new sweep overwrites the last one
    radar: new Array(181).fill(null),
    last: null,
  }

  function reset(type) {
    data.type = type
    data.series = new Map()
    data.count = 0
    data.radar = new Array(181).fill(null)
    data.last = null
  }

  function apply(payload, maxPoints) {
    if (!payload || typeof payload !== 'object') return false
    const type = payload.type === 'radar' || payload.type === 'line' ? payload.type : null
    if (!type) return false
    if (payload.start || type !== data.type) reset(type)
    data.stopped = !!payload.stop
    data.receivedAt = Date.now()
    const samples = Array.isArray(payload.samples) ? payload.samples : []
    for (const sample of samples) {
      if (type === 'radar') addRadar(sample)
      else addLine(sample, maxPoints)
    }
    return true
  }

  function addRadar(sample) {
    if (!Array.isArray(sample) || sample.length < 2) return
    const angle = Math.round(Number(sample[0]))
    const distance = Number(sample[1])
    if (!(angle >= 0 && angle <= 180) || !Number.isFinite(distance)) return
    data.radar[angle] = distance
    data.last = [angle, distance]
  }

  function addLine(sample, maxPoints) {
    if (!sample || typeof sample !== 'object' || Array.isArray(sample)) return
    let added = false
    for (const [rawName, rawValue] of Object.entries(sample)) {
      const value = Number(rawValue)
      if (!Number.isFinite(value)) continue
      const name = String(rawName).slice(0, 40)
      if (!data.series.has(name)) {
        if (data.series.size >= MAX_SERIES) continue
        data.series.set(name, [])
      }
      const points = data.series.get(name)
      points.push([data.count + 1, value])
      // drop old points in steps, not one by one
      if (points.length > maxPoints * 1.5) points.splice(0, points.length - maxPoints)
      added = true
    }
    if (added) data.count++
  }

  // ---- drawing ----

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  }

  function colors() {
    return {
      text: cssVar('--edrys-text'),
      muted: cssVar('--edrys-muted'),
      sweep: cssVar('--edrys-error'),
      mono: cssVar('--edrys-mono') || 'monospace',
      series: [1, 2, 3, 4, 5, 6].map((i) => cssVar('--plot-' + i)),
    }
  }

  /** The smallest 1, 2 or 5 times a power of ten that is >= value. */
  function niceStep(value) {
    if (!(value > 0)) return 1
    const power = 10 ** Math.floor(Math.log10(value))
    return [1, 2, 5, 10].map((m) => m * power).find((s) => s >= value)
  }

  // Grid lines in the muted text colour: faint ones behind the data, strong ones for the
  // axes and the outer ring.
  const GRID_ALPHA = 0.4

  function strokeGrid(ctx, c, strong, path) {
    ctx.save()
    ctx.lineWidth = 1
    ctx.strokeStyle = c.muted
    ctx.globalAlpha = strong ? 1 : GRID_ALPHA
    ctx.beginPath()
    path()
    ctx.stroke()
    ctx.restore()
  }

  function label(value, step) {
    // round off the error the tick loops add up; `|| 0` turns -0 into 0
    const rounded = Math.round(value / step) * step || 0
    const digits = Math.max(0, -Math.floor(Math.log10(step)))
    return rounded.toFixed(Math.min(digits, 6))
  }

  function drawLine(ctx, w, h, c, maxPoints) {
    const start = Math.max(data.count - maxPoints, 0)
    const end = start + maxPoints
    let min = Infinity
    let max = -Infinity
    for (const points of data.series.values()) {
      for (const [n, v] of points) {
        if (n <= start) continue
        if (v < min) min = v
        if (v > max) max = v
      }
    }
    if (!Number.isFinite(min)) return
    if (min === max) {
      min -= 1
      max += 1
    }
    const yStep = niceStep((max - min) / 5)
    const yLow = Math.floor(min / yStep) * yStep
    const yHigh = Math.ceil(max / yStep) * yStep

    ctx.font = `12px ${c.mono}`
    const yLabels = []
    for (let y = yLow; y <= yHigh + yStep / 2; y += yStep) yLabels.push([y, label(y, yStep)])
    const left = 12 + Math.max(...yLabels.map(([, t]) => ctx.measureText(t).width))
    const right = 16
    const top = 12
    const bottom = 26
    const plotW = Math.max(w - left - right, 10)
    const plotH = Math.max(h - top - bottom, 10)
    const px = (n) => left + ((n - start) / (end - start)) * plotW
    const py = (v) => top + (1 - (v - yLow) / (yHigh - yLow)) * plotH

    ctx.fillStyle = c.muted
    ctx.textAlign = 'right'
    ctx.textBaseline = 'middle'
    for (const [y, text] of yLabels) {
      const yy = Math.round(py(y)) + 0.5
      strokeGrid(ctx, c, y === yLow, () => {
        ctx.moveTo(left, yy)
        ctx.lineTo(left + plotW, yy)
      })
      ctx.fillText(text, left - 6, yy)
    }
    const xx = Math.round(left) + 0.5
    strokeGrid(ctx, c, true, () => {
      ctx.moveTo(xx, top)
      ctx.lineTo(xx, Math.round(py(yLow)) + 0.5)
    })
    const xStep = niceStep((end - start) / Math.max(2, Math.floor(plotW / 80)))
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    for (let n = Math.ceil(start / xStep) * xStep; n <= end; n += xStep) {
      ctx.fillText(String(n), px(n), top + plotH + 6)
    }

    ctx.save()
    ctx.beginPath()
    ctx.rect(left, top, plotW, plotH)
    ctx.clip()
    ctx.lineWidth = 2
    ctx.lineJoin = 'round'
    let i = 0
    for (const points of data.series.values()) {
      ctx.strokeStyle = c.series[i++ % c.series.length]
      ctx.beginPath()
      let first = true
      for (const [n, v] of points) {
        if (n <= start) continue
        if (first) ctx.moveTo(px(n), py(v))
        else ctx.lineTo(px(n), py(v))
        first = false
      }
      ctx.stroke()
    }
    ctx.restore()
  }

  function drawRadar(ctx, w, h, c, range) {
    const known = []
    data.radar.forEach((d, a) => d !== null && known.push([a, d]))
    // all distances 0 (a sensor without echo) still gets a ring of 1
    const reach = range || Math.max(...known.map(([, d]) => Math.abs(d))) || 1
    const step = niceStep(reach / 3)
    const radius = range || step * Math.ceil(reach / step)

    ctx.font = `12px ${c.mono}`
    const pad = 16
    const labelRoom = 30 // the angle labels outside the outer ring
    const scale = Math.max(
      Math.min((w - 2 * (pad + labelRoom)) / (2 * radius), (h - pad - labelRoom - 26) / radius),
      1e-9,
    )
    const cx = w / 2
    const cy = h - 26
    const at = (a, d) => [
      cx + d * scale * Math.cos((a * Math.PI) / 180),
      cy - d * scale * Math.sin((a * Math.PI) / 180),
    ]

    ctx.fillStyle = c.muted
    ctx.textAlign = 'center'
    ctx.textBaseline = 'top'
    for (let r = step; r <= radius + step / 1000; r += step) {
      strokeGrid(ctx, c, r > radius - step / 1000, () => ctx.arc(cx, cy, r * scale, Math.PI, 2 * Math.PI))
      ctx.fillText(label(r, step), cx + r * scale, cy + 6)
      ctx.fillText(label(r, step), cx - r * scale, cy + 6)
    }
    // a fixed radarRange that is no multiple of the step still gets its outer ring
    if (Math.abs(radius / step - Math.round(radius / step)) > 1e-6) {
      strokeGrid(ctx, c, true, () => ctx.arc(cx, cy, radius * scale, Math.PI, 2 * Math.PI))
    }
    ctx.fillText('0', cx, cy + 6)
    ctx.textBaseline = 'middle'
    for (let a = 0; a <= 180; a += 30) {
      const [x, y] = at(a, radius)
      // 0° and 180° make the baseline
      strokeGrid(ctx, c, a === 0 || a === 180, () => {
        ctx.moveTo(cx, cy)
        ctx.lineTo(x, y)
      })
      const [lx, ly] = at(a, radius + 16 / scale)
      ctx.fillText(`${a}°`, lx, Math.min(ly, cy - 8))
    }

    if (data.last) {
      const [x, y] = at(data.last[0], radius)
      ctx.strokeStyle = c.sweep
      ctx.lineWidth = 2
      ctx.beginPath()
      ctx.moveTo(cx, cy)
      ctx.lineTo(x, y)
      ctx.stroke()
    }
    ctx.fillStyle = c.series[0]
    for (const [a, d] of known) {
      if (d < 0 || d > radius) continue // outside a fixed radarRange
      const [x, y] = at(a, d)
      ctx.beginPath()
      ctx.arc(x, y, 3, 0, 2 * Math.PI)
      ctx.fill()
    }
  }

  // ---- the page ----

  function status() {
    if (!data.type) return 'wait'
    if (data.stopped) return 'stopped'
    return Date.now() - data.receivedAt > IDLE_MS ? 'idle' : 'live'
  }

  function formatValue(v) {
    return Math.abs(v) >= 1e5 || (v !== 0 && Math.abs(v) < 1e-3) ? v.toExponential(2) : String(+v.toFixed(3))
  }

  function main() {
    const s = settings()
    const subject = 'pty-output_' + s.execute
    const extractor = new Extractor()
    const canvas = document.getElementById('plot')
    const empty = document.getElementById('empty')
    const pill = document.getElementById('status')
    const readout = document.getElementById('readout')
    const clear = document.getElementById('clear')
    let framePending = false
    let shownStatus = null

    // Students usually start the plotter through the editor's Execute, so they only get
    // a plain message; the teacher and the station also get what the station has to run.
    function showEmpty() {
      const p = document.createElement('p')
      p.textContent = t('noData')
      empty.replaceChildren(p)
      if (Edrys.role === 'teacher' || Edrys.role === 'station') {
        const hint = document.createElement('p')
        hint.className = 'hint'
        const command = document.createElement('code')
        command.textContent = 'serial-plotter.py --emit'
        let execute = []
        if (s.execute !== DEFAULTS.execute) {
          const subjectCode = document.createElement('code')
          subjectCode.textContent = s.execute
          execute = fill('execute', { subject: subjectCode })
        }
        hint.append(...fill('mustRun', { command, execute }))
        empty.append(hint)
      }
      empty.hidden = false
    }

    function updateStatus() {
      const now = status()
      if (now === shownStatus) return
      shownStatus = now
      pill.className = 'edrys-pill' + (now === 'live' ? ' ok' : '')
      pill.textContent = t(now)
    }

    function updateReadout(c) {
      const items = []
      if (data.type === 'line') {
        let i = 0
        for (const [name, points] of data.series) {
          const item = document.createElement('span')
          const swatch = document.createElement('span')
          swatch.className = 'swatch'
          swatch.style.background = c.series[i++ % c.series.length]
          const label = document.createElement('span')
          label.className = 'name'
          label.textContent = name
          const last = points[points.length - 1]
          item.append(swatch, label, last ? formatValue(last[1]) : '–')
          items.push(item)
        }
      } else if (data.type === 'radar' && data.last) {
        const item = document.createElement('span')
        item.textContent = `${data.last[0]}° → ${formatValue(data.last[1])}`
        items.push(item)
      }
      readout.replaceChildren(...items)
    }

    function draw() {
      framePending = false
      const dpr = window.devicePixelRatio || 1
      const w = canvas.clientWidth
      const h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr)
        canvas.height = Math.round(h * dpr)
      }
      const ctx = canvas.getContext('2d')
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      ctx.clearRect(0, 0, w, h)
      if (hasData() && w > 0 && h > 0) {
        if (data.type === 'radar') drawRadar(ctx, w, h, colors(), s.radarRange)
        else drawLine(ctx, w, h, colors(), s.maxPoints)
      }
    }

    function hasData() {
      return data.type === 'radar' ? data.last !== null : data.count > 0
    }

    // The canvas waits for the next animation frame, which the browser pauses while the
    // module is out of sight; the text around it is updated right away.
    function refresh() {
      if (hasData()) empty.hidden = true
      else if (empty.hidden || empty.querySelector('.loading')) showEmpty()
      updateReadout(colors())
      clear.disabled = !hasData()
      updateStatus()
      if (framePending) return
      framePending = true
      requestAnimationFrame(draw)
    }

    // Tests read the plot through this (the canvas has no text to look at).
    window.serialPlot = {
      snapshot: () => ({
        type: data.type,
        status: status(),
        count: data.count,
        series: Object.fromEntries([...data.series].map(([name, points]) => [name, points.map(([, v]) => v)])),
        radar: data.radar.filter((d) => d !== null).length,
        last: data.last,
      }),
    }

    Edrys.onMessage(({ from, subject: got, body }) => {
      if (got !== subject || typeof body !== 'string') return
      // only the station's terminal output: anyone in the room could send this subject
      if (Edrys.liveClass?.users?.[from]?.role !== 'station') return
      let changed = false
      for (const payload of extractor.feed(body)) changed = apply(payload, s.maxPoints) || changed
      if (changed) refresh()
    }, true)

    function translate() {
      clear.title = t('clear')
      clear.setAttribute('aria-label', t('clear'))
      canvas.setAttribute('aria-label', t('plot'))
      empty.querySelector('.loading')?.replaceChildren(t('loading'))
      if (!empty.hidden && !empty.querySelector('.loading')) showEmpty()
      shownStatus = null
      updateStatus()
    }

    clear.addEventListener('click', () => {
      reset(data.type)
      refresh()
    })

    new ResizeObserver(refresh).observe(canvas)
    Edrys.onTheme(refresh)
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (!document.documentElement.dataset.theme) refresh()
    })
    setInterval(updateStatus, 1000)

    translate()
    refresh()
    Edrys.onLanguage?.(translate)
  }

  Edrys.onReady(main)
})()
