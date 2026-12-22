/**
 * The built-in environments, drawn in code: the light that comes from every
 * direction, linear RGB, where 1 is the white of the screen and lamps are
 * brighter. +Y is up. No imports, so tests can load it alone.
 */

type Rgb = [number, number, number]

export type EnvironmentName = 'studio' | 'soft_box' | 'warehouse' | 'outdoor' | 'sunset' | 'night'

/** A bright panel facing the middle: where it stands, its width and height, and its brightness. */
export interface LightPanel {
  at: Rgb
  size: [number, number]
  light: number
}

export const STUDIO_PANELS: LightPanel[] = [
  // Overhead softbox.
  { at: [0, 8, 1], size: [7, 5], light: 1.9 },
  // Tall strips left and right, so round parts get a clean highlight.
  { at: [-8, 2.5, 4], size: [2.5, 8], light: 2.6 },
  { at: [8, 2, 3], size: [3.5, 7], light: 1.8 },
  // Two at the back for rims, one low in front.
  { at: [-5, 3, -8], size: [3, 6], light: 1.8 },
  { at: [6, 4, -7], size: [3, 5], light: 1.8 },
  { at: [1, -1, 9], size: [7, 2], light: 0.9 },
]

const clamp01 = (x: number) => Math.min(1, Math.max(0, x))
const mix = (a: number, b: number, t: number) => a + (b - a) * t
const mix3 = (a: Rgb, b: Rgb, t: number): Rgb => [
  mix(a[0], b[0], t),
  mix(a[1], b[1], t),
  mix(a[2], b[2], t),
]
const add = (a: Rgb, b: Rgb, k = 1): Rgb => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const scale = (a: Rgb, k: number): Rgb => [a[0] * k, a[1] * k, a[2] * k]
const step = (from: number, to: number, x: number) => {
  const t = clamp01((x - from) / (to - from))
  return t * t * (3 - 2 * t)
}
const dot = (a: Rgb, b: Rgb) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const unit = (a: Rgb): Rgb => scale(a, 1 / Math.hypot(...a))
/** 1 inside a stripe `width` wide around 0, soft over `edge`. */
const stripe = (x: number, width: number, edge: number) =>
  1 - step(width / 2 - edge, width / 2 + edge, Math.abs(x))
/** Distance to the nearest multiple of `every`. */
const fold = (x: number, every: number) => x - every * Math.round(x / every)

