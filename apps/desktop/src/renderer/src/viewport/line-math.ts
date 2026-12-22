/**
 * The arithmetic of silhouettes, kept in one place for the shader and its
 * tests. The bodies are written in the part of GLSL that is also JavaScript
 * once types are taken off (vectors only go through functions), so
 * `scripts/viewport-test.mjs` runs the very text the shader is built from.
 */
type Type = 'float' | 'vec3'

export interface ShaderFunction {
  returns: Type
  params: [Type, string][]
  body: string
}

export const LINE_MATH: Record<string, ShaderFunction> = {
  /** Above zero where a surface with normal `n` faces the viewer; see `TURN`. */
  facing: {
    returns: 'float',
    params: [
      ['vec3', 'n'],
      ['vec3', 'eye'],
    ],
    body: 'return dot(n, eye) - TURN;',
  },
  /** Where the outline crosses the side from `p` to `q`, which face the viewer by `gp` and `gq`. */
  crossing: {
    returns: 'vec3',
    params: [
      ['vec3', 'p'],
      ['float', 'gp'],
      ['vec3', 'q'],
      ['float', 'gq'],
    ],
    body: 'return mix(p, q, gp / (gp - gq));',
  },
  /**
   * How far to raise an outline toward the eye because of one side of its
   * triangle, `dp` long, over which the unit normal changes by `dn`.
   *
   * The outline lies on a facet, and where that facet is just past edge-on
   * the next one covers it, for at most half a facet. Only the part of the
   * side that goes round the bend counts: the facets of a cylinder are as
   * long as it is, which has nothing to do with how round they are. The way
   * to the next facet is longer when the view is oblique to the bend.
   *
   * Hollow surfaces, whose normals close in, stay where they are: inside a
   * solid their outlines are always covered.
   */
  lift: {
    returns: 'float',
    params: [
      ['vec3', 'dp'],
      ['vec3', 'dn'],
      ['vec3', 'eye'],
    ],
    body: `float turn = length(dn);
  if (turn < 1e-3) return 0.0;
  float chord = max(dot(dp, dn), 0.0) / turn;
  return 0.5 * chord / max(abs(dot(dn, eye)) / turn, 0.5);`,
  },
}

/** The functions as GLSL source. */
export const LINE_MATH_GLSL = Object.entries(LINE_MATH)
  .map(
    ([name, f]) =>
      `${f.returns} ${name}(${f.params.map((p) => p.join(' ')).join(', ')}) {\n  ${f.body}\n}\n`,
  )
  .join('')
