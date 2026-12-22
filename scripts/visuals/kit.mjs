// Shared helpers for the visuals smoke scenarios.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'

export const near = (a, b, tolerance, what) =>
  assert.ok(Math.abs(a - b) <= tolerance, `${what}: ${a} is not ${b} ± ${tolerance}`)
export const nearVec = (a, b, tolerance, what) =>
  assert.ok(
    a.every((v, i) => Math.abs(v - b[i]) <= tolerance),
    `${what}: ${a} is not ${b} ± ${tolerance}`,
  )
export const unit = (v) => v.map((x) => x / Math.hypot(...v))
export const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0)

/** Ways to drive and measure the viewport. */
export async function viewportKit({ js, click, wait, win }) {
  const frame = () =>
    js('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
  const store = (expr) =>
    js(`(async () => { const s = window.__openforgeStore.getState(); return ${expr} })()`)
  // `v` is the view's camera and `e` its engine.
  const nav = (expr) =>
    js(
      `(() => { const n = window.__openforgeNavigation.getState(), v = n.view, e = n.tools.engine; return ${expr} })()`,
    )
  const shot = async (name) => {
    const base = process.env.OPENFORGE_SMOKE_SCREENSHOT
    if (!base) return
    await frame()
    writeFileSync(
      base.replace(/\.png$/, '') + `-visuals-${name}.png`,
      (await win.capturePage()).toPNG(),
    )
  }
  const noErrors = async (what) =>
    assert.deepEqual(await js('window.__smokeErrors'), [], `${what}: renderer errors`)

  // The view once any animation is over.
  const pose = async () => {
    await frame()
    await wait(() => nav('v.animation === null'), 'view settles')
    await frame()
    const p = await nav('v.pose()')
    const back = unit(p.position.map((x, i) => x - p.target[i]))
    return { ...p, back, halfHeight: await nav('v.settled.halfHeight') }
  }
  /** Where a model point is on the page. */
  const onScreen = (p) =>
    nav(`(() => {
      const r = e.canvas.getBoundingClientRect()
      const s = e.toScreen(v.target.clone().set(${p.join(',')}))
      return [r.left + s.x, r.top + s.y]
    })()`)
  const input = (type, x, y, extra = {}) =>
    win.webContents.sendInputEvent({ type, x: Math.round(x), y: Math.round(y), ...extra })
  const press = { button: 'left', clickCount: 1 }
  const clickAt = async (x, y) => {
    input('mouseMove', x, y)
    input('mouseDown', x, y, press)
    input('mouseUp', x, y, press)
    await frame()
  }
  const drag = async (from, to, steps = 6) => {
    input('mouseMove', ...from)
    input('mouseDown', ...from, press)
    for (let i = 1; i <= steps; i++) {
      const at = from.map((v, k) => v + ((to[k] - v) * i) / steps)
      input('mouseMove', ...at, { button: 'left', modifiers: ['leftButtonDown'] })
      await frame()
    }
    input('mouseUp', ...to, press)
    await frame()
  }
  const key = async (key, init = {}) => {
    await js(
      `document.querySelector('.viewport canvas').dispatchEvent(new KeyboardEvent('keydown', { key: ${JSON.stringify(key)}, bubbles: true, cancelable: true, ...${JSON.stringify(init)} })), void 0`,
    )
    await frame()
  }
  const menu = async (label, item) => {
    await click(label)
    await click(item)
  }
  const view = async (name) => {
    await store(`(s.setView(${JSON.stringify(name)}), true)`)
    return pose()
  }
  const canvas = await nav(
    '(() => { const r = e.canvas.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height } })()',
  )

  return {
    canvas,
    clickAt,
    drag,
    frame,
    input,
    key,
    menu,
    nav,
    noErrors,
    onScreen,
    pose,
    shot,
    store,
    view,
  }
}

/** Reading what is drawn at points of the model. */
export function inkOf({ nav }) {
  // Read the picture around model points: is there ink, and what covers them.
  const look = (points) =>
    nav(`(() => {
      e.draw()
      const gl = e.renderer.getContext(), r = e.renderer.getPixelRatio()
      return ${JSON.stringify(points)}.map((p) => {
        const s = e.toScreen(v.target.clone().set(...p))
        const b = new Uint8Array(36)
        gl.readPixels(Math.floor(s.x * r) - 1, Math.floor((e.canvas.clientHeight - s.y) * r) - 1, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, b)
        let ink = false
        for (let i = 0; i < 36; i += 4) ink ||= b[i + 3] > 110 && b[i] + b[i + 1] + b[i + 2] < 330
        return { ink, at: [...b.slice(16, 20)] }
      })
    })()`)
  /** How much of the line from `a` to `b` is drawn, 0 to 1, leaving out its ends. */
  const inked = async (a, b) => {
    // Closer together than the dashes, or they could all land on ink.
    const n = 240
    const points = Array.from({ length: n }, (_, i) =>
      a.map((x, k) => x + (b[k] - x) * (0.12 + (0.76 * i) / (n - 1))),
    )
    return (await look(points)).filter((p) => p.ink).length / n
  }
  const covered = async (point) => (await look([point]))[0].at[3] > 250
  return { inked, look, covered }
}
export const all = (share, what) => assert.ok(share > 0.95, `${what} is drawn: ${share}`)
export const none = (share, what) => assert.ok(share < 0.15, `${what} is not drawn: ${share}`)
export const broken = (share, what) =>
  assert.ok(share > 0.4 && share < 0.95, `${what} is broken: ${share}`)