function hash(x: number, y: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

function noise(x: number, y: number): number {
  const [i, j] = [Math.floor(x), Math.floor(y)]
  const [u, v] = [step(0, 1, x - i), step(0, 1, y - j)]
  return mix(mix(hash(i, j), hash(i + 1, j), u), mix(hash(i, j + 1), hash(i + 1, j + 1), u), v)
}

/** Several sizes of noise at once, 0 to 1. */
const clouds = (x: number, y: number) =>
  noise(x, y) * 0.5 +
  noise(x * 2.1, y * 2.1) * 0.27 +
  noise(x * 4.3, y * 4.3) * 0.15 +
  noise(x * 8.7, y * 8.7) * 0.08

interface Placed {
  toward: Rgb
  distance: number
  right: Rgb
  up: Rgb
  half: [number, number]
  light: number
}

/** Panels turned to face the middle, as `Object3D.lookAt` turns them. */
const placed = (panels: LightPanel[]): Placed[] =>
  panels.map(({ at, size, light }) => {
    const toward = unit(at)
    const right = unit([-toward[2], 0, toward[0]])
    const up: Rgb = [
      right[1] * toward[2] - right[2] * toward[1],
      right[2] * toward[0] - right[0] * toward[2],
      right[0] * toward[1] - right[1] * toward[0],
    ]
    return {
      toward,
      distance: Math.hypot(...at),
      right,
      up,
      half: [size[0] / 2, size[1] / 2],
      light,
    }
  })

/** The nearest panel seen toward `d`: how much of it there is at this spot, and its brightness. */
function panelAt(panels: Placed[], d: Rgb, edge: number): { cover: number; light: number } {
  let best = { cover: 0, light: 0 }
  let nearest = Infinity
  for (const p of panels) {
    const facing = dot(d, p.toward)
    if (facing <= 0) continue
    const t = p.distance / facing
    const x = Math.abs(dot(d, p.right) * t) - p.half[0]
    const y = Math.abs(dot(d, p.up) * t) - p.half[1]
    const cover = (1 - step(-edge, edge, x)) * (1 - step(-edge, edge, y))
    if (cover > 0 && t < nearest) {
      nearest = t
      best = { cover, light: p.light }
    }
  }
  return best
}

const studioPanels = placed(STUDIO_PANELS)
function studio(d: Rgb): Rgb {
  const wall = d[1] < 0 ? mix(0.36, 0.28, step(0, 0.5, -d[1])) : mix(0.36, 0.5, step(0, 0.8, d[1]))
  const { cover, light } = panelAt(studioPanels, d, 0.06)
  const v = mix(wall, light, cover)
  return [v, v, v]
}

const softPanels = placed([
  { at: [0, 6, 0.01], size: [9, 9], light: 2.2 },
  { at: [-8, 1.5, 1], size: [8, 7], light: 1.3 },
  { at: [8, 1.5, 1], size: [8, 7], light: 1.3 },
])
function softBox(d: Rgb): Rgb {
  const wall = mix(0.5, 0.8, step(-1, 1, d[1]))
  const { cover, light } = panelAt(softPanels, d, 1.6)
  const v = mix(wall, light, cover)
  return [v, v, v * 0.99]
}

/** A hall 30 m wide, 50 m long and 9 m high, seen from 1.6 m above its floor. */
const HALL = { x: 15, z: 25, floor: -1.6, roof: 7.4 }
function warehouse(d: Rgb): Rgb {
  const reach = (v: number, low: number, high: number) =>
    v > 1e-9 ? high / v : v < -1e-9 ? low / v : Infinity
  const tx = reach(d[0], -HALL.x, HALL.x)
  const ty = reach(d[1], HALL.floor, HALL.roof)
  const tz = reach(d[2], -HALL.z, HALL.z)
  const t = Math.min(tx, ty, tz)
  const [x, y, z] = scale(d, t)
  if (t === ty && d[1] < 0) {
    // Worn concrete in slabs, with the lamps' shine on it.
    const worn = 0.2 + 0.1 * clouds(x * 0.7 + 40, z * 0.7 + 40)
    const joint = Math.max(stripe(fold(x, 5), 0.05, 0.03), stripe(fold(z, 5), 0.05, 0.03))
    const shine = 0.12 * step(0.9, 0, Math.abs(fold(x, 6)) / 3)
    return scale([1, 0.98, 0.94], worn * (1 - 0.4 * joint) + shine)
  }
  if (t === ty) {
    // Rows of lamps under a dark roof, between beams.
    const lamp = stripe(fold(x, 6), 0.9, 0.08) * stripe(fold(z, 5), 3.4, 0.1)
    const beam = stripe(fold(z - 2.5, 5), 0.5, 0.05)
    const roof = 0.16 + 0.03 * stripe(fold(x, 0.8), 0.4, 0.1) - 0.08 * beam
    return add(scale([0.95, 0.98, 1], roof * (1 - lamp)), [6.5, 6.7, 6.9], lamp)
  }
  const along = t === tx ? z : x
  const height = y - HALL.floor
  // Sheet walls over a painted base, with columns.
  const sheet = 0.34 + 0.03 * Math.sin(along * 14)
  const column = stripe(fold(along + 2.5, 5), 0.45, 0.05)
  let wall: Rgb = height < 1.3 ? [0.16, 0.2, 0.24] : [sheet, sheet * 0.98, sheet * 0.94]
  wall = mix3(wall, [0.2, 0.21, 0.23], column)
  // Windows high along both sides, and a daylit door at one end.
  if (t === tx) {
    const pane = stripe(height - 6.3, 1.8, 0.05) * stripe(fold(along, 5), 3.8, 0.05)
    const bars = Math.max(stripe(fold(along, 0.95), 0.07, 0.03), stripe(height - 6.3, 0.07, 0.03))
    wall = mix3(wall, d[0] > 0 ? [3.2, 3.6, 4.2] : [1.9, 2.2, 2.7], pane * (1 - bars))
  } else if (d[2] < 0) {
    const door = stripe(x, 5, 0.05) * (1 - step(4.4, 4.5, height))
    wall = mix3(wall, [2.4, 2.6, 2.8], door)
  }
  return wall
}

/** Toward the sun; outdoors it is where the default key light is. */
const NOON = unit([0.5, 1, 0.7])
const DUSK = unit([-0.75, 0.13, -0.65])
const MOON = unit([0.5, 0.62, 0.6])

/** Hills along the horizon: how high they reach, as the sine of the elevation. */
function hills(d: Rgb, height: number, detail: number): number {
  const flat = Math.hypot(d[0], d[2]) || 1
  const [x, z] = [d[0] / flat, d[2] / flat]
  return height * (0.35 + clouds(x * detail + 20, z * detail + 20))
}

/** Clouds overhead, spread toward the horizon as a flat layer is. */
function cover(d: Rgb, size: number, thick: number): number {
  const s = size / (d[1] + 0.12)
  return step(thick, thick + 0.25, clouds(d[0] * s + 60, d[2] * s + 60)) * step(0.02, 0.2, d[1])
}

function outdoor(d: Rgb): Rgb {
  const ridge = hills(d, 0.07, 3)
  if (d[1] < 0) {
    const s = 1.6 / Math.max(-d[1], 0.03)
    const grass = 0.8 + 0.4 * clouds(d[0] * s + 90, d[2] * s + 90)
    // Grass fades into the haze.
    return mix3(scale([0.2, 0.235, 0.13], grass), [0.34, 0.4, 0.36], step(0.25, 0, -d[1]))
  }
  if (d[1] < ridge) return mix3([0.34, 0.4, 0.36], [0.3, 0.37, 0.4], d[1] / ridge)
  const sky = mix3([0.78, 0.87, 0.98], [0.2, 0.38, 0.78], Math.pow(clamp01(d[1]), 0.55))
  const near = clamp01(dot(d, NOON))
  const cloudy = cover(d, 1.3, 0.47) * 0.85
  let light = mix3(sky, [1.05, 1.07, 1.1], cloudy)
  light = add(light, [1, 0.94, 0.8], 0.5 * near ** 24 + 1.6 * near ** 400)
  return add(light, [40, 37, 32], step(0.9991, 0.9996, near))
}

function sunset(d: Rgb): Rgb {
  const near = clamp01(dot(d, DUSK))
  const ridge = hills(d, 0.055, 4)
  // The side of the sky where the sun is stays warm.
  const side = 0.5 + 0.5 * (d[0] * DUSK[0] + d[2] * DUSK[2])
  const low = mix3([0.42, 0.3, 0.42], [1.5, 0.62, 0.22], side)
  if (d[1] < 0) return mix3(scale(low, 0.35), [0.1, 0.075, 0.08], step(0, 0.35, -d[1]))
  if (d[1] < ridge) return scale(low, 0.28)
  const high: Rgb = [0.13, 0.15, 0.33]
  const middle = mix3([0.32, 0.24, 0.42], [0.85, 0.42, 0.36], side)
  let light =
    d[1] < 0.28
      ? mix3(low, middle, step(0, 0.28, d[1]))
      : mix3(middle, high, step(0.28, 0.85, d[1]))
  // Clouds lit from below.
  light = mix3(light, mix3([0.45, 0.28, 0.38], [1.7, 0.72, 0.4], side), cover(d, 1, 0.5) * 0.7)
  light = add(light, [1.6, 0.75, 0.25], 1.1 * near ** 12 + 2 * near ** 150)
  return add(light, [30, 16, 6], step(0.9988, 0.9994, near))
}

function night(d: Rgb): Rgb {
  if (d[1] < 0) {
    // A dark square, a little lit by its lamps.
    return mix3([0.045, 0.04, 0.045], [0.02, 0.022, 0.03], step(0, 0.4, -d[1]))
  }
  let light = mix3([0.1, 0.095, 0.14], [0.012, 0.018, 0.045], Math.pow(d[1], 0.45))
  const around = Math.atan2(d[2], d[0]) / (2 * Math.PI) + 0.5
  // Blocks of a skyline, with windows lit here and there.
  const blocks = 46
  const block = Math.floor(around * blocks)
  const height = 0.05 + 0.2 * hash(block, 7) ** 1.5
  if (d[1] < height) {
    const column = around * blocks * 7
    const row = d[1] * 75
    const lit = hash(Math.floor(column), Math.floor(row) + 100) > 0.68
    const pane =
      stripe(column - Math.floor(column) - 0.5, 0.6, 0.05) *
      stripe(row - Math.floor(row) - 0.5, 0.55, 0.05)
    const warm = hash(Math.floor(column) + 31, Math.floor(row))
    const glow = mix3([2.2, 1.4, 0.6], [1.3, 1.6, 2.1], step(0.6, 0.8, warm))
    return add([0.018, 0.02, 0.03], glow, lit ? pane : 0)
  }
  // Stars.
  const [u, v] = [Math.floor(around * 700), Math.floor(Math.asin(clamp01(d[1])) * 220)]
  if (hash(u, v) > 0.9975) light = add(light, [0.7, 0.75, 0.9], hash(v, u))
  // The moon through haze is what mostly lights the model.
  const near = clamp01(dot(d, MOON))
  light = add(light, [0.55, 0.68, 1], 1.5 * near ** 18 + 1.5 * near ** 300)
  return add(light, [9, 9.6, 11], step(0.9982, 0.9988, near))
}

const LIGHT: Record<EnvironmentName, (d: Rgb) => Rgb> = {
  studio,
  soft_box: softBox,
  warehouse,
  outdoor,
  sunset,
  night,
}

export const ENVIRONMENT_NAMES = Object.keys(LIGHT) as EnvironmentName[]

/** Average brightness of a strip about the horizon, for ink that must show on it. */
export function horizonBrightness(name: EnvironmentName): number {
  let sum = 0
  for (let i = 0; i < 64; i++) {
    const a = (i / 32) * Math.PI
    const [r, g, b] = LIGHT[name](unit([Math.cos(a), ((i % 5) - 2) * 0.12, Math.sin(a)]))
    sum += Math.min(1, 0.2126 * r + 0.7152 * g + 0.0722 * b) / 64
  }
  return sum
}

/**
 * RGBA floats, the bottom row first, laid out as three.js reads an
 * equirectangular image: u = atan2(z, x) / 2π + ½, v = asin(y) / π + ½.
 */
export function environmentPixels(
  name: EnvironmentName,
  width: number,
  height: number,
): Float32Array<ArrayBuffer> {
  const light = LIGHT[name]
  const data = new Float32Array(4 * width * height)
  let at = 0
  for (let row = 0; row < height; row++) {
    const elevation = ((row + 0.5) / height - 0.5) * Math.PI
    const [y, flat] = [Math.sin(elevation), Math.cos(elevation)]
    for (let column = 0; column < width; column++) {
      const a = ((column + 0.5) / width - 0.5) * 2 * Math.PI
      const [r, g, b] = light([flat * Math.cos(a), y, flat * Math.sin(a)])
      data[at++] = r
      data[at++] = g
      data[at++] = b
      data[at++] = 1
    }
  }
  return data
}
