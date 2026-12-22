/**
 * Where textures and decals fall on a model, evaluated in the shader from a
 * point's position, normal and surface UV, so a mapping can be dragged
 * without touching geometry. The formulas are those in the header of
 * `crates/of-model/src/texture_map.rs`; both are tested against
 * `crates/of-model/tests/fixtures/texture-mapping.json`.
 */
import type { MappingKind, TextureMapping } from '../../../shared/tools.gen'

/** A decal shows only within its image, and a projected one only facing its axis by this much. */
const DECAL_FACING = '1e-4'
/** Normal components this close count as equal in a box mapping. */
const BOX_TIE = '1e-4'

const KINDS: Record<MappingKind, number> = {
  surface: 0,
  projection: 1,
  box: 2,
  cylindrical: 3,
  spherical: 4,
}

/**
 * `mapUv` gives tiles, `mapStep` how much they change over a small step
 * `dp`. The step is worked out rather than taken from neighbouring pixels, as
 * those may be on the other side of a seam or a box's corner.
 */
export const MAPPING_GLSL = /* glsl */ `
struct Mapping {
  int kind;
  vec3 origin;
  mat3 frame;
  vec2 size;
  /** Cosine and sine of the rotation. */
  vec2 turn;
  vec2 offset;
  /** -1 where mirrored. */
  vec2 flip;
};

/** Signs and axes of a box side: millimetres along it are d.xy or its like. */
vec2 boxSide(vec3 k, vec3 d) {
  vec3 a = abs(k);
  if (a.z >= a.x - ${BOX_TIE} && a.z >= a.y - ${BOX_TIE}) return vec2(k.z < 0.0 ? -d.x : d.x, d.y);
  if (a.x >= a.y - ${BOX_TIE}) return vec2(k.x < 0.0 ? -d.y : d.y, d.z);
  return vec2(k.y < 0.0 ? d.x : -d.x, d.z);
}

vec2 mapTiles(Mapping m, vec2 mm) {
  return m.flip * vec2(dot(m.turn, mm), dot(vec2(-m.turn.y, m.turn.x), mm)) / m.size;
}

vec2 mapUv(Mapping m, vec3 p, vec3 n, vec2 surface) {
  vec3 q = (p - m.origin) * m.frame;
  vec2 mm = q.xy;
  if (m.kind == ${KINDS.surface}) mm = surface;
  else if (m.kind == ${KINDS.box}) mm = boxSide(n * m.frame, q);
  else if (m.kind >= ${KINDS.cylindrical}) {
    float angle = q.x == 0.0 && q.y == 0.0 ? 0.0 : atan(-q.x, q.y);
    if (m.kind == ${KINDS.cylindrical}) mm = vec2(angle * length(q.xy), q.z);
    else {
      float r = length(q);
      mm = r < 1e-12 ? vec2(0.0) : vec2(angle, asin(clamp(q.z / r, -1.0, 1.0))) * r;
    }
  }
  return mapTiles(m, mm) - m.flip * m.offset;
}

vec2 mapStep(Mapping m, vec3 p, vec3 n, vec3 dp, vec2 dSurface) {
  vec3 d = dp * m.frame;
  vec2 mm = d.xy;
  if (m.kind == ${KINDS.surface}) mm = dSurface;
  else if (m.kind == ${KINDS.box}) mm = boxSide(n * m.frame, d);
  else if (m.kind >= ${KINDS.cylindrical}) {
    vec3 q = (p - m.origin) * m.frame;
    float around = max(length(q.xy), 1e-6);
    float angle = q.x == 0.0 && q.y == 0.0 ? 0.0 : atan(-q.x, q.y);
    float turn = (q.x * d.y - q.y * d.x) / (around * around);
    float out2 = dot(q.xy, d.xy) / around;
    if (m.kind == ${KINDS.cylindrical}) mm = vec2(turn * around + angle * out2, d.z);
    else {
      float r = max(length(q), 1e-6);
      float grow = dot(q, d) / r;
      float up = asin(clamp(q.z / r, -1.0, 1.0));
      mm = vec2(turn, (d.z - q.z / r * grow) / around) * r + vec2(angle, up) * grow;
    }
  }
  return mapTiles(m, mm);
}

/** Whether a decal can show on a surface with this outward normal. */
bool decalFaces(Mapping m, vec3 n) {
  return m.kind != ${KINDS.projection} || dot(n, m.frame[2]) > ${DECAL_FACING};
}
`

/** The values of a `Mapping` in the shader; `frame` is column by column. */
export interface MappingValues {
  kind: number
  origin: number[]
  frame: number[]
  size: number[]
  turn: number[]
  offset: number[]
  flip: number[]
}

type V = [number, number, number]
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: V, b: V): V => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
const unit = (a: V): V | null => {
  const l = Math.hypot(...a)
  return l > 0 && Number.isFinite(1 / l) ? [a[0] / l, a[1] / l, a[2] / l] : null
}

/** The mapping frame: right, up and normal. */
export function mappingFrame(axis: V, up: V): [V, V, V] {
  const z = unit(axis) ?? [0, 0, 1]
  let y: V = [0, 1, 0]
  for (const w of [up, [0, 1, 0] as V, [1, 0, 0] as V]) {
    const u = unit(w)
    if (!u) continue
    const along = dot(u, z)
    const rest: V = [u[0] - z[0] * along, u[1] - z[1] * along, u[2] - z[2] * along]
    if (Math.hypot(...rest) > 1e-6) {
      y = unit(rest)!
      break
    }
  }
  return [cross(y, z), y, z]
}

/** Work out the parts every point shares, in double precision. */
export function mappingValues(m: TextureMapping): MappingValues {
  const { rotation = 0 } = m
  return {
    kind: KINDS[m.kind ?? 'surface'],
    origin: m.origin ?? [0, 0, 0],
    frame: mappingFrame(m.axis ?? [0, 0, 1], m.up ?? [0, 1, 0]).flat(),
    size: m.size ?? [100, 100],
    turn: [Math.cos(rotation), Math.sin(rotation)],
    offset: m.offset ?? [0, 0],
    flip: [m.mirror_u ? -1 : 1, m.mirror_v ? -1 : 1],
  }
}
