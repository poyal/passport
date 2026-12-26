'use strict'
// All monitor coordinates are in the server's virtual pixel space.
function project(monitors, view, x, y, index = -1) {
  if (
    !Array.isArray(monitors) ||
    !monitors.length ||
    monitors.length > 16 ||
    !Number.isInteger(index) ||
    index < -1 ||
    index >= monitors.length
  )
    return null
  const screens = index === -1 ? monitors : [monitors[index]]
  if (
    ![view.x, view.y, view.w, view.h, x, y].every(Number.isFinite) ||
    view.w <= 0 ||
    view.h <= 0
  )
    return null
  for (const m of screens)
    if (
      ![m.x, m.y, m.w, m.h].every(Number.isSafeInteger) ||
      m.w <= 0 ||
      m.h <= 0 ||
      m.w > 8192 ||
      m.h > 8192
    )
      return null
  const l = Math.min(...screens.map((m) => m.x)),
    t = Math.min(...screens.map((m) => m.y))
  const w = Math.max(...screens.map((m) => m.x + m.w)) - l,
    h = Math.max(...screens.map((m) => m.y + m.h)) - t
  if (w > 32768 || h > 32768 || w <= 0 || h <= 0) return null
  const k = Math.min(view.w / w, view.h / h)
  const px = l + Math.floor((x - view.x - (view.w - w * k) / 2) / k),
    py = t + Math.floor((y - view.y - (view.h - h * k) / 2) / k)
  const hits = screens.filter(
    (m) => px >= m.x && px < m.x + m.w && py >= m.y && py < m.y + m.h,
  )
  return hits.length === 1
    ? { monitor: monitors.indexOf(hits[0]), x: px, y: py }
    : null
}
class Input {
  constructor(session, owner, layout, view, send) {
    this.s = session
    this.owner = owner
    this.layout = layout
    this.view = view
    this.send = send
    this.gen = session.gen
    this.index = -1
    this.down = new Map()
    this.token = null
    this.previous = null
    this.wheel = 0
  }
  accept(t) {
    const s = this.s
    if (
      !s.tick(t) ||
      s.gen !== this.gen ||
      s.group.owner !== this.owner ||
      !s.shown ||
      s.state !== 'live' ||
      s.group.rights !== 'control'
    ) {
      this.clear()
      return false
    }
    return true
  }
  clear() {
    this.down.clear()
    this.token = null
    this.previous = null
    this.wheel = 0
  }
  // The routing layer owns focus and timestamps. Never forward arbitrary renderer payloads.
  event(e, t) {
    if (!this.accept(t)) return false
    if (e.kind === 'blur' || e.kind === 'switch') {
      for (const [k, d] of this.down)
        this.send({ kind: d.kind, code: d.code, point: this.previous })
      this.s.input(this.owner, this.gen, 'blur', 0, t)
      this.clear()
      if (e.kind === 'switch') {
        if (
          !Number.isInteger(e.index) ||
          e.index < -1 ||
          e.index >= this.layout.length
        )
          return false
        this.index = e.index
      }
      return true
    }
    if (e.kind === 'compose') {
      if (
        this.token !== null ||
        !Number.isSafeInteger(e.id) ||
        e.id < 0 ||
        e.id <= (this.lastId ?? -1)
      )
        return false
      this.token = this.lastId = e.id
      return true
    }
    if (e.kind === 'cancel' || e.kind === 'commit') {
      if (this.token === null || this.token !== e.id) return false
      this.token = null
      if (e.kind === 'cancel') return true
      if (
        typeof e.text !== 'string' ||
        !e.text.length ||
        e.text.length > 128 ||
        /[\x00-\x1f\x7f]/.test(e.text) ||
        !e.text.isWellFormed()
      )
        return false
      this.send({ kind: 'unicode', text: e.text })
      return true
    }
    const isKey = ['keyDown', 'keyUp'].includes(e.kind)
    if (!isKey && !['move', 'buttonDown', 'buttonUp', 'wheel'].includes(e.kind))
      return false
    if (isKey && this.token !== null && e.kind === 'keyDown') return false
    let point
    if (!isKey) {
      point = project(this.layout, this.view, e.x, e.y, this.index)
      if (!point && e.kind === 'buttonUp') point = this.previous
      if (!point) return false
      this.previous = point
      if (e.kind === 'move') {
        this.send({ kind: 'move', point })
        return true
      }
      if (e.kind === 'wheel') {
        if (!Number.isFinite(e.delta) || Math.abs(e.delta) > 1200) return false
        this.wheel += e.delta
        const steps = Math.trunc(this.wheel / 120)
        this.wheel -= steps * 120
        if (steps) this.send({ kind: 'wheel', steps, point })
        return true
      }
    }
    const tag = (isKey ? 'k' : 'b') + e.code,
      down = e.kind.endsWith('Down')
    if (
      this.down.has(tag) === down ||
      !this.s.input(this.owner, this.gen, e.kind, e.code, t)
    )
      return false
    if (down)
      this.down.set(tag, { kind: isKey ? 'keyUp' : 'buttonUp', code: e.code })
    else this.down.delete(tag)
    this.send({ kind: e.kind, code: e.code, point })
    return true
  }
}
module.exports = { Input, project }
