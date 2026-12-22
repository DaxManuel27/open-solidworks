// Generated from the core tool catalog (crates/openforge/src/tools). Do not edit:
// run `cargo run -p openforge -- generate` instead.
// Lengths are millimetres and angles radians.

export type About = {
  axis: Ref
  /** Radians. */
  angle: number
}

/** Direction sense for mates between oriented entities. */
export type Alignment = 'aligned' | 'anti_aligned' | 'closest'

/** How the flat length of a bend is found. */
export type Allowance =
  | {
    type: 'k_factor'
    k: number
  }
  | {
    type: 'bend_allowance'
    value: number
  }
  | {
    type: 'bend_deduction'
    value: number
  }
  | {
    type: 'bend_table'
    table: string
  }
  | {
    type: 'bend_calculation'
    ranges: CalculationRange[]
  }

export type Along = {
  reference: Ref
  /** mm. */
  distance: number
}

/** What to analyse. */
export type Analysis =
  | {
    type: 'draft'
    pull: Ref
    /** Required draft, radians. */
    angle: number
    reverse?: boolean
  }
  | {
    type: 'undercut'
    pull: Ref
    reverse?: boolean
  }
  | {
    type: 'deviation'
    mesh: string
    body?: string | null
    /** Report the share of vertices within each distance, mm. */
    limits?: number[]
  }
  | {
    type: 'projected_area'
    faces: Ref[]
    plane: Ref
    hidden?: boolean
  }
  | {
    type: 'compare'
    a: string
    b: string
  }
  | {
    type: 'curvature'
    kind?: CurvatureKind
    /** 0 display quality to 1 about ten times finer. */
    precision?: number
  }
  | {
    type: 'zebra'
    precision?: number
  }
  | {
    type: 'thickness'
    target: number
    /** Sphere method: let sharp convex edges read zero. */
    corners_zero?: boolean
    method?: ThicknessMethod
    mode?: ThicknessMode
    precision?: number
  }
  | {
    type: 'edge_deviation'
    edges?: Ref[]
    samples?: number
  }
  | {
    type: 'curvature_combs'
    density?: number
    edges?: Ref[]
    entities?: number[]
    scale?: number
    /**
     * A sketch whose curves get combs, all of them when `entities` is
     * empty.
     */
    sketch?: number | null
  }
  | {
    type: 'symmetry'
    plane: Ref
    /** mm. */
    tolerance?: number
  }
  | {
    type: 'draft_field'
    pull: Ref
    precision?: number
    reverse?: boolean
  }

/** Where an annotation is attached. */
export type Anchor =
  | {
    type: 'sheet'
    at: [number, number]
  }
  | {
    type: 'model'
    target: ViewRef
    at: [number, number]
  }

/** A face that sets an edge flange's angle. */
export type AngleFrom = {
  /** A planar face. */
  face: Ref
  /** Run parallel to the face; square to it otherwise. */
  parallel?: boolean
}

export type AnnotationKind =
  | {
    type: 'note'
    /** Where the text's bottom-left corner sits. */
    at: [number, number]
    text: string
    /** Radians, counter-clockwise. */
    angle?: number
    border?: Border
    height?: number | null
    /** Leader jog (a horizontal shoulder at the text). */
    jog?: boolean
    leader?: Anchor | null
  }
  | {
    type: 'dimension'
    dim: 'linear'
    /**
     * Where the value text goes, sheet mm: relative to the annotation's
     * view when it has one; for imported model dimensions, relative to the
     * middle of what they measure (so they follow model changes). The
     * dimension line passes through it.
     */
    at: [number, number]
    a: Pick
    arrows?: Arrows
    b?: Pick | null
    /** A second line of text under the value. */
    below?: string
    /** Also show the value in inches; the standard decides when unset. */
    dual?: boolean | null
    /** A radius whose center is off the sheet: jogged dimension line. */
    foreshortened?: boolean
    /** An inspection dimension: value in a rounded frame. */
    inspection?: boolean
    orientation?: Orient
    /** A reference dimension: value in parentheses. */
    parentheses?: boolean
    /** Decimal places of the value; the standard's when unset. */
    precision?: number | null
    prefix?: string
    suffix?: string
    /** Replaces the value; `<DIM>` stands for it. */
    text?: string | null
    tolerance?: Tolerance
    tolerance_precision?: number | null
  }
  | {
    type: 'dimension'
    dim: 'angular'
    /**
     * Where the value text goes, sheet mm: relative to the annotation's
     * view when it has one; for imported model dimensions, relative to the
     * middle of what they measure (so they follow model changes). The
     * dimension line passes through it.
     */
    at: [number, number]
    a: Pick
    b: Pick
    arrows?: Arrows
    /** A second line of text under the value. */
    below?: string
    /** Also show the value in inches; the standard decides when unset. */
    dual?: boolean | null
    /** A radius whose center is off the sheet: jogged dimension line. */
    foreshortened?: boolean
    /** An inspection dimension: value in a rounded frame. */
    inspection?: boolean
    /** A reference dimension: value in parentheses. */
    parentheses?: boolean
    /** Decimal places of the value; the standard's when unset. */
    precision?: number | null
    prefix?: string
    suffix?: string
    /** Replaces the value; `<DIM>` stands for it. */
    text?: string | null
    tolerance?: Tolerance
    tolerance_precision?: number | null
  }
  | {
    type: 'dimension'
    dim: 'radius'
    /**
     * Where the value text goes, sheet mm: relative to the annotation's
     * view when it has one; for imported model dimensions, relative to the
     * middle of what they measure (so they follow model changes). The
     * dimension line passes through it.
     */
    at: [number, number]
    target: Pick
    arrows?: Arrows
    /** A second line of text under the value. */
    below?: string
    /** Also show the value in inches; the standard decides when unset. */
    dual?: boolean | null
    /** A radius whose center is off the sheet: jogged dimension line. */
    foreshortened?: boolean
    /** An inspection dimension: value in a rounded frame. */
    inspection?: boolean
    /** A reference dimension: value in parentheses. */
    parentheses?: boolean
    /** Decimal places of the value; the standard's when unset. */
    precision?: number | null
    prefix?: string
    suffix?: string
    /** Replaces the value; `<DIM>` stands for it. */
    text?: string | null
    tolerance?: Tolerance
    tolerance_precision?: number | null
  }
  | {
    type: 'dimension'
    dim: 'diameter'
    /**
     * Where the value text goes, sheet mm: relative to the annotation's
     * view when it has one; for imported model dimensions, relative to the
     * middle of what they measure (so they follow model changes). The
     * dimension line passes through it.
     */
    at: [number, number]
    target: Pick
    arrows?: Arrows
    /** A second line of text under the value. */
    below?: string
    /** Also show the value in inches; the standard decides when unset. */
    dual?: boolean | null
    /** A radius whose center is off the sheet: jogged dimension line. */
    foreshortened?: boolean
    /** An inspection dimension: value in a rounded frame. */
    inspection?: boolean
    /** A reference dimension: value in parentheses. */
    parentheses?: boolean
    /** Decimal places of the value; the standard's when unset. */
    precision?: number | null
    prefix?: string
    suffix?: string
    /** Replaces the value; `<DIM>` stands for it. */
    text?: string | null
    tolerance?: Tolerance
    tolerance_precision?: number | null
  }
  | {
    type: 'dimension'
    dim: 'arc_length'
    /**
     * Where the value text goes, sheet mm: relative to the annotation's
     * view when it has one; for imported model dimensions, relative to the
     * middle of what they measure (so they follow model changes). The
     * dimension line passes through it.
     */
    at: [number, number]
    target: Pick
    arrows?: Arrows
    /** A second line of text under the value. */
    below?: string
    /** Also show the value in inches; the standard decides when unset. */
    dual?: boolean | null
    /** A radius whose center is off the sheet: jogged dimension line. */
    foreshortened?: boolean
    /** An inspection dimension: value in a rounded frame. */
    inspection?: boolean
    /** A reference dimension: value in parentheses. */
    parentheses?: boolean
    /** Decimal places of the value; the standard's when unset. */
    precision?: number | null
    prefix?: string
    suffix?: string
    /** Replaces the value; `<DIM>` stands for it. */
    text?: string | null
    tolerance?: Tolerance
    tolerance_precision?: number | null
  }
  | {
    type: 'dimension'
    dim: 'chamfer'
    /**
     * Where the value text goes, sheet mm: relative to the annotation's
     * view when it has one; for imported model dimensions, relative to the
     * middle of what they measure (so they follow model changes). The
     * dimension line passes through it.
     */
    at: [number, number]
    edge: Pick
    adjacent: Pick
    arrows?: Arrows
    /** A second line of text under the value. */
    below?: string
    /** Also show the value in inches; the standard decides when unset. */
    dual?: boolean | null
    /** A radius whose center is off the sheet: jogged dimension line. */
    foreshortened?: boolean
    /** An inspection dimension: value in a rounded frame. */
    inspection?: boolean
    /** A reference dimension: value in parentheses. */
    parentheses?: boolean
    /** Decimal places of the value; the standard's when unset. */
    precision?: number | null
    prefix?: string
    suffix?: string
    /** Replaces the value; `<DIM>` stands for it. */
    text?: string | null
    tolerance?: Tolerance
    tolerance_precision?: number | null
  }
  | {
    type: 'dimension'
    dim: 'ordinate'
    /**
     * Where the value text goes, sheet mm: relative to the annotation's
     * view when it has one; for imported model dimensions, relative to the
     * middle of what they measure (so they follow model changes). The
     * dimension line passes through it.
     */
    at: [number, number]
    origin: Pick
    points: Pick[]
    arrows?: Arrows
    /** A second line of text under the value. */
    below?: string
    /** Also show the value in inches; the standard decides when unset. */
    dual?: boolean | null
    /** A radius whose center is off the sheet: jogged dimension line. */
    foreshortened?: boolean
    /** An inspection dimension: value in a rounded frame. */
    inspection?: boolean
    /** A reference dimension: value in parentheses. */
    parentheses?: boolean
    /** Decimal places of the value; the standard's when unset. */
    precision?: number | null
    prefix?: string
    suffix?: string
    /** Replaces the value; `<DIM>` stands for it. */
    text?: string | null
    tolerance?: Tolerance
    tolerance_precision?: number | null
    vertical?: boolean
  }
  | {
    type: 'dimension'
    dim: 'baseline'
    /**
     * Where the value text goes, sheet mm: relative to the annotation's
     * view when it has one; for imported model dimensions, relative to the
     * middle of what they measure (so they follow model changes). The
     * dimension line passes through it.
     */
    at: [number, number]
    base: Pick
    points: Pick[]
    arrows?: Arrows
    /** A second line of text under the value. */
    below?: string
    /** Also show the value in inches; the standard decides when unset. */
    dual?: boolean | null
    /** A radius whose center is off the sheet: jogged dimension line. */
    foreshortened?: boolean
    /** An inspection dimension: value in a rounded frame. */
    inspection?: boolean
    orientation?: Orient
    /** A reference dimension: value in parentheses. */
    parentheses?: boolean
    /** Decimal places of the value; the standard's when unset. */
    precision?: number | null
    prefix?: string
    spacing?: number
    suffix?: string
    /** Replaces the value; `<DIM>` stands for it. */
    text?: string | null
    tolerance?: Tolerance
    tolerance_precision?: number | null
  }
  | {
    type: 'dimension'
    dim: 'chain'
    /**
     * Where the value text goes, sheet mm: relative to the annotation's
     * view when it has one; for imported model dimensions, relative to the
     * middle of what they measure (so they follow model changes). The
     * dimension line passes through it.
     */
    at: [number, number]
    points: Pick[]
    arrows?: Arrows
    /** A second line of text under the value. */
    below?: string
    /** Also show the value in inches; the standard decides when unset. */
    dual?: boolean | null
    /** A radius whose center is off the sheet: jogged dimension line. */
    foreshortened?: boolean
    /** An inspection dimension: value in a rounded frame. */
    inspection?: boolean
    orientation?: Orient
    /** A reference dimension: value in parentheses. */
    parentheses?: boolean
    /** Decimal places of the value; the standard's when unset. */
    precision?: number | null
    prefix?: string
    suffix?: string
    /** Replaces the value; `<DIM>` stands for it. */
    text?: string | null
    tolerance?: Tolerance
    tolerance_precision?: number | null
  }
  | {
    type: 'dimension'
    dim: 'angular_running'
    /**
     * Where the value text goes, sheet mm: relative to the annotation's
     * view when it has one; for imported model dimensions, relative to the
     * middle of what they measure (so they follow model changes). The
     * dimension line passes through it.
     */
    at: [number, number]
    base: Pick
    lines: Pick[]
    arrows?: Arrows
    /** A second line of text under the value. */
    below?: string
    /** Also show the value in inches; the standard decides when unset. */
    dual?: boolean | null
    /** A radius whose center is off the sheet: jogged dimension line. */
    foreshortened?: boolean
    /** An inspection dimension: value in a rounded frame. */
    inspection?: boolean
    /** A reference dimension: value in parentheses. */
    parentheses?: boolean
    /** Decimal places of the value; the standard's when unset. */
    precision?: number | null
    prefix?: string
    suffix?: string
    /** Replaces the value; `<DIM>` stands for it. */
    text?: string | null
    tolerance?: Tolerance
    tolerance_precision?: number | null
  }
  | {
    type: 'dimension'
    dim: 'model'
    /**
     * Where the value text goes, sheet mm: relative to the annotation's
     * view when it has one; for imported model dimensions, relative to the
     * middle of what they measure (so they follow model changes). The
     * dimension line passes through it.
     */
    at: [number, number]
    view: number
    key: string
    arrows?: Arrows
    /** A second line of text under the value. */
    below?: string
    /** Also show the value in inches; the standard decides when unset. */
    dual?: boolean | null
    /** A radius whose center is off the sheet: jogged dimension line. */
    foreshortened?: boolean
    /** An inspection dimension: value in a rounded frame. */
    inspection?: boolean
    /** A reference dimension: value in parentheses. */
    parentheses?: boolean
    /** Decimal places of the value; the standard's when unset. */
    precision?: number | null
    prefix?: string
    suffix?: string
    /** Replaces the value; `<DIM>` stands for it. */
    text?: string | null
    tolerance?: Tolerance
    tolerance_precision?: number | null
  }
  | {
    type: 'dimension'
    dim: 'pmi'
    /**
     * Where the value text goes, sheet mm: relative to the annotation's
     * view when it has one; for imported model dimensions, relative to the
     * middle of what they measure (so they follow model changes). The
     * dimension line passes through it.
     */
    at: [number, number]
    view: number
    annotation: number
    arrows?: Arrows
    /** A second line of text under the value. */
    below?: string
    /** Also show the value in inches; the standard decides when unset. */
    dual?: boolean | null
    /** A radius whose center is off the sheet: jogged dimension line. */
    foreshortened?: boolean
    /** An inspection dimension: value in a rounded frame. */
    inspection?: boolean
    /** A reference dimension: value in parentheses. */
    parentheses?: boolean
    /** Decimal places of the value; the standard's when unset. */
    precision?: number | null
    prefix?: string
    suffix?: string
    /** Replaces the value; `<DIM>` stands for it. */
    text?: string | null
    tolerance?: Tolerance
    tolerance_precision?: number | null
  }
  | {
    type: 'balloon'
    at: [number, number]
    leader: Anchor
    content: BalloonText
    /** Second line of a split circle (quantity by default). */
    lower?: BalloonText | null
    shape?: BalloonShape
    /** Diameter (or side), mm; default from the standard. */
    size?: number | null
    /** Further balloons stacked beside this one, one leader for all. */
    stacked?: BalloonText[]
    /**
     * BOM table the item numbers come from; the first on the sheet when
     * unset.
     */
    table?: number | null
  }
  | {
    type: 'hole_callout'
    at: [number, number]
    /** A circular edge of the hole. */
    target: ViewRef
    /** Replaces the generated text. */
    text?: string | null
  }
  | {
    type: 'center_mark'
    targets: ViewRef[]
    /** Extend the lines past the circle. */
    extended?: boolean
    pattern?: MarkPattern
    /** Mark size, mm of paper; default from the standard. */
    size?: number | null
  }
  | {
    type: 'centerline'
    a: ViewRef
    b?: ViewRef | null
    /** Overshoot past the geometry, mm of paper. */
    extend?: number
  }
  | {
    type: 'surface_finish'
    at: [number, number]
    /** The same requirement all around the part outline. */
    all_around?: boolean
    angle?: number
    /** Lay symbol: `=`, `⊥`, `X`, `M`, `C`, `R`, `P`. */
    lay?: string
    leader?: Anchor | null
    /** Production method (above the long leg). */
    method?: string
    process?: FinishProcess
    /** Roughness requirement text, e.g. `Ra 1.6`. */
    roughness?: string
  }
  | {
    type: 'datum_feature'
    at: [number, number]
    label: string
    target: Anchor
  }
  | {
    type: 'datum_target'
    at: [number, number]
    label: string
    target: Anchor
    /** Point (X), line or area target drawn at the anchor. */
    kind?: TargetKind
    size?: string
  }
  | {
    type: 'gtol'
    at: [number, number]
    rows: GtolRow[]
    /** Text above the frame, e.g. `6X`. */
    above?: string
    leader?: Anchor | null
  }
  | {
    type: 'weld'
    at: [number, number]
    leader: Anchor
    all_around?: boolean
    arrow?: WeldSide | null
    /**
     * A weld bead feature of the model whose size, symbol text and
     * process fill the arrow side and tail.
     */
    bead?: number | null
    field?: boolean
    other?: WeldSide | null
    /** Tail text (process, specification). */
    tail?: string
  }
  | {
    type: 'area_hatch'
    boundary: ([number, number])[]
    angle?: number
    pattern?: Pattern
    scale?: number
  }
  | {
    type: 'revision_cloud'
    shape: CloudShape
    /** Arc size, mm of paper. */
    arc?: number
    /** Revision letter shown in a triangle beside it. */
    revision?: string | null
  }
  | {
    type: 'revision_symbol'
    at: [number, number]
    revision: string
    leader?: Anchor | null
  }
  | {
    type: 'table'
    table: 'bom'
    /** Sheet position of the `anchor` corner, mm. */
    at: [number, number]
    view: number
    anchor?: Corner
    bom?: BomType
    columns?: Column[]
    continued?: Piece[]
    increment?: number
    /** Rows per piece; the rest continue at `continued`. */
    max_rows?: number | null
    numbering?: Numbering
    start?: number
    /** Capital height of cell text; the standard's when unset. */
    text_height?: number | null
  }
  | {
    type: 'table'
    table: 'hole'
    /** Sheet position of the `anchor` corner, mm. */
    at: [number, number]
    origin: Pick
    holes: ViewRef[]
    anchor?: Corner
    /** Combine holes of the same size into one row each. */
    combine?: boolean
    continued?: Piece[]
    /** Rows per piece; the rest continue at `continued`. */
    max_rows?: number | null
    /** Draw each hole's tag beside it. */
    show_tags?: boolean
    tags?: Tags
    /** Capital height of cell text; the standard's when unset. */
    text_height?: number | null
  }
  | {
    type: 'table'
    table: 'revision'
    /** Sheet position of the `anchor` corner, mm. */
    at: [number, number]
    rows: RevisionRow[]
    anchor?: Corner
    continued?: Piece[]
    /** Rows per piece; the rest continue at `continued`. */
    max_rows?: number | null
    /** Number revisions 1, 2, 3 instead of A, B, C. */
    numeric?: boolean
    /** Capital height of cell text; the standard's when unset. */
    text_height?: number | null
  }
  | {
    type: 'table'
    table: 'general'
    /** Sheet position of the `anchor` corner, mm. */
    at: [number, number]
    cells: string[][]
    anchor?: Corner
    continued?: Piece[]
    /** The first row is a header. */
    header?: boolean
    /** Rows per piece; the rest continue at `continued`. */
    max_rows?: number | null
    /** Capital height of cell text; the standard's when unset. */
    text_height?: number | null
  }
  | {
    type: 'table'
    table: 'general_tolerance'
    /** Sheet position of the `anchor` corner, mm. */
    at: [number, number]
    class: ToleranceClass
    anchor?: Corner
    continued?: Piece[]
    /** Rows per piece; the rest continue at `continued`. */
    max_rows?: number | null
    /** Capital height of cell text; the standard's when unset. */
    text_height?: number | null
  }
  | {
    type: 'table'
    table: 'bend'
    /** Sheet position of the `anchor` corner, mm. */
    at: [number, number]
    view: number
    anchor?: Corner
    continued?: Piece[]
    /** Rows per piece; the rest continue at `continued`. */
    max_rows?: number | null
    /** Draw each bend's tag at its bend line. */
    show_tags?: boolean
    /** Capital height of cell text; the standard's when unset. */
    text_height?: number | null
  }
  | {
    type: 'table'
    table: 'punch'
    /** Sheet position of the `anchor` corner, mm. */
    at: [number, number]
    view: number
    anchor?: Corner
    continued?: Piece[]
    /** Rows per piece; the rest continue at `continued`. */
    max_rows?: number | null
    origin?: Pick | null
    /** Capital height of cell text; the standard's when unset. */
    text_height?: number | null
  }
  | {
    type: 'table'
    table: 'cut_list'
    /** Sheet position of the `anchor` corner, mm. */
    at: [number, number]
    view: number
    anchor?: Corner
    /**
     * Property columns after ITEM NO. and QTY.; DESCRIPTION, LENGTH,
     * ANGLE1 and ANGLE2 when empty.
     */
    columns?: string[]
    continued?: Piece[]
    /** Rows per piece; the rest continue at `continued`. */
    max_rows?: number | null
    /** Capital height of cell text; the standard's when unset. */
    text_height?: number | null
  }
  | {
    type: 'table'
    table: 'weld'
    /** Sheet position of the `anchor` corner, mm. */
    at: [number, number]
    view: number
    anchor?: Corner
    continued?: Piece[]
    /** Rows per piece; the rest continue at `continued`. */
    max_rows?: number | null
    /** Capital height of cell text; the standard's when unset. */
    text_height?: number | null
  }

/** One kind of 3D annotation. */
export type AnnotationKind3d =
  | {
    type: 'size'
    feature: number
    /**
     * Which size of a feature with several (`diameter`, `depth`,
     * `width`, `length`, `counterbore_diameter`, ...); the main one when
     * empty.
     */
    size?: string
    tolerance?: Tolerance
  }
  | {
    type: 'location'
    from: PmiTarget
    to: PmiTarget
    measured?: Measured
    tolerance?: Tolerance
  }
  | {
    type: 'angle'
    from: PmiTarget
    to: PmiTarget
    tolerance?: Tolerance
  }
  | {
    type: 'datum'
    label: string
    target: PmiTarget
  }
  | {
    type: 'datum_target'
    label: string
    target: PmiTarget
    /** Where the target sits on the face, model mm. */
    point: [number, number, number]
    kind?: TargetKind
    size?: string
  }
  | {
    type: 'gtol'
    target: PmiTarget
    rows: GtolRow[]
    /** Text above the frame, such as `4X`. */
    above?: string
  }
  | {
    type: 'note'
    text: string
    leader?: PmiTarget | null
  }
  | {
    type: 'surface_finish'
    target: PmiTarget
    all_around?: boolean
    lay?: string
    method?: string
    process?: FinishProcess
    roughness?: string
  }
  | {
    type: 'weld'
    target: PmiTarget
    all_around?: boolean
    arrow?: WeldSide | null
    field?: boolean
    other?: WeldSide | null
    tail?: string
  }

/** One appearance. */
export type Appearance = {
  name: string
  /** Height map for surface finish, used when there is no normal map. */
  bump_map?: TextureRef | null
  bump_scale?: number
  /** A clear lacquer over the base (0–1), as on car paint. */
  clearcoat?: number
  clearcoat_roughness?: number
  /** Base colour, sRGB 0–1. Multiplies the texture when there is one. */
  color?: [number, number, number]
  /** Light the surface gives off, sRGB 0–1. */
  emissive?: [number, number, number]
  emissive_strength?: number
  ior?: number
  mapping?: TextureMapping
  /** 0 dielectric, 1 metal. */
  metalness?: number
  /** Tangent-space normal map for surface finish. */
  normal_map?: TextureRef | null
  normal_scale?: number
  /** 1 opaque, 0 invisible (alpha blending). */
  opacity?: number
  /** 0 mirror, 1 matte. */
  roughness?: number
  texture?: TextureRef | null
  /** Light passing through, as in glass (0–1). */
  transmission?: number
}

/** What an appearance is applied to. */
export type AppearanceTarget =
  | {
    type: 'face'
    face: Ref
  }
  | {
    type: 'feature'
    id: number
  }
  | {
    type: 'body'
    body: string
  }
  | {
    type: 'part'
  }

/** How distances to arcs and circles are taken. */
export type ArcMode = 'center' | 'minimum' | 'maximum'

export type Arrows = 'auto' | 'inside' | 'outside'

export type Axis3 = 'x' | 'y' | 'z'

export type BalloonLayout = 'circular' | 'top' | 'bottom' | 'left' | 'right' | 'square'

export type BalloonShape =
  | 'circle' | 'triangle' | 'hexagon' | 'box' | 'diamond' | 'flag'
  | 'split_circle'
  | 'none'

/** What a balloon shows. */
export type BalloonText =
  | {
    type: 'item'
    component: string[]
  }
  | {
    type: 'quantity'
    component: string[]
  }
  | {
    type: 'property'
    component: string[]
    name: string
  }
  | {
    type: 'text'
    text: string
  }
  | {
    type: 'cut_list_item'
    body: string
  }
  | {
    type: 'cut_list_quantity'
    body: string
  }

export type BeadKind = 'cosmetic' | 'fillet'

/** What a bead follows. */
export type BeadPath =
  | {
    type: 'edges'
    edges: Ref[]
  }
  | {
    type: 'faces'
    from: Ref[]
    to: Ref[]
  }
  | {
    type: 'smart'
    faces: Ref[]
  }

export type BeadSides = 'one' | 'both'

/** Per-feature changes to the body's bend defaults. */
export type BendOverride = {
  allowance?: Allowance | null
  /** Inside radius, mm. */
  radius?: number | null
  relief?: Relief | null
}

/** Where a sketched bend or jog sits relative to its sketch line. */
export type BendPosition = 'centerline' | 'material_inside' | 'material_outside' | 'bend_outside'

/** A mate between geometry on the moved bodies and other geometry. */
export type BodyMate = {
  kind: BodyMateKind
  /** A face, edge, vertex or reference on a moved body. */
  moving: Ref
  /** A face, edge, vertex or reference that stays put. */
  fixed: Ref
}

/** How a mate relates the moved geometry to the fixed geometry. */
export type BodyMateKind =
  | {
    type: 'coincident'
  }
  | {
    type: 'parallel'
  }
  | {
    type: 'perpendicular'
  }
  | {
    type: 'tangent'
  }
  | {
    type: 'concentric'
  }
  | {
    type: 'distance'
    distance: number
  }
  | {
    type: 'angle'
    angle: number
  }

export type BomType = 'top_level' | 'parts_only' | 'indented'

/** Boolean operations. */
export type BoolOp = 'fuse' | 'cut' | 'common'

export type Border = 'none' | 'box' | 'circle'

/**
 * One gap of a break view, along the view's x (vertical break lines) or
 * y axis (horizontal), in view-plane mm relative to the model origin.
 */
export type Break = {
  vertical: boolean
  from: number
  to: number
}

export type BreakStyle = 'straight' | 'curved' | 'zig_zag' | 'small_zig_zag' | 'jagged'

export type BrokenOut = {
  profile: Profile
  depth: number
}

/** One angle range of a bend calculation table. */
export type CalculationRange = {
  /** Degrees, inclusive. */
  from: number
  /** Degrees, inclusive. */
  to: number
  /** The allowance as a length, such as `angle * (radius + 0.44 * thickness)`. */
  formula: string
}

/** A camera pose: where it is, what it looks at and which way is up. */
export type CameraPose = {
  position: [number, number, number]
  target: [number, number, number]
  up: [number, number, number]
  /** Vertical field of view, radians, for perspective. */
  fov?: number | null
  /** Visible height at the target, mm, for orthographic views. */
  height?: number | null
}

/** Which way an end cap's thickness goes. */
export type CapDirection =
  | {
    type: 'outward'
  }
  | {
    type: 'inward'
  }
  | {
    type: 'inset'
    depth: number
  }

/** How far a cap's edge stays in from the profile's edge. */
export type CapOffset =
  | {
    type: 'ratio'
    ratio: number
  }
  | {
    type: 'distance'
    distance: number
  }

export type ChamferMode =
  | {
    type: 'equal'
    distance: number
  }
  | {
    type: 'distance_distance'
    d1: number
    d2: number
  }
  | {
    type: 'angle_distance'
    distance: number
    angle: number
  }

export type Change = 'added' | 'modified' | 'removed'

export type Changed = {
  id: number
  name: string
  /** Feature `type`, such as `extrude` or `sketch`. */
  kind: string
  change: Change
}

/** Geometric characteristics. */
export type Characteristic = 'straightness' | 'flatness' | 'circularity' | 'cylindricity' | 'line_profile' | 'surface_profile' | 'angularity' | 'perpendicularity' | 'parallelism' | 'position' | 'concentricity' | 'symmetry' | 'circular_runout' | 'total_runout'

/** How a closed corner closes. */
export type ClosedCornerKind = 'butt' | 'overlap' | 'underlap'

export type CloudShape =
  | {
    type: 'rectangle'
    a: [number, number]
    b: [number, number]
  }
  | {
    type: 'ellipse'
    center: [number, number]
    rx: number
    ry: number
  }
  | {
    type: 'polygon'
    points: ([number, number])[]
  }
  | {
    type: 'freehand'
    points: ([number, number])[]
  }

export type Collision = {
  /** Check only the dragged component. */
  dragged_only?: boolean
}

export type Column =
  | {
    type: 'item'
  }
  | {
    type: 'part_number'
  }
  | {
    type: 'description'
  }
  | {
    type: 'quantity'
  }
  | {
    type: 'material'
  }
  | {
    type: 'mass'
  }
  | {
    type: 'property'
    name: string
  }

/**
 * A reference to geometry in the assembly: a component path (empty for the
 * assembly's own planes, axes and sketches) and a part reference inside it.
 */
export type CompRef = {
  /** Face, edge, vertex, plane, axis or point inside that component. */
  entity: Ref
  /**
   * Instance keys from the top: `["2"]`, `["4", "1"]` inside subassembly
   * 4, or `["2@p7.1"]` for a pattern instance. Empty means the assembly.
   */
  component?: string[]
}

/** One direction of a linear component pattern. */
export type ComponentPatternDirection = {
  /** Edge, axis or plane (normal) for the direction. */
  reference: CompRef
  spacing: number
  count: number
  reverse?: boolean
}

export type Configuration = {
  /** Existing configuration ID from `configurations.items`. */
  id: number
  name: string
  /** Parameter key to formula; null stops inheriting the base equation. */
  equations?: Record<string, string | null>
  material?: MaterialOverride
  /** Parameter key (`f2.end1.depth`) to value in core units (mm, radians). */
  parameters?: Record<string, number>
  /** Configuration-specific custom properties, overriding the part's. */
  properties?: Record<string, Property>
  /** Feature ID to suppression state in this configuration. */
  suppressed?: Record<string, boolean>
  /** Variable name to formula, overriding base variables. */
  variables?: Record<string, string>
}

/**
 * How a member ending on another member of the same feature (a T, not a
 * shared corner) is cut.
 */
export type ConnectedSegments = 'overlap' | 'simple' | 'coped'

export type Constraint3 =
  | {
    kind: 'coincident'
    id: number
    a: number
    b: number
    /**
     * A model reference, as JSON, that sets this relation's location on every
     * rebuild: a vertex or reference point for `fixed`, a plane or planar face
     * for `point_on_plane`. The sketch then follows that geometry.
     */
    external?: string | null
  }
  | {
    kind: 'fixed'
    id: number
    point: number
    at: [number, number, number]
    /**
     * A model reference, as JSON, that sets this relation's location on every
     * rebuild: a vertex or reference point for `fixed`, a plane or planar face
     * for `point_on_plane`. The sketch then follows that geometry.
     */
    external?: string | null
  }
  | {
    kind: 'distance'
    id: number
    a: number
    b: number
    value: number
    /**
     * A model reference, as JSON, that sets this relation's location on every
     * rebuild: a vertex or reference point for `fixed`, a plane or planar face
     * for `point_on_plane`. The sketch then follows that geometry.
     */
    external?: string | null
  }
  | {
    kind: 'axis'
    id: number
    line: number
    axis: Axis3
    /**
     * A model reference, as JSON, that sets this relation's location on every
     * rebuild: a vertex or reference point for `fixed`, a plane or planar face
     * for `point_on_plane`. The sketch then follows that geometry.
     */
    external?: string | null
  }
  | {
    kind: 'parallel'
    id: number
    a: number
    b: number
    /**
     * A model reference, as JSON, that sets this relation's location on every
     * rebuild: a vertex or reference point for `fixed`, a plane or planar face
     * for `point_on_plane`. The sketch then follows that geometry.
     */
    external?: string | null
  }
  | {
    kind: 'perpendicular'
    id: number
    a: number
    b: number
    /**
     * A model reference, as JSON, that sets this relation's location on every
     * rebuild: a vertex or reference point for `fixed`, a plane or planar face
     * for `point_on_plane`. The sketch then follows that geometry.
     */
    external?: string | null
  }
  | {
    kind: 'point_on_plane'
    id: number
    point: number
    origin: [number, number, number]
    normal: [number, number, number]
    /**
     * A model reference, as JSON, that sets this relation's location on every
     * rebuild: a vertex or reference point for `fixed`, a plane or planar face
     * for `point_on_plane`. The sketch then follows that geometry.
     */
    external?: string | null
  }
  | {
    kind: 'tangent'
    id: number
    a: number
    b: number
    end_a?: boolean
    end_b?: boolean
    /**
     * A model reference, as JSON, that sets this relation's location on every
     * rebuild: a vertex or reference point for `fixed`, a plane or planar face
     * for `point_on_plane`. The sketch then follows that geometry.
     */
    external?: string | null
  }
  | {
    kind: 'point_on_curve'
    id: number
    point: number
    curve: number
    /**
     * A model reference, as JSON, that sets this relation's location on every
     * rebuild: a vertex or reference point for `fixed`, a plane or planar face
     * for `point_on_plane`. The sketch then follows that geometry.
     */
    external?: string | null
  }

/**
 * Lengths are in millimetres and angles in radians. Where a dimension
 * takes a point, a circle or arc may be given and its center is used.
 */
export type ConstraintKind =
  | {
    type: 'coincident'
    a: number
    b: number
  }
  | {
    type: 'point_on_curve'
    point: number
    curve: number
  }
  | {
    type: 'midpoint'
    point: number
    line: number
  }
  | {
    type: 'horizontal'
    line: number
  }
  | {
    type: 'vertical'
    line: number
  }
  | {
    type: 'horizontal_points'
    a: number
    b: number
  }
  | {
    type: 'vertical_points'
    a: number
    b: number
  }
  | {
    type: 'parallel'
    a: number
    b: number
  }
  | {
    type: 'perpendicular'
    a: number
    b: number
  }
  | {
    type: 'collinear'
    a: number
    b: number
  }
  | {
    type: 'equal'
    a: number
    b: number
  }
  | {
    type: 'tangent'
    a: number
    b: number
  }
  | {
    type: 'concentric'
    a: number
    b: number
  }
  | {
    type: 'symmetric'
    a: number
    b: number
    about: number
  }
  | {
    type: 'fix'
    entity: number
  }
  | {
    type: 'distance'
    a: number
    b: number
    value: number
  }
  | {
    type: 'horizontal_distance'
    a: number
    b: number
    value: number
  }
  | {
    type: 'vertical_distance'
    a: number
    b: number
    value: number
  }
  | {
    type: 'length'
    line: number
    value: number
  }
  | {
    type: 'radius'
    curve: number
    value: number
  }
  | {
    type: 'diameter'
    curve: number
    value: number
  }
  | {
    type: 'angle'
    a: number
    b: number
    value: number
  }

export type Contour = 'none' | 'flat' | 'convex' | 'concave'

/** An explicit complete closed contour. The first traversed entity is its seam. */
export type ContourSelection = {
  sketch: number
  entities: number[]
  reverse?: boolean
  /**
   * Put the seam inside the start entity, this fraction along it in the
   * traversal direction (0 < seam < 1): by length for lines, arcs and
   * circles, by curve parameter for Bezier curves. The entity is split
   * there, except a circle, which just starts there. Not for splines.
   */
  seam?: OrderedFloat | null
  /** Entity at the start/seam; must be a member of the selected contour. */
  start?: number | null
}

/** Which corner of the table `at` names. */
export type Corner = 'top_left' | 'top_right' | 'bottom_left' | 'bottom_right'

/** Rounds or bevels corners of the sheet's outline. */
export type CornerBreak =
  | {
    type: 'chamfer'
    distance: number
  }
  | {
    type: 'fillet'
    radius: number
  }

/** The shape of a corner relief, in the flat. */
export type CornerReliefKind =
  | 'rectangular'
  | 'circular'
  | 'tear'
  | 'obround'
  | 'constant_width'
  | 'full_round'
  | 'suitcase'

/** How the members of a group meet at their shared corners. */
export type CornerTreatment = 'end_miter' | 'end_butt1' | 'end_butt2'

/** IDs created by the call, in the form the next call accepts. */
export type Created = {
  /** New sketch entity and relation IDs, from `edit_sketch`. */
  entities: number[]
  configuration?: number | null
  feature?: number | null
}

/** Which curvature to show. */
export type CurvatureKind = 'minimum' | 'maximum' | 'gaussian' | 'mean'

export type CurveSelection = {
  reference: Ref
  reverse?: boolean
}

/** The cut list's settings, saved with the part. */
export type CutListSettings = {
  /** Bodies left out of the cut list. */
  excluded?: string[]
  /** Bodies listed together as one item whatever their shape. */
  groups?: string[][]
  /**
   * Item names from their properties, e.g. `{DESCRIPTION} x {LENGTH}`;
   * `Item <number>` when unset.
   */
  name?: string | null
  /** Item properties set by hand, keyed by the item's first body. */
  overrides?: Record<string, Record<string, string>>
  /** List each body as its own item instead of collecting identical ones. */
  separate?: boolean
  sort?: CutListSort
  /** Folders of bodies fabricated apart, listed on their own. */
  sub_weldments?: SubWeldment[]
}

export type CutListSort = 'default' | 'profile'

/**
 * The cutting line of a section view, in the parent view's model plane:
 * points are model coordinates projected into the parent (view-plane mm,
 * relative to the model origin, unscaled). Two points make a straight cut;
 * more make an offset (jogged) or aligned cut.
 */
export type CuttingLine = {
  points: ([number, number])[]
}

export type DatumRef = {
  label: string
  modifier?: Modifier | null
}

/** What a decal shows of its image. */
export type DecalMask =
  | {
    type: 'none'
  }
  | {
    type: 'image_alpha'
  }
  | {
    type: 'color'
    color: [number, number, number]
    /** Colour distance treated as a match (0–1). */
    tolerance: number
  }

/** When decimation stops. */
export type DecimateTarget =
  | {
    type: 'fraction'
    fraction: number
  }
  | {
    type: 'tolerance'
    tolerance: number
  }

/** How Deform deforms. */
export type DeformMode =
  | {
    type: 'point'
    point: Ref
    direction: Ref
    distance: number
    radius: number
  }
  | {
    type: 'curve_to_curve'
    from: Ref[]
    to: Ref[]
    radius: number
  }
  | {
    type: 'surface_push'
    tool: string
    /** The direction the tool moves. */
    direction: Ref
    /** How far it moves, mm. */
    distance: number
  }

/** How Delete Face closes the gap the faces leave. */
export type DeleteFaceMode = 'delete' | 'patch' | 'fill' | 'fill_tangent'

export type DetailStyle = 'standard' | 'broken' | 'leader' | 'no_leader' | 'connected'

/** Line display of a view. */
export type DisplayStyle = 'hidden_removed' | 'hidden_visible' | 'wireframe' | 'shaded_edges' | 'shaded'

export type DragPhase = 'start' | 'move' | 'end'

/** DXF file version. */
export type DxfVersion = 'r12' | 'r2018'

/** How far an extrude goes in one direction. */
export type EndCondition =
  | {
    type: 'blind'
    /** mm, positive. */
    depth: number
  }
  | {
    type: 'through_all'
  }
  | {
    type: 'up_to_next'
  }
  | {
    type: 'up_to_vertex'
    target: Ref
  }
  | {
    type: 'up_to_surface'
    target: Ref
  }
  | {
    type: 'offset_from_surface'
    target: Ref
    /** mm from the target surface. */
    offset: number
    reverse_offset?: boolean
  }
  | {
    type: 'mid_plane'
    /** mm, positive. */
    depth: number
  }

export type Entity3 =
  | {
    kind: 'point'
    id: number
    at: [number, number, number]
    construction?: boolean
  }
  | {
    kind: 'line'
    id: number
    a: number
    b: number
    construction?: boolean
  }
  | {
    kind: 'bezier'
    id: number
    points: [number, number, number, number]
    construction?: boolean
  }

/** Stable error codes reported to tool clients. Messages may change; codes do not. */
export type ErrorCode =
  | 'E_INVALID_ARGS'
  | 'E_UNKNOWN_FEATURE'
  | 'E_NOT_A_SKETCH'
  | 'E_UNKNOWN_ENTITY'
  | 'E_UNKNOWN_REF'
  | 'E_UNKNOWN_PARAMETER'
  | 'E_UNKNOWN_CONFIGURATION'
  | 'E_UNKNOWN_BODY'
  | 'E_INVALID_FORMULA'
  | 'E_REBUILD_FAILED'
  | 'E_NO_EFFECT'
  | 'E_STALE_REVISION'
  | 'E_EDIT_IN_PROGRESS'
  | 'E_DRAFT_MISSING'
  | 'E_NOT_ALLOWED'
  | 'E_CANCELLED'
  | 'E_FAILED'

export type ExplodeMotion =
  | {
    type: 'translate'
    direction: [number, number, number]
    distance: number
    /** Space components evenly: each moves `distance` further than the last. */
    auto_space?: boolean
  }
  | {
    type: 'rotate'
    origin: [number, number, number]
    axis: [number, number, number]
    angle: number
  }
  | {
    type: 'radial'
    origin: [number, number, number]
    axis: [number, number, number]
    distance: number
  }

/** How far Extend Surface goes. */
export type ExtendEnd =
  | {
    type: 'distance'
    /** mm. */
    distance: number
  }
  | {
    type: 'up_to_point'
    point: Ref
  }
  | {
    type: 'up_to_surface'
    target: Ref
  }

export type FaceKind = 'face'

/** How Move Face moves its faces. */
export type FaceMotion =
  | {
    type: 'offset'
    /** mm. */
    distance: number
  }
  | {
    type: 'translate'
    /** An edge, axis, or plane whose normal is the direction. */
    direction: Ref
    /** mm; ignored with `up_to`. */
    distance?: number
    reverse?: boolean
    /** A vertex, point or flat face to move up to. */
    up_to?: Ref | null
  }
  | {
    type: 'rotate'
    /** A reference axis, straight edge or cylindrical face. */
    axis: Ref
    /** Radians. */
    angle: number
  }

/** Two faces facing each other across a wall. */
export type FacePair = {
  a: Ref
  b: Ref
}

/** A profile family. */
export type Family =
  | 'ipe'
  | 'hea'
  | 'upn'
  | 'angle'
  | 'rhs'
  | 'chs'
  | 'w'
  | 'c'
  | 'l'
  | 'hss_rect'
  | 'hss_round'
  | 'pipe'

export type Feature =
  | {
    type: 'dome'
    face: Ref
    /**
     * Height in millimetres, positive; a spherical cap's height is at most the
     * disk radius.
     */
    height: number
    /**
     * Meet the faces beside the boundary tangentially: half an ellipsoid of
     * revolution on a disk (its height may exceed the radius), or a surface
     * tangent to the side faces on a face whose boundary has no corners.
     */
    elliptical?: boolean
    /** Remove an inward cap rather than adding an outward cap. */
    inward?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'rib'
    /** Sketch feature ID with one or more open chains of lines and arcs. */
    sketch: number
    /** Web thickness, mm. */
    thickness: number
    direction?: RibDirection
    /**
     * Taper the rib's thickness faces by this angle (radians) so the web
     * thickens away from its sketch.
     */
    draft?: number | null
    /**
     * Grow away from the part instead of toward it. By default material grows
     * toward the center of the existing part.
     */
    flip?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    side?: RibSide
  }
  | {
    type: 'wrap'
    /** Sketch feature ID with closed profiles (see above for the plane). */
    sketch: number
    /** The curved face to wrap onto. */
    face: Ref
    /**
     * Depth in mm for emboss and deboss, along the face normal (away from the
     * axis for cylinders and cones); ignored for scribe.
     */
    depth?: number
    mode?: WrapMode
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'cosmetic_thread'
    /**
     * Persistent cylindrical face reference. The face must be bounded by two
     * complete coaxial circles; trimmed or interrupted cylinders are rejected.
     */
    face: Ref
    /** Cylinder diameter, mm; must match the selected cylindrical surface. */
    diameter: number
    /** Axial distance per turn, mm. */
    pitch: number
    /** Axial annotated length, mm; contained within the selected face. */
    length: number
    /** True selects an inward-facing hole wall; false selects an external boss. */
    internal?: boolean
    left_handed?: boolean
    /** Start at the opposite rim and advance toward the first rim. */
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Start phase in the cylindrical face's radial frame, radians. */
    start_angle?: number
    /** Distance from the selected end rim along the cylinder axis, mm. */
    start_offset?: number
  }
  | {
    type: 'thread'
    /** Persistent cylindrical face reference, bounded by two complete coaxial circles. */
    face: Ref
    /** Cylinder diameter, mm; must match the selected cylindrical surface. */
    diameter: number
    /** Axial distance per turn, mm. */
    pitch: number
    /** Axial threaded length, mm; contained within the selected face. */
    length: number
    /** True cuts into an inward-facing hole wall; false into an external boss. */
    internal?: boolean
    left_handed?: boolean
    /** Start at the opposite rim and advance toward the first rim. */
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Start phase in the cylindrical face's radial frame, radians. */
    start_angle?: number
    /** Distance from the selected end rim along the cylinder axis, mm. */
    start_offset?: number
  }
  | {
    type: 'sketch3d'
    /** Monotonically increasing; deleted entity IDs must never be reused. */
    next_id: number
    constraints?: Constraint3[]
    entities?: Entity3[]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'split_line'
    /**
     * A face or body; the first sketch for sketch on sketch. A split line splits
     * this face.
     */
    target: Ref
    /** Projection direction, XYZ; the pull direction for silhouettes. */
    direction: [number, number, number]
    mode?: ProjectionMode
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /**
     * A sketch or curve feature to project; the second sketch for sketch on
     * sketch; the plane, face or body that cuts the target for an intersection
     * split line. Unused for silhouettes.
     */
    source?: Ref
  }
  | {
    type: 'draft'
    /**
     * The neutral plane; with parting-line edges, only its normal (the pull
     * direction) is used.
     */
    neutral_plane: Ref
    /** Signed draft angle, radians. */
    angle: number
    direction?: Ref | null
    /** Faces to taper about the neutral plane. Leave empty for a parting-line draft. */
    faces?: Ref[]
    /** Draft the faces on the side opposite the pull direction instead. */
    other_side?: boolean
    /**
     * Parting-line edges (straight or circular). Each face next to an edge on the
     * pull side tapers about a plane through that edge.
     */
    parting_line?: Ref[]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /**
     * Step draft: each planar face tilts about a line normal to the pull
     * direction through the parting line's nearest point, and perpendicular step
     * faces join it to inclined parts of the parting line.
     */
    step?: boolean
  }
  | {
    type: 'variable_fillet'
    /** An edge of the chain to fillet; tangent-continuous neighbours join the chain. */
    edge: Ref
    /**
     * Ordered stations; include positions 0 and 1. Positions are fractions of
     * the chain's length, measured in the selected edge's direction.
     */
    stations: RadiusStation[]
    /** Measure positions from the other end of the chain. */
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Change the radius linearly between stations instead of smoothly. */
    straight?: boolean
  }
  | {
    type: 'face_fillet'
    /** Faces in one plane on the first side of the blend. */
    faces1: Ref[]
    /** Faces in one plane on the other side; not parallel to the first. */
    faces2: Ref[]
    /** Blend radius, mm. */
    radius: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'helix'
    /** Base plane; the helix axis is its normal through its origin. */
    plane: Ref
    /** mm. */
    radius: number
    /** mm per turn. */
    pitch: number
    turns: number
    /** Which two of pitch, turns and height define the helix. */
    defined_by?: HelixInput
    /** Total height, mm, for the height-based definitions. */
    height?: number
    left_handed?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Radians. */
    start_angle?: number
    /**
     * Pitch rows for a variable-pitch helix: the first at turn 0, the last at
     * the total turns. Pitch changes linearly in turn count between rows. When
     * present it replaces pitch, turns and height.
     */
    variable_pitch?: HelixPitch[]
  }
  | {
    type: 'composite_curve'
    /** Connected curves in order. */
    segments: CurveSelection[]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'projected_curve'
    /**
     * A face or body; the first sketch for sketch on sketch. A split line splits
     * this face.
     */
    target: Ref
    /** Projection direction, XYZ; the pull direction for silhouettes. */
    direction: [number, number, number]
    mode?: ProjectionMode
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /**
     * A sketch or curve feature to project; the second sketch for sketch on
     * sketch; the plane, face or body that cuts the target for an intersection
     * split line. Unused for silhouettes.
     */
    source?: Ref
  }
  | {
    type: 'sweep'
    /** One connected sketch, construction curve or edge. */
    path: Ref
    /**
     * Sweep a circle of this diameter (mm), centred on the path start and normal
     * to it, instead of a sketch profile.
     */
    circle_diameter?: number | null
    cut?: boolean
    /**
     * A curve beside the path that sets the section's rotation (follow path and
     * guide). Replaces `orientation`. It scales the section only with
     * `guide_scale`.
     */
    guide?: Ref | null
    /**
     * A second guide curve. The section turns with the first guide and
     * stretches so both guides keep their places on it. Needs `guide`.
     */
    guide2?: Ref | null
    /**
     * With `guide`: also scale the section uniformly so the point where the
     * guide crosses each plane normal to the path keeps its place on the
     * section. Needs an open, tangent-continuous path.
     */
    guide_scale?: boolean
    /** Explicit closed holes inside the selected outer contour, from the same sketch. */
    inner_profiles?: ContourSelection[]
    merge?: boolean
    orientation?: SweepOrientation
    /**
     * A whole sketch with one closed profile, or one explicitly selected closed
     * contour. Omit it to sweep a circle of `circle_diameter`.
     */
    profile?: ProfileSelection | null
    reverse_path?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /**
     * Thicken the profile sketch's single open or closed chain instead of
     * sweeping a closed region. Requires a whole-sketch profile.
     */
    thin?: Thin | null
    /**
     * Turn the section by this angle (radians) from the path start to its end,
     * spread by arc length. Replaces `orientation`.
     */
    twist?: number
  }
  | {
    type: 'loft'
    /** Ordered closed sections; legacy sketch IDs or explicit contour/seam selections. */
    profiles: ProfileSelection[]
    /**
     * A curve crossing every section's plane in order; the sections blend
     * along it. Not combined with guides, end conditions or `closed`.
     */
    centerline?: Ref | null
    /**
     * Join the last section back to the first, making a ring without end caps.
     * Needs at least three sections and no guides.
     */
    closed?: boolean
    cut?: boolean
    /** How the loft arrives at the last section. */
    end?: LoftEnd
    /**
     * Guide curves crossing every section in order; the loft surface passes
     * through each guide. Use two or more; `ruled` does not apply with guides.
     */
    guides?: Ref[]
    merge?: boolean
    /** Profiles whose direction is reversed. */
    reversed?: number[]
    ruled?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** How the loft leaves the first section. */
    start?: LoftEnd
  }
  | {
    type: 'boundary'
    /** Ordered closed sections. The first and last must be planar; they cap the solid. */
    sections: ProfileSelection[]
    /** Curves that cross every section in order (sketch, 3D sketch, edge or curve paths). */
    curves: Ref[]
    cut?: boolean
    merge?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'combine'
    /** The first selected body is the target for subtraction. */
    bodies: string[]
    operation: BoolOp
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'move_body'
    bodies: string[]
    /** Rotate about an edge or axis instead of `rotation`. */
    about?: About | null
    /** Move along an edge, axis or plane normal instead of `translation`. */
    along?: Along | null
    /** With `copy`: how many copies, each moved again from the one before. */
    copies?: number
    copy?: boolean
    /**
     * Then place the bodies by mates between their geometry and other
     * geometry, as in an assembly.
     */
    mates?: BodyMate[]
    /** XYZ, mm. */
    origin?: [number, number, number]
    /** Euler XYZ angles in radians, applied X then Y then Z about `origin`. */
    rotation?: [number, number, number]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /**
     * Move so the first point or vertex lands on the second, instead of
     * `translation`.
     */
    to_point?: [Ref, Ref] | null
    /** XYZ, mm. */
    translation?: [number, number, number]
  }
  | {
    type: 'split_body'
    bodies: string[]
    keep?: KeepSide
    /** A plane or planar face. */
    plane?: Ref
    /**
     * Stable piece IDs from an all-pieces preview. None keeps every piece.
     * Missing or ambiguous IDs fail instead of selecting another piece.
     */
    retained_pieces?: string[] | null
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /**
     * General split mode: planes, bounded faces or whole tool bodies. Empty
     * preserves the legacy one-piece-per-plane-side behavior above.
     */
    tools?: Ref[]
  }
  | {
    type: 'plane'
    mode: 'offset'
    reference: Ref
    /** mm along the reference normal. */
    distance: number
    flip?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'plane'
    mode: 'angle'
    reference: Ref
    axis: Ref
    /** Radians. */
    angle: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'plane'
    mode: 'three_points'
    points: [Ref, Ref, Ref]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'plane'
    mode: 'mid_plane'
    a: Ref
    b: Ref
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'plane'
    mode: 'parallel_at_point'
    reference: Ref
    point: Ref
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'plane'
    mode: 'normal_to_curve'
    edge: Ref
    at_end?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'plane'
    mode: 'facets'
    body: string
    facets: number[]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'axis'
    mode: 'two_points'
    a: Ref
    b: Ref
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'axis'
    mode: 'two_planes'
    a: Ref
    b: Ref
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'axis'
    mode: 'cylinder'
    face: Ref
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'axis'
    mode: 'edge'
    edge: Ref
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'axis'
    mode: 'point_and_face'
    point: Ref
    face: Ref
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'axis'
    mode: 'facets'
    body: string
    facets: number[]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'point'
    mode: 'coordinates'
    x: number
    y: number
    z: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'point'
    mode: 'at'
    target: Ref
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'coord_sys'
    origin: Ref
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    x_axis?: Ref | null
    z_axis?: Ref | null
  }
  | {
    type: 'extrude'
    /** Sketch feature ID with closed profiles. */
    sketch: number
    end1: EndCondition
    /** Remove material instead of adding it. */
    cut?: boolean
    /** Also extrude the other way. */
    end2?: EndCondition | null
    /** Cut away everything outside the profile instead. */
    flip_side_to_cut?: boolean
    /** Merge with existing bodies (bosses only). */
    merge?: boolean
    /**
     * Extrude against the sketch normal. A cut on a face sketch needs
     * `true` to go into the material.
     */
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Start this far from the sketch plane, mm. */
    start_offset?: number
    thin?: Thin | null
  }
  | {
    type: 'revolve'
    sketch: number
    /** A sketch line, reference axis or straight edge. */
    axis: Ref
    angle: RevolveAngle
    cut?: boolean
    /** Optional independent end condition in the opposite direction. */
    end2?: RevolveAngle | null
    merge?: boolean
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    thin?: Thin | null
  }
  | {
    type: 'fillet'
    /** mm. */
    radius: number
    edges?: Ref[]
    /** All edges of these faces are filleted. */
    faces?: Ref[]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'chamfer'
    mode: ChamferMode
    edges?: Ref[]
    faces?: Ref[]
    /** Swap which face each distance is measured on. */
    flip?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'shell'
    /** Wall thickness, mm. */
    thickness: number
    /** Faces to remove. None hollows the part completely. */
    faces?: Ref[]
    outward?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'hole'
    /** Sketch whose standalone points locate the holes. */
    sketch: number
    kind: HoleKind
    standard: HoleStandard
    /** Fastener size, like "M6" or "1/4-20". */
    size: string
    end: HoleEnd
    /** mm. */
    cbore_depth_override?: number | null
    /** mm. */
    cbore_diameter_override?: number | null
    /**
     * Show a cosmetic thread in each tapped hole: nominal diameter and coarse
     * pitch from the size table, through the material the hole drills.
     */
    cosmetic_thread?: boolean
    /** Included angle, radians. */
    csink_angle_override?: number | null
    /** mm. */
    csink_diameter_override?: number | null
    /** mm. */
    diameter_override?: number | null
    fit?: HoleFit
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'linear_pattern'
    features: number[]
    direction1: PatternDirection
    direction2?: PatternDirection | null
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'circular_pattern'
    features: number[]
    /** An axis, cylindrical face, circular edge or straight edge. */
    axis: Ref
    /** Total instances including the original. */
    count: number
    /** Total angle with equal spacing, or the angle between instances; radians. */
    angle: number
    equal_spacing?: boolean
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'mirror'
    /** A plane or planar face. */
    plane: Ref
    /** Features to mirror. Empty mirrors the whole body. */
    features?: number[]
    /**
     * Whole-body mirrors only: false replaces the body with its mirror
     * image (opposite-hand parts) instead of adding it.
     */
    keep_original?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'base_flange'
    sketch: number
    /** The new body's sheet metal defaults. */
    sheet: SheetMetalParams
    /** For an open profile: how far it is extruded. */
    end1?: EndCondition | null
    /** For an open profile: a second direction. */
    end2?: EndCondition | null
    /** Extrude an open profile the other way. */
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    side?: ThicknessSide
  }
  | {
    type: 'edge_flange'
    /**
     * Edges between a face of the sheet and its thickness. Each flange rises
     * from the face its edge lies on, unless `reverse`.
     */
    edges: Ref[]
    length: FlangeLength
    /** Bend angle in radians, between 0 and π (default 90°). */
    angle?: number
    /**
     * Set the angle from a face instead: the flanges run parallel or square
     * to it.
     */
    angle_from?: AngleFrom | null
    bend?: BendOverride
    end_offset?: number
    /** Gap between flanges that meet at a corner, mm. */
    gap?: number
    measure?: LengthMeasure
    position?: FlangePosition
    /** Move the flange away from the edge into the face, mm. */
    position_offset?: number
    /** Outlines replacing the rectangular wall of some flanges. */
    profiles?: FlangeProfile[]
    /** Rise from the other face of the sheet. */
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Shorten each flange at the start and end of its edge, mm. */
    start_offset?: number
  }
  | {
    type: 'flat_pattern'
    /** Round or bevel the flat's outside corners. */
    break_corners?: CornerBreak | null
    /**
     * Round the inside corners of the flat's outline (relief corners) by
     * half the thickness.
     */
    corner_treatment?: boolean
    /** Faces whose regions are left out of the flat. */
    exclude?: Ref[]
    /** The face that stays in place; each body's default otherwise. */
    fixed_face?: Ref | null
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Straighten curved edges in bend regions (cuts across bends). */
    simplify_bends?: boolean
    /**
     * Keep the bend regions as faces of their own, split from the walls
     * along their boundaries, instead of one merged face per side.
     */
    split_bend_regions?: boolean
  }
  | {
    type: 'hem'
    edges: Ref[]
    kind: HemKind
    allowance?: Allowance | null
    /** Gap where hems on adjacent edges meet, mm. */
    gap?: number
    /** Length of the folded-back part for closed, open and double hems, mm. */
    length?: number
    position?: HemPosition
    /** Fold toward the other face of the sheet. */
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'miter_flange'
    sketch: number
    /** Edges of one face of the sheet, the first one under the profile. */
    edges: Ref[]
    bend?: BendOverride
    end_offset?: number
    gap?: number
    position?: FlangePosition
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Shorten the chain at its start and end, mm. */
    start_offset?: number
  }
  | {
    type: 'sketched_bend'
    /** A sketch on a flat face of the sheet holding one line across it. */
    sketch: number
    /** Radians, between 0 and 180°. */
    angle?: number
    bend?: BendOverride
    /** A face on the side that stays put; the body's fixed face otherwise. */
    fixed?: Ref | null
    position?: BendPosition
    /** Bend toward the other face of the sheet. */
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'jog'
    sketch: number
    /** mm. */
    offset: number
    /** Radians, between 0 and 180° (default 90°). */
    angle?: number
    bend?: BendOverride
    dimension?: JogDimension
    /**
     * Keep the moved side where it was in plan, shortening the flat; when
     * off, the flat keeps its length and the moved side shifts back.
     */
    fix_projected_length?: boolean
    fixed?: Ref | null
    position?: BendPosition
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'cross_break'
    face: Ref
    /** Radians (default 3°). */
    angle?: number
    /** mm. */
    radius?: number
    /** Break toward the other side. */
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'swept_flange'
    /**
     * A sketch with one open chain of lines and arcs, square to the path at
     * its start.
     */
    profile: number
    path: Ref
    bend?: BendOverride
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** The new body's defaults when it does not join a sheet metal body. */
    sheet?: SheetMetalParams | null
    side?: ThicknessSide
  }
  | {
    type: 'lofted_bend'
    profile1: number
    profile2: number
    sheet: SheetMetalParams
    /** Formed: the most the facets may stray from the smooth surface, mm. */
    deviation?: number
    /** Bent: facets per profile segment. */
    facets?: number
    method?: LoftMethod
    /** Thickness toward the other side of the profiles. */
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'rip'
    edges: RipEdge[]
    /** mm. */
    gap?: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'insert_bends'
    /**
     * A flat face of the wall that stays put; its opposite face sets the
     * thickness.
     */
    fixed_face: Ref
    /** Bend radius, allowance and relief; the thickness is measured. */
    sheet: SheetMetalParams
    rip_gap?: number
    rips?: RipEdge[]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'convert_to_sheet_metal'
    fixed_face: Ref
    sheet: SheetMetalParams
    bend_edges: Ref[]
    /** Keep the original solid as a separate body. */
    keep_body?: boolean
    rip_gap?: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'unfold'
    /** The face that stays put; it also chooses the body. */
    fixed_face?: Ref | null
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'fold'
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'normal_cut'
    sketch: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'corner_relief'
    /** Bend faces of the corners to relieve; every corner when empty. */
    bends?: Ref[]
    /**
     * Center the relief on the bend lines rather than on the inside tangent
     * lines.
     */
    centered?: boolean
    kind?: CornerReliefKind
    /**
     * How far the relief reaches past the bend regions, as a multiple of
     * thickness.
     */
    ratio?: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /**
     * Add a narrow slit from each corner outward, so the bends close up
     * without tearing.
     */
    slit?: boolean
  }
  | {
    type: 'closed_corner'
    /** End faces of flanges to extend toward the flange beside them. */
    faces: Ref[]
    /** Also close the corners of end faces coplanar with the selected ones. */
    coplanar?: boolean
    /** mm. */
    gap?: number
    kind?: ClosedCornerKind
    /**
     * For overlap and underlap: how much of the covered flange's thickness
     * the covering one spans, 0 to 1.
     */
    overlap_ratio?: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'welded_corner'
    /** An edge of the seam. */
    edge: Ref
    /**
     * Fillet radius of the bead's outside, mm (shown with the bead; the
     * solid is not changed).
     */
    fillet?: number | null
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Bead leg size, mm. */
    size?: number
    /** A point where the bead stops along the seam; the whole seam otherwise. */
    stop?: Ref | null
    /** Weld symbol text shown with the bead. */
    symbol?: string | null
  }
  | {
    type: 'break_corner'
    corner: CornerBreak
    /**
     * Edges through the thickness; every outside corner of the body when
     * empty.
     */
    edges?: Ref[]
    /** Only inside (concave) corners. */
    internal_only?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'bend_notch'
    /** Bend faces; every bend when empty. */
    bends?: Ref[]
    /** Notch both ends of each bend line, not just the start. */
    both_ends?: boolean
    /** mm. */
    depth?: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    shape?: NotchShape
    /** mm. */
    width?: number
  }
  | {
    type: 'tab_and_slot'
    /** An edge of the tab body that rests on the slot body's face. */
    edge: Ref
    /** The face of the slot body the tabs go through. */
    face: Ref
    /** Tab length along the edge, mm. */
    length: number
    /** Extra slot length and width, mm. */
    clearance?: number
    /** Corners of the tabs' ends and of the slots. */
    corners?: TabCorner
    /** Number of tabs, spread evenly along the edge. */
    count?: number
    end?: Ref | null
    /** How far tabs stick out past the slot body; through it when omitted. */
    height?: number | null
    /** Extra slot length only, in place of `clearance`, mm. */
    length_clearance?: number | null
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Spacing between tab centers instead of `count`, mm. */
    spacing?: number | null
    /**
     * Points along the edge where the tabs start and end; the whole edge
     * otherwise. With only one, the tabs run to the edge's farther end.
     */
    start?: Ref | null
    /** Cut the slots through the whole slot body, not just its sheet. */
    through_all?: boolean
    /** Extra slot width only, in place of `clearance`, mm. */
    width_clearance?: number | null
  }
  | {
    type: 'sheet_metal_gusset'
    /** A face of the bend to stiffen. */
    bend: Ref
    /** Leg along each side from the inside of the bend, mm. */
    depth: number
    /** Width of the rib across the bend, mm. */
    width: number
    /**
     * Instead of `depth2`: the rib's back leaves the first wall at this
     * angle, radians.
     */
    angle?: number | null
    /** Leg along the second wall, mm; `depth` on both when omitted. */
    depth2?: number | null
    /** Where along the bend, as a fraction of its length. */
    position?: number
    punch_id?: string | null
    /** Round the rib's back across its width instead of leaving it flat. */
    rounded_back?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'form_tool'
    shape: FormShape
    /** The flat face of the sheet the tools press into. */
    face: Ref
    /** Press from the other side. */
    flip?: boolean
    /** Shown in punch tables. */
    punch_id?: string | null
    /** Turn about the face normal, radians. */
    rotation?: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /**
     * A sketch on that face whose points place one tool each; the face's
     * center when omitted.
     */
    sketch?: number | null
  }
  | {
    type: 'forming_tool'
    stopping_face: Ref
    /** The point placed on the sheet; the stopping face's centroid otherwise. */
    insertion_point?: Ref | null
    remove_faces?: Ref[]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'weldment'
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'structural_member'
    profile: ProfileSource
    groups: MemberGroup[]
    /**
     * Turn the profile so its x axis follows this edge, axis or line (as
     * seen along each member); `rotation` then turns it further.
     */
    align?: Ref | null
    /**
     * Butted members run past the corner to cover the other member; off,
     * they stop at the sketch's corner point.
     */
    allow_protrusion?: boolean
    /** Members ending part way along another member of this feature. */
    connected?: ConnectedSegments
    /** Join each mitered group's members into one body. */
    merge_miter_trimmed?: boolean
    mirror?: ProfileMirror
    /** Move the profile in its own plane (x across, y up), mm. */
    offset?: [number, number]
    pierce?: PiercePoint
    /** Turn the profile about its pierce point, radians. */
    rotation?: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'trim_extend'
    /** Member bodies to trim or extend. */
    bodies: string[]
    boundary: TrimBoundary
    /** Lengthen members that stop short of the boundary. */
    allow_extension?: boolean
    /** Weld gap left at the boundary, mm. */
    gap?: number
    kind?: TrimKind
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'end_cap'
    /** Square end faces of structural members. */
    faces: Ref[]
    /** mm. */
    thickness: number
    /** Chamfer or round the cap's corners. */
    corners?: CornerBreak | null
    direction?: CapDirection
    offset?: CapOffset
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'weld_gusset'
    /** Two planar faces meeting at an inside corner. */
    faces: [Ref, Ref]
    shape: GussetShape
    /** mm. */
    thickness: number
    /** Corner cut off where the faces meet, for the weld, mm. */
    chamfer?: number
    location?: GussetLocation
    /** Along the shared edge from the location, mm. */
    offset?: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    side?: GussetSide
  }
  | {
    type: 'weld_bead'
    path: BeadPath
    /** Leg size, mm. */
    size: number
    /** Weld only from `start` to `end` along each seam, mm from its start. */
    from_to?: [number, number] | null
    intermittent?: Intermittent | null
    kind?: BeadKind
    /** For cosmetic beads, kg per metre of bead. */
    mass_per_length?: number | null
    /** Weld folder properties. */
    material?: string | null
    process?: string | null
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    sides?: BeadSides
    /** Weld symbol text. */
    symbol?: string | null
    /** Carry on along edges tangent to the selected ones. */
    tangent?: boolean
  }
  | {
    type: 'extruded_surface'
    sketch: number
    /** Blind, mid plane, up to vertex, up to surface or offset from surface. */
    end1: EndCondition
    /** Close both ends of closed contours, making a closed surface body. */
    cap_ends?: boolean
    /** Optional second direction. */
    end2?: EndCondition | null
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'revolved_surface'
    sketch: number
    /** A sketch line, reference axis or straight edge. */
    axis: Ref
    /** Blind, mid plane or two direction. */
    angle: RevolveAngle
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'swept_surface'
    /** A sketch contour or curve: open or closed. */
    profile: Ref
    /** A sketch contour, curve or edge chain. */
    path: Ref
    orientation?: SweepOrientation
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'lofted_surface'
    /** Sketch contours or curves, in order. */
    profiles: Ref[]
    /** Straight lines between the profiles. */
    ruled?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'boundary_surface'
    /** Ordered curves in direction 1 (sketch contours, curves or edges). */
    curves1: Ref[]
    /**
     * Ordered curves in direction 2 crossing every curve in direction 1;
     * leave empty to skin through direction 1 only.
     */
    curves2?: Ref[]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'planar_surface'
    /** Or coplanar model edges forming a closed loop. */
    edges?: Ref[]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** A sketch whose closed regions become faces. */
    sketch?: number | null
  }
  | {
    type: 'offset_surface'
    faces: Ref[]
    /** mm; 0 makes an exact copy. */
    distance: number
    /** Offset against the faces' normals instead. */
    flip?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'knit'
    /** Surface bodies to join. */
    bodies: string[]
    /** Make a solid when the result encloses a volume, and fail when it doesn't. */
    create_solid?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Edges closer than this are joined, mm. */
    tolerance?: number
  }
  | {
    type: 'thicken'
    body: string
    /** mm. */
    thickness: number
    /** Remove the thickened material from the solids instead of adding it. */
    cut?: boolean
    /** Fill the volume a closed surface body encloses; `thickness` is unused. */
    fill_volume?: boolean
    /** Join the new solid with the solids it touches. */
    merge?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    side?: ThickenSide
  }
  | {
    type: 'cut_with_surface'
    /** A surface body, a face, or a plane. It must reach across the solids. */
    surface: Ref
    /**
     * By default the material on the side the surface's normal points to is
     * removed; flip removes the other side.
     */
    flip?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'delete_face'
    /** Faces of one body. */
    faces: Ref[]
    mode?: DeleteFaceMode
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'move_face'
    faces: Ref[]
    motion: FaceMotion
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'replace_face'
    faces: Ref[]
    /** A surface body, or a face of one. */
    replacement: Ref
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'delete_hole'
    faces: Ref[]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'filled_surface'
    /** Edges and curves around the patch; they must form a closed loop. */
    boundary: FillBoundary[]
    /** Curves the patch must pass through. */
    constraints?: Ref[]
    /** When merged and closed, make the result a solid. */
    create_solid?: boolean
    /** Join the patch to the surface body its edges belong to. */
    merge?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'ruled_surface'
    edges: Ref[]
    direction: RuledDirection
    /** mm. */
    distance: number
    /** Go to the other side. */
    alternate_side?: boolean
    /** Join the strips to each other where they meet. */
    knit?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'radiate_surface'
    edges: Ref[]
    /** The strips lie parallel to this plane. */
    plane: Ref
    /** mm. */
    distance: number
    flip?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'trim_surface'
    /** The surface bodies to trim. */
    bodies: string[]
    /** Points on the pieces to keep (or to remove, with `remove`), mm. */
    pieces?: ([number, number, number])[]
    /** The pieces listed are removed instead of kept. */
    remove?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Keep every piece, split apart. */
    split_all?: boolean
    /**
     * A plane, surface body or face that cuts the bodies. Omit it for a
     * mutual trim, where the bodies cut each other.
     */
    tool?: Ref | null
  }
  | {
    type: 'untrim_surface'
    faces: Ref[]
    mode?: UntrimMode
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'extend_surface'
    /** Open edges of surface bodies. */
    edges: Ref[]
    end: ExtendEnd
    /** Continue tangent in straight lines instead of along the same surface. */
    linear?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'mid_surface'
    /** The solid to find face pairs in. */
    body?: string | null
    /** Knit the mid faces together. */
    knit?: boolean
    /** Face pairs; leave empty to find them in `body`. */
    pairs?: FacePair[]
    /** Where the surface sits from face `a` (0) to face `b` (1). */
    position?: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Faces further apart than this are not paired, mm. */
    threshold?: number
  }
  | {
    type: 'freeform'
    face: Ref
    moves: FreeformMove[]
    /** How the reshaped face meets its neighbours. */
    continuity?: PatchContinuity
    /** Control points across the face in each direction. */
    grid?: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'surface_flatten'
    /** Connected faces to flatten. */
    faces: Ref[]
    /** From 0 (fast, coarse) to 1 (fine, slow). */
    accuracy?: number
    /**
     * A vertex or point that stays put; the flat lies in the plane
     * tangent to the faces there. Defaults to the point nearest the faces'
     * middle.
     */
    fixed?: Ref | null
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Edges between the faces to cut open so they can lie flat. */
    tears?: Ref[]
  }
  | {
    type: 'delete_body'
    /** Solid, surface or mesh bodies. */
    bodies: string[]
    /** Keep these bodies and delete every other one. */
    keep?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'intersect'
    /** Bodies (solid or surface), faces or planes. */
    tools: Ref[]
    /** Close flat openings in the surfaces first. */
    cap_planar?: boolean
    /** Remove the surface bodies used as tools. */
    consume_surfaces?: boolean
    /** Points inside regions to leave out, mm. */
    exclude?: ([number, number, number])[]
    /** Join the regions into one body. */
    merge?: boolean
    mode?: IntersectMode
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'scale'
    about?: ScaleAbout
    /** The bodies to scale; empty scales every body. */
    bodies?: string[]
    /** A uniform factor. */
    factor?: number
    /** Factors along x, y and z instead of `factor`. */
    factors?: [number, number, number] | null
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /**
     * Scale by 1 + the part material's mould shrinkage instead, for a
     * mould cavity.
     */
    shrinkage?: boolean
  }
  | {
    type: 'heal'
    /** Bodies to repair; every solid and surface when empty. */
    bodies?: string[]
    /** Rebuild faulty faces, wires and edges. */
    faces?: boolean
    /** Sew faces whose edges are within `tolerance` of each other. */
    gaps?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** mm. */
    tolerance?: number
  }
  | {
    type: 'flex'
    mode: FlexMode
    /** A point on the axis. */
    origin: Ref
    /** The flex axis direction. */
    axis: Ref
    /** How finely the shape follows the deformation, 1 to 16. */
    accuracy?: number
    /** The bodies to flex; empty flexes every solid. */
    bodies?: string[]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** For a bend, the direction the bodies bend toward, across the axis. */
    toward?: Ref | null
    /**
     * The trim planes' distances from the origin along the axis, mm. The
     * region between them flexes; beyond the second it follows rigidly.
     * Leave empty for the bodies' whole length.
     */
    trim?: [number, number] | null
  }
  | {
    type: 'deform'
    mode: DeformMode
    /** How finely the shape follows the deformation, 1 to 16. */
    accuracy?: number
    /** The bodies to deform; empty deforms every solid. */
    bodies?: string[]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'indent'
    target: string
    tool: string
    /** Wall thickness around the tool, mm. */
    thickness: number
    /** Gap between the tool and the target, mm. */
    clearance?: number
    /** Only cut the tool's shape out of the target. */
    cut?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'insert_part'
    /** The `.ofp` file. */
    path: string
    /**
     * Only these of the part's bodies (by their IDs there); empty brings
     * every body.
     */
    bodies?: string[]
    configuration?: number | null
    /** Mirror the part in this plane first, making the opposite hand. */
    mirror?: Ref | null
    /** Euler XYZ angles in radians about the origin. */
    rotation?: [number, number, number]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    transfer?: InsertTransfer
    /** XYZ move after mirroring, mm. */
    translation?: [number, number, number]
  }
  | {
    type: 'defeature'
    /** The solids to simplify; empty simplifies every solid. */
    bodies?: string[]
    /** Faces to remove. */
    faces?: Ref[]
    /** Remove fillets smaller than this radius, mm. */
    fillets_below?: number | null
    /** Remove holes narrower than this diameter, mm. */
    holes_below?: number | null
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'slicing'
    /** The first slice's plane. */
    plane: Ref
    count: number
    /** mm between slices. */
    spacing: number
    /** The bodies to slice; empty slices every body. */
    bodies?: string[]
    /** mm from the plane to the first slice. */
    offset?: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'parting_line'
    /** The direction the cavity pulls away: a plane, face or edge. */
    pull: Ref
    /** The solid to mould; defaults to the only solid. */
    body?: string | null
    /** Draft the faces need, radians. */
    draft_angle?: number
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Split faces that face both ways at their silhouette. */
    split_faces?: boolean
  }
  | {
    type: 'shut_off_surfaces'
    /** The Parting Line feature whose openings to close. */
    parting_line: number
    patch?: ShutOffPatch
    /** Patch types for particular openings, by their order from largest. */
    patches?: ShutOffPatch[]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'parting_surface'
    parting_line: number
    /** mm. */
    distance: number
    mode?: PartingSurfaceMode
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'tooling_split'
    /** The Parting Line feature to split along. */
    parting_line: number
    /** A sketch of the block outline, on a plane square to the pull. */
    sketch: number
    /** Block depth along the pull (cavity side) and against it (core side), mm. */
    depth1: number
    depth2: number
    interlock?: Interlock | null
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'mold_core'
    /** The block to take it from. */
    body: string
    /** A sketch of its outline; it extends along the sketch's normal. */
    sketch: number
    /** mm along the direction. */
    depth1: number
    /** mm the other way. */
    depth2?: number
    /** Taper, radians. */
    draft?: number
    reverse?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'convert_to_mesh'
    body: string
    /** The most neighbouring triangles may turn, radians. */
    angle?: number
    /** The most the triangles may stray from the surface, mm. */
    chord?: number
    /** Keep the original body too. */
    keep?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'decimate_mesh'
    body: string
    target: DecimateTarget
    /** Only these triangles (a painted region); empty for all. */
    facets?: number[]
    preserve_boundary?: boolean
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'segment_mesh'
    body: string
    /** Triangles meeting at a gentler fold than this join, radians. */
    angle?: number
    /** Regions smaller than this join a neighbour, mm². */
    min_area?: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'mesh_prep'
    body: string
    steps: PrepStep[]
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'mesh_to_brep'
    body: string
    group_facets?: boolean
    max_facets?: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
    /** Make a solid; the mesh must be closed. */
    solid?: boolean
  }
  | {
    type: 'surface_from_mesh'
    body: string
    /** How far the surface reaches past the triangles, mm. */
    extend?: number
    /** The triangles to fit; empty uses `group`, or the whole mesh. */
    facets?: number[]
    fit?: FitKind
    /** A region from Segment Mesh. */
    group?: number | null
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'mesh_to_solid'
    body: string
    /** Segmentation fold angle, radians. */
    angle?: number
    /** Regions smaller than this join a neighbour, mm². */
    min_area?: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }
  | {
    type: 'mesh_sections'
    body: string
    plane: Ref
    count: number
    spacing: number
    offset?: number
    /** Body IDs this feature acts on; omitted acts on the whole part. */
    scope?: string[] | null
  }

/** One edge around a filled surface. */
export type FillBoundary = {
  /** A model edge, or a sketch contour or curve. */
  edge: Ref
  /** Use the face on the other side of the edge for tangent or curvature. */
  alternate_face?: boolean
  continuity?: PatchContinuity
}

export type FinishProcess = 'any' | 'removal' | 'no_removal'

export type FitDisplay = 'classes' | 'classes_with_tolerance' | 'tolerance_only'

/** The kind of surface to fit to mesh triangles. */
export type FitKind = 'plane' | 'cylinder' | 'cone' | 'sphere' | 'torus' | 'auto' | 'freeform'

/** How long a flange is. */
export type FlangeLength =
  | {
    type: 'blind'
    length: number
  }
  | {
    type: 'up_to_vertex'
    target: Ref
  }
  | {
    type: 'up_to_surface'
    target: Ref
  }
  | {
    type: 'offset_from_surface'
    target: Ref
    offset: number
  }
  | {
    type: 'up_to_edge_and_merge'
    target: Ref
  }

/** Where a flange's bend sits relative to the selected edge. */
export type FlangePosition =
  | 'material_inside'
  | 'material_outside'
  | 'bend_outside'
  | 'bend_from_virtual_sharp'
  | 'tangent_to_bend'

/**
 * The wall outline of one flange of an edge flange, in the flange's plane:
 * `u` runs along the edge from its start and `v` up the wall from the end of
 * the bend, mm. The outline must rest on `v = 0`, which sets the bend's
 * extent; its highest point sets the flange length.
 */
export type FlangeProfile = {
  /** Index into `edges`. */
  edge: number
  points: ([number, number])[]
}

/** What a flat pattern view draws beside the outline. */
export type FlatView = {
  /** Bend lines, up and down on their own layers. */
  bend_lines?: boolean
  /** Bend notes (`UP 90° R1`) beside the bend lines. */
  bend_notes?: boolean
}

/** How Flex deforms. */
export type FlexMode =
  | {
    type: 'bend'
    angle: number
  }
  | {
    type: 'twist'
    angle: number
  }
  | {
    type: 'taper'
    factor: number
  }
  | {
    type: 'stretch'
    distance: number
  }

/** A built-in forming tool shape. Sizes in mm. */
export type FormShape =
  | {
    type: 'louver'
    length: number
    width: number
    height: number
  }
  | {
    type: 'lance'
    length: number
    width: number
    height: number
  }
  | {
    type: 'emboss'
    diameter: number
    height: number
  }
  | {
    type: 'dimple'
    diameter: number
    height: number
  }
  | {
    type: 'rib'
    length: number
    width: number
    height: number
  }
  | {
    type: 'file'
    path: string
    configuration?: number | null
  }

/** One control point move of a freeform edit. */
export type FreeformMove = {
  /** Where on the face, from 0 to 1 across its parameter range. */
  u: number
  v: number
  /** How far the point moves, mm. */
  offset: [number, number, number]
}

/** A gauge chosen from a gauge table. */
export type GaugeChoice = {
  /** A built-in table name (`steel`, `stainless`, `aluminum`) or a CSV path. */
  table: string
  /** Gauge name from the table, such as `16`. */
  gauge: string
  /** Inside radius from the table's allowed radii; the smallest when omitted. */
  radius?: number | null
}

/** Tolerance that applies where an annotation gives none. */
export type GeneralTolerance =
  | {
    type: 'block'
    linear: ([unknown, unknown])[]
    /** ± degrees for angles. */
    angular: number
  }
  | {
    type: 'iso2768'
    class: Iso2768Class
  }

/** One row of a feature control frame. */
export type GtolRow = {
  characteristic: Characteristic
  /** Tolerance value text, e.g. `0.05`. */
  tolerance: string
  datums?: DatumRef[]
  /** Cylindrical zone: `⌀` before the value. */
  diameter?: boolean
  modifiers?: Modifier[]
}

/** Where along the faces' shared edge a gusset goes. */
export type GussetLocation = 'start' | 'middle' | 'end'

/** A gusset's outline in its plane. */
export type GussetShape =
  | {
    type: 'triangle'
    d1: number
    d2: number
  }
  | {
    type: 'polygon'
    d1: number
    d2: number
    d3: number
    d4: number
  }
  | {
    type: 'leg_angle'
    d1: number
    angle: number
  }

/** Where a gusset's thickness lies from its location. */
export type GussetSide = 'both' | 'inner' | 'outer'

/** Horizontal text alignment relative to the anchor point. */
export type HAlign = 'left' | 'center' | 'right'

/** Kinds of standard hardware. */
export type HardwareKind =
  | 'socket_head_cap_screw'
  | 'socket_head_cap_screw_inch'
  | 'hex_bolt'
  | 'hex_screw'
  | 'hex_nut'
  | 'washer'
  | 'dowel_pin'

/**
 * What to generate: a kind, a size from its table and, for screws and
 * pins, a length in mm.
 */
export type HardwareSpec = {
  kind: HardwareKind
  /** Size designation from the catalog, such as `M6` or `1/4-20`. */
  size: string
  /** Length under the head (screws) or overall (pins), mm. */
  length?: number | null
}

export type HatchOptions = {
  /** Radians added to the pattern's own angle. */
  angle?: number
  /** `None` picks a pattern from each body's material. */
  pattern?: Pattern | null
  scale?: number
}

export type HelixInput = 'pitch_and_turns' | 'height_and_turns' | 'height_and_pitch'

export type HelixPitch = {
  /** Turn count at which this pitch applies. */
  turn: number
  /** mm per turn. */
  pitch: number
}

/** The shape of a hem. */
export type HemKind =
  | {
    type: 'closed'
  }
  | {
    type: 'open'
    gap: number
  }
  | {
    type: 'tear_drop'
    /** Radians, between 180° and 270°. */
    angle: number
    /** Inside radius, mm. */
    radius: number
  }
  | {
    type: 'rolled'
    /** Radians, less than 360°. */
    angle: number
    radius: number
  }
  | {
    type: 'double'
    gap: number
  }

/** Where a hem sits relative to its edge. */
export type HemPosition = 'material_inside' | 'bend_outside'

/** Types to hide (true) or show (false); omitted ones stay. */
export type HiddenTypesPatch = {
  /** Hide every type at once, keeping the other choices. */
  all?: boolean | null
  annotations?: boolean | null
  axes?: boolean | null
  cameras?: boolean | null
  coordinate_systems?: boolean | null
  curves?: boolean | null
  decals?: boolean | null
  dimension_names?: boolean | null
  lights?: boolean | null
  origins?: boolean | null
  planes?: boolean | null
  points?: boolean | null
  sketch_relations?: boolean | null
  sketches?: boolean | null
  temporary_axes?: boolean | null
}

export type HingeLimit = {
  faces: [CompRef, CompRef]
  min: number
  max: number
}

export type HoleEnd =
  | {
    type: 'blind'
    /** mm. */
    depth: number
  }
  | {
    type: 'through_all'
  }

export type HoleFit = 'close' | 'normal' | 'loose'

/** How a hole ends. */
export type HoleForm = 'simple' | 'counterbore' | 'countersink' | 'counterdrill'

export type HoleKind = 'simple' | 'counterbore' | 'countersink' | 'tapped'

export type HoleStandard = 'iso' | 'ansi'

/** What an inserted part brings in. */
export type InsertTransfer = {
  material?: boolean
  /** Custom properties (the part's own win where both define one). */
  properties?: boolean
  /** Reference planes, axes, points and coordinate systems. */
  reference_geometry?: boolean
  solids?: boolean
  surfaces?: boolean
}

/**
 * A tapered lip around the parting surface, so the mould halves locate on
 * each other.
 */
export type Interlock = {
  /** Taper, radians. */
  angle: number
  /** Height of the lip above the parting surface, mm. */
  height: number
  /** Width of the lip from the block's edge, mm. */
  width: number
}

/** Beads in pieces along the path. */
export type Intermittent = {
  /** Each piece, mm. */
  length: number
  /** Between pieces, mm. */
  gap: number
  /** With both sides: the other side's pieces fall in this side's gaps. */
  staggered?: boolean
}

/** Which regions Intersect makes. */
export type IntersectMode = 'intersection' | 'internal' | 'both'

/** ISO 2768-1 classes for linear and angular sizes. */
export type Iso2768Class = 'fine' | 'medium' | 'coarse' | 'very_coarse'

/** How a jog's offset is measured. */
export type JogDimension = 'outside' | 'inside' | 'overall'

export type KeepSide = 'both' | 'positive' | 'negative'

/** Kinds of sub-shape. */
export type Kind = 'face' | 'edge' | 'vertex' | 'solid'

/** What a flange's length is measured from. */
export type LengthMeasure = 'outer_virtual_sharp' | 'inner_virtual_sharp' | 'tangent_to_bend'

export type LightKind =
  | {
    type: 'ambient'
  }
  | {
    type: 'directional'
    direction: [number, number, number]
  }
  | {
    type: 'point'
    position: [number, number, number]
  }
  | {
    type: 'spot'
    position: [number, number, number]
    target: [number, number, number]
    /** Cone half-angle, radians. */
    angle: number
    /** Edge softness 0–1. */
    penumbra?: number
  }
  | {
    type: 'sun'
    latitude: number
    longitude: number
    /** Local date and time, `YYYY-MM-DDTHH:MM`. */
    time: string
    /** Hours from UTC. */
    utc_offset?: number
  }

/** A range for limit mates, in mm or radians. */
export type Limit = {
  min: number
  max: number
}

/**
 * A loft end condition. The surface leaves (or meets) the end section along
 * the given tangent; `tangent_length` scales it relative to the spacing of the
 * sections (1 is a natural length; larger values bulge further).
 */
export type LoftEnd =
  | {
    type: 'none'
  }
  | {
    type: 'normal'
    tangent_length?: number
  }
  | {
    type: 'direction'
    direction: Ref
    flip?: boolean
    tangent_length?: number
  }

/** How a lofted bend is made. */
export type LoftMethod = 'bent' | 'formed'

/** How a texture is laid onto faces. */
export type MappingKind = 'spherical' | 'cylindrical' | 'surface' | 'projection' | 'box'

export type MarkPattern = 'single' | 'linear' | 'circular'

/**
 * Typed-in mass properties that replace the computed ones in this part and
 * every assembly using it.
 */
export type MassOverride = {
  /** Centre of mass, mm. */
  center?: [number, number, number] | null
  /** Inertia tensor about the centre of mass, kg·mm². */
  inertia?: [[number, number, number], [number, number, number], [number, number, number]] | null
  /** kg. */
  mass?: number | null
}

/** A mass property a sensor watches. */
export type MassQuantity = 'center_y' | 'center_z' | 'mass' | 'volume' | 'surface_area' | 'center_x'

/** The mate types: standard, advanced and mechanical. */
export type MateKind =
  | {
    type: 'coincident'
    a: CompRef
    b: CompRef
    alignment?: Alignment
  }
  | {
    type: 'parallel'
    a: CompRef
    b: CompRef
    alignment?: Alignment
  }
  | {
    type: 'perpendicular'
    a: CompRef
    b: CompRef
  }
  | {
    type: 'tangent'
    a: CompRef
    b: CompRef
    alignment?: Alignment
  }
  | {
    type: 'concentric'
    a: CompRef
    b: CompRef
    alignment?: Alignment
    /** Also stop rotation about the shared axis. */
    lock_rotation?: boolean
  }
  | {
    type: 'lock'
    a: string[]
    b: string[]
  }
  | {
    type: 'distance'
    a: CompRef
    b: CompRef
    distance: number
    flip?: boolean
    limit?: Limit | null
  }
  | {
    type: 'angle'
    a: CompRef
    b: CompRef
    angle: number
    flip?: boolean
    limit?: Limit | null
  }
  | {
    type: 'profile_center'
    a: CompRef
    b: CompRef
    flip?: boolean
    lock_rotation?: boolean
    offset?: number
  }
  | {
    type: 'symmetric'
    a: CompRef
    b: CompRef
    plane: CompRef
  }
  | {
    type: 'width'
    width: [CompRef, CompRef]
    tab: [CompRef, CompRef]
    constraint: WidthConstraint
  }
  | {
    type: 'path'
    point: CompRef
    path: CompRef[]
    constraint: TravelConstraint
    /** Keep this axis of the moving component tangent to the path. */
    follow?: CompRef | null
    /** Roll control: keep this axis of the moving component toward `up`. */
    roll?: Roll | null
  }
  | {
    type: 'linear_coupler'
    a: CompRef
    b: CompRef
    /** When `a` moves `ratio_a`, `b` moves `ratio_b`. */
    ratio_a: number
    ratio_b: number
    reverse?: boolean
  }
  | {
    type: 'cam'
    cam: CompRef
    follower: CompRef
  }
  | {
    type: 'slot'
    slot: CompRef
    pin: CompRef
    constraint: TravelConstraint
  }
  | {
    type: 'hinge'
    axis: [CompRef, CompRef]
    faces: [CompRef, CompRef]
    limit?: HingeLimit | null
  }
  | {
    type: 'gear'
    a: CompRef
    b: CompRef
    ratio_a: number
    ratio_b: number
    reverse?: boolean
  }
  | {
    type: 'rack_pinion'
    rack: CompRef
    pinion: CompRef
    distance_per_revolution: number
    reverse?: boolean
  }
  | {
    type: 'screw'
    a: CompRef
    b: CompRef
    distance_per_revolution: number
    reverse?: boolean
  }
  | {
    type: 'universal_joint'
    a: CompRef
    b: CompRef
    joint_point?: CompRef | null
  }

export type Material = {
  name: string
  /** kg/m³. */
  density: number
  /** Library appearance shown on faces with no appearance of their own. */
  appearance?: string | null
  /** Library category, such as `Steel` or `Plastics`. */
  category?: string | null
  /**
   * Crosshatch pattern in drawing sections (`general`, `steel`, `bronze`,
   * `aluminium`, `plastic`, `insulation`, `solid`).
   */
  hatch?: string | null
  properties?: Properties
}

export type MaterialOverride =
  | {
    mode: 'inherit'
  }
  | {
    mode: 'clear'
  }
  | {
    mode: 'set'
    value: Material
  }

export type MeasureOptions = {
  arc?: ArcMode
  /** Coordinate system for coordinates and dX/dY/dZ. */
  frame?: Ref | null
  projection?: MeasureProjection | null
}

/** Measure distances projected onto a plane. */
export type MeasureProjection =
  | {
    type: 'screen'
    normal: [number, number, number]
  }
  | {
    type: 'plane'
    plane: Ref
  }

/** A measured quantity. */
export type MeasureQuantity = 'distance' | 'angle' | 'length' | 'area' | 'radius'

/** Which way a location dimension is measured. */
export type Measured = 'normal' | 'horizontal' | 'vertical'

export type Measurements = {
  volume_mm3: number
  body_count: number
  /** Bounding box `[min, max]`, mm. */
  bbox_mm?: [[number, number, number], [number, number, number]] | null
}

/** Segments that share a profile placement and corner treatment. */
export type MemberGroup = {
  /** Straight lines of 2D or 3D sketches. */
  segments: Ref[]
  corner?: CornerTreatment
  /** Gap left between members at their corners, mm. */
  gap?: number
}

/** How a mesh or point cloud file is imported. */
export type MeshImport = {
  /** Join flat runs of triangles into single faces. */
  group_facets?: boolean
  /** Meshes with more triangles than this can only be graphics bodies. */
  max_facets?: number
  mode?: MeshImportMode
  /** Millimetres per file unit, for files without units. */
  scale?: number
}

/** What an imported mesh becomes. */
export type MeshImportMode = 'graphics' | 'surface' | 'solid'

export type MirrorItem = {
  component: string
  /**
   * Write an opposite-hand part here (relative to the assembly) instead
   * of placing a reoriented copy of the same part.
   */
  opposite_hand?: string | null
}

export type MirrorPosition = 'center_of_mass' | 'bounding_box' | 'origin'

/**
 * A model break view: hides the band of a long model between two parallel
 * planes and closes the rest up to a gap.
 */
export type ModelBreak = {
  /** Direction the model is shortened along: the planes' normal. */
  normal: [number, number, number]
  /** Where the hidden band starts, mm along `normal` from the origin. */
  start: number
  /** Where the hidden band ends, mm along `normal` from the origin. */
  end: number
  /** Gap drawn between the two sides, mm. */
  gap?: number
  line?: ModelBreakLine
}

/** Shape of the lines at a model break. */
export type ModelBreakLine = 'straight' | 'zigzag' | 'curved' | 'jagged'

/** Model display styles. */
export type ModelDisplayStyle = 'shaded_with_edges' | 'shaded' | 'hidden_lines_removed' | 'hidden_lines_visible' | 'wireframe'

/** Which model items to import. */
export type ModelItems = {
  /** Centerlines and center marks of cylinders. */
  axes?: boolean
  dimensions?: boolean
  hole_callouts?: boolean
  /**
   * The part's 3D annotations (PMI): dimensions with their tolerances,
   * geometric tolerances, datums and notes, each in the view facing its
   * annotation view.
   */
  pmi?: boolean
  threads?: boolean
}

/** A model file shown in a view. */
export type ModelSource = {
  /**
   * `.ofp` or `.ofa` file, relative to the drawing (forward slashes) or
   * absolute while the drawing is unsaved.
   */
  path: string
  /**
   * Show only these bodies of a part (a member, a sub-weldment, a sheet
   * metal body); every body when unset.
   */
  bodies?: string[] | null
  /** Part or assembly configuration ID; `None` uses the file's active one. */
  configuration?: number | null
  /** Show a sheet metal part's flat pattern, looking at the flat's front. */
  flat?: FlatView | null
  /** Content hash of the file when it was last loaded. */
  hash?: string | null
}

/** How smooth edges between tangent faces are drawn. */
export type ModelTangentEdges = 'visible' | 'phantom' | 'removed'

/** Material condition and other modifiers. */
export type Modifier =
  | 'mmc'
  | 'lmc'
  | 'projected'
  | 'free_state'
  | 'tangent_plane'
  | 'rfs'
  | 'unequal'

/** How to move a component. */
export type Motion =
  | {
    mode: 'delta'
    translation: [number, number, number]
  }
  | {
    mode: 'to'
    point: [number, number, number]
    local?: [number, number, number]
  }
  | {
    mode: 'along'
    reference: CompRef
    distance: number
  }
  | {
    mode: 'rotate'
    angles: [number, number, number]
  }
  | {
    mode: 'about'
    reference: CompRef
    angle: number
  }
  | {
    mode: 'pose'
    transform: Transform
  }
  | {
    mode: 'drag'
    local: [number, number, number]
    point: [number, number, number]
  }

/** The shape of a bend notch. */
export type NotchShape = 'v' | 'rectangular'

export type Numbering = 'detailed' | 'flat' | 'none'

/** A finite number that compares and hashes by value. */
export type OrderedFloat = number

/** Direction a linear dimension measures in. */
export type Orient = 'horizontal' | 'vertical' | 'auto' | 'aligned'

/** A view direction. */
export type Orientation =
  | {
    type: 'front'
  }
  | {
    type: 'back'
  }
  | {
    type: 'left'
  }
  | {
    type: 'right'
  }
  | {
    type: 'top'
  }
  | {
    type: 'bottom'
  }
  | {
    type: 'isometric'
  }
  | {
    type: 'dimetric'
  }
  | {
    type: 'trimetric'
  }
  | {
    type: 'custom'
    toward: [number, number, number]
    up: [number, number, number]
  }
  | {
    type: 'relative'
    front: CompRef
    top: CompRef
  }

/**
 * Values a document may change from its base standard. Lengths are mm of
 * paper.
 */
export type Overrides = {
  /** Decimal places of angles, degrees. */
  angle_precision?: number | null
  arrow_length?: number | null
  /** Use a decimal comma. */
  decimal_comma?: boolean | null
  /** Show a second value in inches after every linear dimension. */
  dual_units?: boolean | null
  /** Gap between the part and an extension line, mm. */
  extension_gap?: number | null
  /** Extension line past the dimension line, mm. */
  extension_overshoot?: number | null
  label_height?: number | null
  /** Decimal places of linear dimensions. */
  precision?: number | null
  text_height?: number | null
  thick_line?: number | null
  thin_line?: number | null
  /** Tolerance text height as a fraction of the value's. */
  tolerance_scale?: number | null
  /** Show trailing zeros up to the precision. */
  trailing_zeros?: boolean | null
  /** Dimension text always horizontal (ANSI) instead of along the line (ISO). */
  unidirectional?: boolean | null
}

/** How a pin should fit its hole. */
export type PairFit = 'clearance' | 'transition' | 'interference'

export type PartType = 'prismatic' | 'turned'

/** Which way a parting surface spreads from the parting line. */
export type PartingSurfaceMode = 'perpendicular_to_pull' | 'tangent_to_surface' | 'normal_to_surface'

/** How a patch meets the face beside one of its edges. */
export type PatchContinuity = 'contact' | 'tangent' | 'curvature'

/** A named hatch pattern from the library. */
export type Pattern =
  | 'general'
  | 'steel'
  | 'bronze'
  | 'aluminium'
  | 'plastic'
  | 'insulation'
  | 'solid'

export type PatternDirection = {
  /** A straight edge, sketch line, axis, or plane/face (its normal). */
  reference: Ref
  /** Distance between instances, mm. */
  spacing: number
  /** Total instances including the original. */
  count: number
  reverse?: boolean
}

export type PatternKind =
  | {
    type: 'linear'
    direction1: ComponentPatternDirection
    direction2?: ComponentPatternDirection | null
  }
  | {
    type: 'circular'
    axis: CompRef
    /** Angle between instances, or the total angle with `equal_spacing`. */
    angle: number
    count: number
    equal_spacing?: boolean
    reverse?: boolean
  }
  | {
    type: 'pattern_driven'
    /** The pattern feature: a component path and `{type: feature, id}`. */
    feature: CompRef
  }
  | {
    type: 'sketch_driven'
    sketch: CompRef
    /** The seed point the instances are placed by; default the seed's origin. */
    reference?: CompRef | null
  }
  | {
    type: 'curve_driven'
    curve: CompRef[]
    spacing: number
    count: number
    reverse?: boolean
    /** Rotate instances to follow the curve tangent. */
    tangent?: boolean
  }

/** Model geometry picked in a view. */
export type Pick = {
  view: number
  entity: CompRef
  /**
   * Where the user picked, in view-plane mm (model mm relative to the
   * model origin): with `point` auto, the edge's end, middle or center
   * nearest this point is used.
   */
  near?: [number, number] | null
  point?: Which
}

/** Where the rows past `max_rows` continue. */
export type Piece = {
  at: [number, number]
  /** Sheet ID; the table's own sheet when unset. */
  sheet?: number | null
}

/** The point of the profile that lies on the sketch segment. */
export type PiercePoint =
  | 'center' | 'top_left' | 'top' | 'top_right' | 'left' | 'right' | 'bottom_left' | 'bottom' | 'bottom_right'
  | 'centroid'

/** Where a projected view sits relative to its parent on the sheet. */
export type Placement = 'left' | 'right' | 'above' | 'below' | 'above_left' | 'above_right' | 'below_left' | 'below_right'

/** A manufacturing feature's kind. */
export type PmiFeatureKind =
  | {
    type: 'hole'
    form?: HoleForm
    /**
     * Thread designation, such as `M8x1.25`, from cosmetic threads or
     * Hole Wizard data.
     */
    thread?: string | null
    through?: boolean
  }
  | {
    type: 'slot'
    through?: boolean
  }
  | {
    type: 'pocket'
    through?: boolean
  }
  | {
    type: 'boss'
  }
  | {
    type: 'width'
  }
  | {
    type: 'notch'
  }
  | {
    type: 'plane'
  }
  | {
    type: 'cylinder'
  }
  | {
    type: 'cone'
  }
  | {
    type: 'sphere'
  }
  | {
    type: 'chamfer'
  }
  | {
    type: 'fillet'
  }
  | {
    type: 'surface'
  }

export type PmiSettings = {
  general?: GeneralTolerance
  recognition?: Recognition
  standard?: ToleranceStandard
  /** Annotation text height, mm in model space. */
  text_height?: number | null
}

/** What an annotation points at. */
export type PmiTarget =
  | {
    type: 'feature'
    id: number
  }
  | {
    type: 'topology'
    reference: Ref
  }
  | {
    type: 'component'
    component: string[]
    reference: Ref
  }

/** A point given by sketch entity ID, or a new point at a position. */
export type PointArg =
  | {
    id: number
  }
  | {
    at: [number, number]
  }

/** One step of mesh preparation. */
export type PrepStep =
  | {
    type: 'orient'
  }
  | {
    type: 'remove_pieces'
    fraction: number
  }
  | {
    type: 'remove_noise'
    sigma: number
  }
  | {
    type: 'simplify'
    fraction: number
  }
  | {
    type: 'smooth'
    iterations: number
    boundary?: boolean
  }
  | {
    type: 'fill_holes'
    max_edges: number
  }
  | {
    type: 'smooth_boundaries'
    iterations: number
  }

/**
 * A closed profile on a parent view (view-plane mm relative to the model
 * origin, unscaled), used by detail, broken-out section and crop views.
 */
export type Profile =
  | {
    type: 'circle'
    center: [number, number]
    radius: number
  }
  | {
    type: 'polygon'
    points: ([number, number])[]
  }

/** Mirror the profile across its own axes. */
export type ProfileMirror = 'none' | 'horizontal' | 'vertical'

/** Legacy sketch IDs retain their original whole-sketch behavior. */
export type ProfileSelection = number | ContourSelection

/** Where a member's profile comes from. */
export type ProfileSource =
  | {
    type: 'standard'
    family: Family
    size: string
  }
  | {
    type: 'custom'
    /** `.ofp` file. */
    path: string
    /** The sketch's feature ID in that part. */
    sketch: number
  }

/** How projected views are arranged around their parent. */
export type Projection = 'first' | 'third'

export type ProjectionMode = 'onto_face' | 'sketch_on_sketch' | 'intersection' | 'silhouette'

/**
 * Physical and strength properties. Moduli and strengths in MPa, thermal
 * expansion per kelvin, conductivity W/(m·K), specific heat J/(kg·K).
 */
export type Properties = {
  compressive_strength?: number | null
  elastic_modulus?: number | null
  poisson_ratio?: number | null
  shear_modulus?: number | null
  specific_heat?: number | null
  tensile_strength?: number | null
  thermal_conductivity?: number | null
  thermal_expansion?: number | null
  yield_strength?: number | null
}

export type Property = {
  value: string
  kind?: PropertyKind
}

export type PropertyKind = 'text' | 'number' | 'date' | 'yes_no'

export type RadiusStation = {
  /** Fraction along the edge, 0 to 1. */
  position: number
  /** mm. */
  radius: number
}

/** Which features recognition looks for. */
export type Recognition = {
  bosses?: boolean
  /** Largest chamfer recognised as a chamfer, mm. */
  chamfer_max?: number
  chamfers?: boolean
  cones?: boolean
  cylinders?: boolean
  /** Largest fillet radius recognised as a fillet, mm. */
  fillet_max?: number
  fillets?: boolean
  holes?: boolean
  notches?: boolean
  /** Group equal features on a line or circle into patterns. */
  patterns?: boolean
  planes?: boolean
  pockets?: boolean
  slots?: boolean
  widths?: boolean
}

/** A reference to geometry, by stable name rather than kernel index. */
export type Ref =
  | {
    type: 'body'
    id: string
  }
  | {
    type: 'body_topology'
    body: string
    kind: Kind
    /** Stable topology name, such as `2.end` or `E(2.end|2.s5)`. */
    name: string
  }
  | {
    type: 'origin'
  }
  | {
    type: 'front_plane'
  }
  | {
    type: 'top_plane'
  }
  | {
    type: 'right_plane'
  }
  | {
    type: 'face'
    name: string
  }
  | {
    type: 'edge'
    name: string
  }
  | {
    type: 'vertex'
    name: string
  }
  | {
    type: 'feature'
    id: number
  }
  | {
    type: 'sketch_entity'
    sketch: number
    entity: number
  }
  | {
    type: 'curve_segment'
    curve: number
    segment: string
  }
  | {
    type: 'ordered_sketch_contour'
    sketch: number
    entities: number[]
    reverse?: boolean
    /**
     * Put the seam inside the start entity, this fraction along it in the
     * traversal direction (0 < seam < 1): by length for lines, arcs and
     * circles, by curve parameter for Bezier curves. The entity is split
     * there, except a circle, which just starts there. Not for splines.
     */
    seam?: OrderedFloat | null
    /** Entity at the start/seam; must be a member of the selected contour. */
    start?: number | null
  }
  | {
    type: 'sketch_contour'
    sketch: number
    entities: number[]
  }

/** A rectangle of the page and what it shows. */
export type Region =
  | {
    type: 'model'
    /** Sheet mm from the bottom-left corner: `x0, y0, x1, y1`. */
    rect: [number, number, number, number]
    border?: boolean
    view?: string | null
  }
  | {
    type: 'views'
    /** Sheet mm from the bottom-left corner: `x0, y0, x1, y1`. */
    rect: [number, number, number, number]
  }
  | {
    type: 'bom'
    /** Sheet mm from the bottom-left corner: `x0, y0, x1, y1`. */
    rect: [number, number, number, number]
    columns?: Column[]
  }
  | {
    type: 'notes'
    /** Sheet mm from the bottom-left corner: `x0, y0, x1, y1`. */
    rect: [number, number, number, number]
    title?: string
  }
  | {
    type: 'properties'
    /** Sheet mm from the bottom-left corner: `x0, y0, x1, y1`. */
    rect: [number, number, number, number]
    names?: string[]
  }
  | {
    type: 'image'
    /** Sheet mm from the bottom-left corner: `x0, y0, x1, y1`. */
    rect: [number, number, number, number]
    data: string
  }
  | {
    type: 'text'
    /** Sheet mm from the bottom-left corner: `x0, y0, x1, y1`. */
    rect: [number, number, number, number]
    text: string
    align?: HAlign
    border?: boolean
    /** Capital height, mm. */
    height?: number
  }
  | {
    type: 'frame'
    /** Sheet mm from the bottom-left corner: `x0, y0, x1, y1`. */
    rect: [number, number, number, number]
  }

export type Relief = {
  /** How far the relief goes past the bend, mm; defaults to the width. */
  depth?: number | null
  kind?: ReliefKind
  /**
   * Relief width and its depth past the bend, as a ratio of thickness,
   * unless `width` is given.
   */
  ratio?: number
  /** mm; overrides `ratio`. */
  width?: number | null
}

/** Relief cut where a bend does not run the full length of its edge. */
export type ReliefKind = 'rectangular' | 'obround' | 'none' | 'tear'

export type RevisionRow = {
  approved?: string
  date?: string
  description?: string
  /** Letter or number; given automatically when empty. */
  revision?: string
  zone?: string
}

export type RevolveAngle =
  | {
    type: 'blind'
    /** Radians; 2π (6.2832) is a full turn. */
    angle: number
  }
  | {
    type: 'mid_plane'
    /** Radians. */
    angle: number
  }
  | {
    type: 'two_direction'
    /** Radians. */
    angle1: number
    /** Radians. */
    angle2: number
  }
  | {
    type: 'up_to_vertex'
    target: Ref
  }
  | {
    type: 'up_to_surface'
    target: Ref
  }
  | {
    type: 'offset_from_surface'
    target: Ref
    /** mm from the target surface. */
    offset: number
    reverse_offset?: boolean
  }

/** How a rib's material grows from its sketch to the surrounding material. */
export type RibDirection = 'parallel_to_sketch' | 'normal_to_sketch'

/** Which side of the sketch a rib's thickness grows to. */
export type RibSide = 'both' | 'first' | 'second'

/** Which side of a ripped edge the gap goes. */
export type RipDirection = 'both' | 'first' | 'second'

export type RipEdge = {
  /** A sharp edge where two walls meet. */
  edge: Ref
  direction?: RipDirection
}

export type Roll = {
  axis: CompRef
  up: CompRef
}

/** The direction a ruled surface's lines run. */
export type RuledDirection =
  | {
    type: 'tangent_to_surface'
  }
  | {
    type: 'normal_to_surface'
  }
  | {
    type: 'tapered_to_vector'
    direction: Ref
    angle: number
  }
  | {
    type: 'perpendicular_to_vector'
    direction: Ref
  }
  | {
    type: 'sweep'
    direction: Ref
  }

/** A drawing scale `num:den`; 1:2 draws the model at half size. */
export type Scale = {
  num: number
  den: number
}

/** Where Scale scales from. */
export type ScaleAbout =
  | {
    type: 'centroid'
  }
  | {
    type: 'origin'
  }
  | {
    type: 'coordinate_system'
    coordinate_system: Ref
  }

/** A scene: background, environment lighting and floor. */
export type Scene = {
  name: string
  background: SceneBackground
  /** Built-in environment by name (`studio`, `warehouse`, `outdoor`, ...). */
  environment: string
  environment_intensity?: number
  /** Radians about the up axis. */
  environment_rotation?: number
  floor?: boolean
  /** Gap below the model, mm. */
  floor_offset?: number
  /** Floor reflectivity 0–1. */
  floor_reflectivity?: number
  floor_shadows?: boolean
}

/** What fills the view behind the model. */
export type SceneBackground =
  | {
    type: 'none'
  }
  | {
    type: 'color'
    color: [number, number, number]
  }
  | {
    type: 'gradient'
    top: [number, number, number]
    bottom: [number, number, number]
  }
  | {
    type: 'image'
    image: TextureRef
  }
  | {
    type: 'environment'
  }

export type SectionKind = 'full' | 'half' | 'aligned'

/** One section plane, by reference or explicit. */
export type SectionPlane = {
  /**
   * In an assembly, the component `reference` is in: instance keys from
   * the top. Empty for the assembly's own planes, and in parts.
   */
  component?: string[]
  /** Keep the other side. */
  flip?: boolean
  normal?: [number, number, number] | null
  /** Offset along the normal, mm. */
  offset?: number
  /** Explicit plane when there's no reference: origin and normal. */
  origin?: [number, number, number] | null
  /** A plane or planar face to section on. */
  reference?: Ref | null
  /** Rotations about the plane's X and Y, radians. */
  rotation?: [number, number]
}

/** What to take section properties of. */
export type SectionTarget =
  | {
    type: 'faces'
    faces: Ref[]
  }
  | {
    type: 'sketch'
    sketch: number
  }
  | {
    type: 'plane'
    plane: Ref
  }

/** A live cutaway. */
export type SectionView = {
  /** Make real cut faces that can be picked and measured. */
  by_geometry?: boolean
  cap_color?: [number, number, number] | null
  /** Draw caps over cut faces. */
  caps?: boolean
  /** Bodies left uncut (parts). */
  exclude?: string[]
  /**
   * Components left uncut (assemblies): instance keys from the top. A
   * subassembly stands for everything in it.
   */
  exclude_components?: string[][]
  planes?: SectionPlane[]
  /**
   * A box region to keep: min and max corners. With planes, what is
   * behind them and inside the box stays.
   */
  zonal?: [[number, number, number], [number, number, number]] | null
}

export type SensorKind =
  | {
    type: 'mass_property'
    quantity: MassQuantity
    /** Bodies included; all solids when empty. */
    bodies?: string[]
  }
  | {
    type: 'measurement'
    quantity: MeasureQuantity
    a: Ref
    b?: Ref | null
  }
  | {
    type: 'dimension'
    key: string
  }
  | {
    type: 'interference'
    components?: number[]
  }

/** When a sensor alerts. */
export type SensorLimit =
  | {
    type: 'greater_than'
    value: number
  }
  | {
    type: 'less_than'
    value: number
  }
  | {
    type: 'within'
    min: number
    max: number
  }
  | {
    type: 'outside'
    min: number
    max: number
  }

/** The defaults of one sheet metal body. */
export type SheetMetalParams = {
  /** mm. */
  thickness: number
  /** Inside bend radius, mm. */
  radius: number
  allowance?: Allowance
  /** Take thickness, radius and K-factor from a gauge table instead. */
  gauge?: GaugeChoice | null
  relief?: Relief
  /** Take the K-factor and inside radius from the part's material. */
  use_material?: boolean
}

/** Paper sizes. Standard sizes are landscape unless the sheet says portrait. */
export type SheetSize =
  | {
    type: 'a0'
  }
  | {
    type: 'a1'
  }
  | {
    type: 'a2'
  }
  | {
    type: 'a3'
  }
  | {
    type: 'a4'
  }
  | {
    type: 'ansi_a'
  }
  | {
    type: 'ansi_b'
  }
  | {
    type: 'ansi_c'
  }
  | {
    type: 'ansi_d'
  }
  | {
    type: 'ansi_e'
  }
  | {
    type: 'custom'
    width: number
    height: number
  }

/** How a shut-off loop is closed. */
export type ShutOffPatch = 'contact' | 'tangent' | 'no_fill'

/** How Defeature simplifies each component. */
export type Silhouette = 'bounding_box' | 'cylinder'

export type Sketch3D = {
  /** Monotonically increasing; deleted entity IDs must never be reused. */
  next_id: number
  constraints?: Constraint3[]
  entities?: Entity3[]
}

/**
 * One sketch edit, tagged by `op`. Coordinates are sketch-plane millimetres.
 * Results list new entity IDs in `created`.
 */
export type SketchOp =
  | {
    op: 'add_point'
    at: [number, number]
  }
  | {
    op: 'add_line'
    a: PointArg
    b: PointArg
  }
  | {
    op: 'add_circle'
    center: PointArg
    radius: number
  }
  | {
    op: 'add_arc3'
    start: PointArg
    end: PointArg
    via: [number, number]
  }
  | {
    op: 'add_center_arc'
    center: PointArg
    start: PointArg
    end: [number, number]
    clockwise?: boolean
  }
  | {
    op: 'add_tangent_arc'
    start: number
    tangent: [number, number]
    end: PointArg
  }
  | {
    op: 'add_spline'
    points: PointArg[]
    closed?: boolean
  }
  | {
    op: 'rectangle'
    a: [number, number]
    b: [number, number]
    center?: boolean
  }
  | {
    op: 'slot'
    a: [number, number]
    b: [number, number]
    width: number
  }
  | {
    op: 'polygon'
    center: [number, number]
    vertex: [number, number]
    sides: number
  }
  | {
    op: 'constraint'
    constraint: ConstraintKind
  }
  | {
    op: 'dimension'
    constraint: ConstraintKind
    value?: number | null
  }
  | {
    op: 'set_value'
    id: number
    value: number
  }
  | {
    op: 'set_driving'
    id: number
    driving: boolean
  }
  | {
    op: 'delete'
    ids: number[]
  }
  | {
    op: 'move'
    ids: number[]
    delta: [number, number]
  }
  | {
    op: 'trim'
    entity: number
    pick: [number, number]
  }
  | {
    op: 'extend'
    entity: number
    pick: [number, number]
  }
  | {
    op: 'offset'
    ids: number[]
    distance: number
  }
  | {
    op: 'mirror'
    ids: number[]
    about: number
  }
  | {
    op: 'fillet'
    point: number
    radius: number
  }
  | {
    op: 'construction'
    ids: number[]
    construction: boolean
  }
  | {
    op: 'convert'
    refs: Ref[]
  }

/**
 * Where a sketch lies. Sketch X/Y map to model X/Y on the front plane, X/Z on
 * the top plane and Y/Z on the right plane.
 */
export type SketchPlane =
  | {
    type: 'front_plane'
  }
  | {
    type: 'top_plane'
  }
  | {
    type: 'right_plane'
  }
  | {
    type: 'feature'
    id: number
  }
  | {
    type: 'face'
    name: string
  }
  | {
    type: 'body_topology'
    body: string
    kind: FaceKind
    name: string
  }

export type SpatialDrag = {
  point: number
  to: [number, number, number]
}

/** A measurement to analyse: from one face, edge or point to another. */
export type StackupStudy = {
  from: CompRef
  to: CompRef
  /** Direction measured along; the `from` face's normal when omitted. */
  direction?: [number, number, number] | null
  id?: number
  name?: string
}

export type Standard = {
  base?: StandardBase
  overrides?: Overrides
}

export type StandardBase = 'iso' | 'ansi'

export type SubWeldment = {
  name: string
  bodies: string[]
}

export type SweepOrientation = 'minimum_twist' | 'frenet' | 'fixed'

/** How tab and slot corners are finished. */
export type TabCorner =
  | {
    type: 'sharp'
  }
  | {
    type: 'fillet'
    radius: number
  }
  | {
    type: 'chamfer'
    distance: number
  }

export type Tags = 'alphabetic' | 'numeric'

/** How edges between tangent faces are drawn. */
export type TangentEdges = 'visible' | 'removed' | 'font'

export type TargetKind = 'point' | 'line' | 'area'

/** A 3D PDF page layout. */
export type Template3d = {
  name: string
  size: SheetSize
  portrait?: boolean
  regions?: Region[]
}

/** Which of a built-in texture's images to draw. */
export type TextureMap = 'color' | 'normal' | 'bump'

/** A texture's placement. Lengths are model mm. */
export type TextureMapping = {
  /** Projection direction, or the cylinder or sphere axis. */
  axis?: [number, number, number]
  kind?: MappingKind
  /** Flips the image left to right, in place. */
  mirror_u?: boolean
  /** Flips the image upside down, in place. */
  mirror_v?: boolean
  /**
   * Moves the texture along its own turned right and up directions, in
   * tiles. Mirroring doesn't change which way it moves.
   */
  offset?: [number, number]
  /** Frame origin. */
  origin?: [number, number, number]
  /**
   * Counter-clockwise turn about the origin, radians, seen against the axis
   * or from outside the cylinder or sphere.
   */
  rotation?: number
  /** Size of one texture tile, mm (width, height). */
  size?: [number, number]
  /**
   * Texture up direction (V) in the frame. World Y, or else X, when it runs
   * along the axis.
   */
  up?: [number, number, number]
}

/**
 * A texture image: one stored in the document by content hash, or one the
 * app generates (brushed, knurled, checker, ...), which costs no file size.
 */
export type TextureRef =
  | {
    type: 'stored'
    id: string
  }
  | {
    type: 'builtin'
    name: string
  }

/** Which side of a surface a thickness or cut goes. */
export type ThickenSide = 'side1' | 'side2' | 'both'

/** How thickness is measured. */
export type ThicknessMethod = 'ray' | 'sphere'

/** Whether thin or thick regions are reported. */
export type ThicknessMode = 'thin' | 'thick'

/** Which side of the sketch the sheet's thickness goes. */
export type ThicknessSide = 'reverse' | 'normal' | 'mid_plane'

/** A thin feature: the sketch contour thickened into a wall. */
export type Thin = {
  kind: ThinKind
  /** Wall thickness, mm. */
  thickness: number
  reverse?: boolean
  /** Second-side thickness for `two_direction`, mm. */
  thickness2?: number
}

export type ThinKind = 'one_direction' | 'mid_plane' | 'two_direction'

/** Tolerance of a dimension; values in mm (or degrees for angles). */
export type Tolerance =
  | {
    type: 'none'
  }
  | {
    type: 'basic'
  }
  | {
    type: 'bilateral'
    plus: number
    minus: number
  }
  | {
    type: 'limit'
    plus: number
    minus: number
  }
  | {
    type: 'symmetric'
    value: number
  }
  | {
    type: 'min'
  }
  | {
    type: 'max'
  }
  | {
    type: 'fit'
    display?: FitDisplay
    hole?: string | null
    shaft?: string | null
  }
  | {
    type: 'general'
  }

export type ToleranceClass = 'f' | 'm' | 'c' | 'v'

/** Which tolerancing standard schemes and status follow. */
export type ToleranceStandard = 'asme' | 'iso'

export type ToleranceType = 'geometric' | 'plus_minus'

export type ToolError = {
  code: ErrorCode
  message: string
  repair: string
  /** Values allowed at `path`. */
  allowed?: string[] | null
  /** Feature the error is about. */
  feature?: number | null
  /** JSON path of the offending argument. */
  path?: string | null
}

/** A rigid placement: translation in mm and a unit quaternion `[x, y, z, w]`. */
export type Transform = {
  translation: [number, number, number]
  rotation: [number, number, number, number]
}

export type TravelConstraint =
  | {
    type: 'free'
  }
  | {
    type: 'center'
  }
  | {
    type: 'distance'
    distance: number
    flip?: boolean
  }
  | {
    type: 'percent'
    percent: number
    flip?: boolean
  }

/** What members are trimmed to. */
export type TrimBoundary =
  | {
    type: 'faces'
    faces: Ref[]
  }
  | {
    type: 'bodies'
    bodies: string[]
    /** Cope to the bodies' shape instead of a plane at their face. */
    coped?: boolean
  }

/** How trimmed members end. */
export type TrimKind = 'end_trim' | 'end_miter' | 'end_butt1' | 'end_butt2'

/** What Untrim Surface restores. */
export type UntrimMode = 'natural' | 'fill_holes'

/** What a view shows. */
export type ViewKind =
  | {
    type: 'model'
    model: ModelSource
    orientation: Orientation
    /** Assemblies: show the active configuration's explode steps. */
    exploded?: boolean
  }
  | {
    type: 'projected'
    parent: number
    placement: Placement
  }
  | {
    type: 'auxiliary'
    parent: number
    edge: CompRef
    flip?: boolean
  }
  | {
    type: 'section'
    parent: number
    line: CuttingLine
    /**
     * Section depth in mm beyond the cut (partial section); `None`
     * shows everything behind it.
     */
    depth?: number | null
    /** Leave hardware library parts uncut. */
    exclude_fasteners?: boolean
    /** Assembly components not cut (drawn whole), by key path. */
    excluded?: string[][]
    /** Look the other way along the cut. */
    flip?: boolean
    kind?: SectionKind
    /** Show only the cut faces. */
    slice?: boolean
  }
  | {
    type: 'detail'
    parent: number
    profile: Profile
    full_outline?: boolean
    style?: DetailStyle
  }

/**
 * Model geometry seen in a view: an edge, face, vertex or reference entity
 * of the view's model (a part: empty component path).
 */
export type ViewRef = {
  view: number
  entity: CompRef
}

/** How the graphics area is divided. */
export type ViewportLayout = 'single' | 'four' | 'two_horizontal' | 'two_vertical'

/** The document's viewports. */
export type Viewports = {
  layout?: ViewportLayout
  /** Orthographic viewports of the four-view layout pan and zoom together. */
  linked?: boolean
}

/** A camera pose at a time in a walk-through. */
export type WalkKey = {
  /** Seconds from the start. */
  time: number
  pose: CameraPose
}

export type Warning = {
  code: WarningCode
  message: string
  feature: number
}

export type WarningCode = 'W_SKETCH_UNDER_DEFINED' | 'W_SKETCH_OVER_DEFINED'

export type WeldSide = {
  symbol: WeldSymbol
  contour?: Contour
  /** Length and pitch after it, e.g. `50-100`. */
  length?: string
  /** Size (or throat) before the symbol, e.g. `a5` or `6`. */
  size?: string
}

/** Weld symbols on one side of the reference line. */
export type WeldSymbol = 'fillet' | 'square' | 'v' | 'bevel' | 'u' | 'j' | 'flare_v' | 'flare_bevel' | 'plug' | 'spot' | 'seam' | 'backing' | 'surfacing' | 'edge'

/** Which point of an edge a dimension uses. */
export type Which = 'start' | 'end' | 'mid' | 'center' | 'auto'

export type WidthConstraint =
  | {
    type: 'centered'
  }
  | {
    type: 'free'
  }
  | {
    type: 'dimension'
    distance: number
    flip?: boolean
  }
  | {
    type: 'percent'
    percent: number
  }

/** What a wrapped sketch does to the face it is wrapped onto. */
export type WrapMode = 'emboss' | 'deboss' | 'scribe'

/** The result of every tool call (MCP `structuredContent`, `draft.apply`). */
export type Envelope = {
  /**
   * True only if the call succeeded, introduced no feature error and every
   * added or changed material feature changed the part.
   */
  ok: boolean
  /** Document revision after the call. */
  revision: number
  /** Document identity; it changes on new/open and core restart. */
  generation: string
  /** Features this call added, changed or removed. */
  changed: Changed[]
  created: Created
  /** Feature IDs removed by this call. */
  deleted: number[]
  /** Feature errors this call introduced or left on a feature it changed. */
  feature_errors: Record<string, string>
  /** Errors the part already had before the call, unchanged by it. */
  existing_errors: Record<string, string>
  warnings: Warning[]
  /** Suggested next steps. */
  next: string[]
  /** The tool's own result, trimmed unless `detail` is `full`. */
  result: unknown
  /** Assistant draft the call ran in. */
  draft?: string | null
  error?: ToolError | null
  /** The active configuration after a change. */
  measurements?: Measurements | null
}

/** Arguments of each catalog tool, by tool name. */
export interface ToolArgs {
  /** Protocol, scene and part-file versions and the capabilities this core implements. Check it before relying on a feature type. */
  core_info: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** The feature tree with each feature's error, units, material, bodies, variables, equations, registered parameters (stable keys such as f2.end1.depth) and configurations. Read it before editing. */
  part_info: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** The complete authored definition of one feature, including sketch geometry and relations. Read it before update_feature, which replaces the whole definition. */
  get_feature: {
    /** Feature ID from `part_info` `features`. */
    id: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Faces and edges of the visible model with stable refs, surface or curve type, size, centroid, normal and endpoints (mm). Use the refs in fillet, chamfer, shell, draft, sketch-on-face and up-to-surface features. */
  topology: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Points, curves, relations and definition status (under, fully or over defined) of one sketch. Use it to find entity IDs before adding relations. */
  get_sketch: {
    /** Feature ID from `part_info` `features`. */
    id: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Solve or drag a supplied spatial sketch without changing the document. Returns sketch and solver DOF/conflict report. Commit the returned sketch with add_feature/update_feature type sketch3d. Failed solves preserve the supplied geometry. */
  solve_spatial_sketch: {
    sketch: Sketch3D
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    drag?: SpatialDrag | null
  }
  /** Lengths, areas, radii, distances and angles of face, edge or vertex refs in the visible model. Options: distances to arc centres or far sides, projection onto a plane, and dX/dY/dZ and coordinates in a coordinate system. Results are mm and radians. */
  measure: {
    /** One to four face, edge or vertex refs. */
    refs: Ref[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    options?: MeasureOptions
  }
  /** Volume (mm³), surface area (mm²), mass (kg), centre of mass and inertia (kg·mm²) of the active configuration, each body with its own material and any override applied. Optionally in a coordinate system (`frame`), for chosen bodies, or without hidden bodies. Returns per-body masses, products and principal moments too. */
  mass_properties: {
    /** Only these bodies; every solid when empty. */
    bodies?: string[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Coordinate system the results are given in. */
    frame?: Ref | null
    /** Count hidden bodies. */
    include_hidden?: boolean
  }
  /** Area, centroid and second moments (mm⁴) of planar faces, a sketch's closed regions, or the cut a plane makes through the solids. Never changes the part. */
  section_properties: {
    target: SectionTarget
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Coordinate system for the centroid and in-plane axes. */
    frame?: Ref | null
  }
  /** Watch a mass property, a measurement or a dimension after every rebuild, with an optional limit that raises an alert. Readings appear in part_info `sensors`. */
  add_sensor: {
    /** What to watch. */
    sensor: SensorKind
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    limit?: SensorLimit | null
    name?: string | null
  }
  /** Rename, enable or disable a sensor, or change its limit (null removes it). */
  update_sensor: {
    id: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    enabled?: boolean | null
    /** Replaces the limit; `null` removes it. */
    limit?: SensorLimit | null
    name?: string | null
  }
  /** Delete a sensor. */
  delete_sensor: {
    id: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Type in mass (kg), centre of mass (mm) or inertia about it (kg·mm²) in place of the computed values, for parts modelled as simple shapes; assemblies use them. null goes back to computed values. */
  mass_override: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** The typed values; `null` uses computed mass properties again. */
    value?: MassOverride | null
  }
  /** Give one body its own material, over the part's; null clears it. Mass properties use it. */
  set_body_material: {
    body: string
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** `null` uses the part's material. */
    material?: Material | null
  }
  /** Check bodies for invalid faces and edges, short edges, gaps (edge and vertex tolerances) and open edges, and find the tightest radius of curvature. Use it on imported parts before modelling on them. */
  check_geometry: {
    /** Bodies to check; all when empty. */
    bodies?: string[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Edge or vertex tolerances above this are gaps, mm. */
    gap?: number
    /** Report the tightest radius of curvature. */
    min_radius?: boolean
    /** Edges shorter than this are reported, mm. */
    short_edge?: number
  }
  /** Find problem areas: small edges and faces, sliver faces, knife edges and vertices, and faces or edges with internal discontinuities. Lengths mm, areas mm², angle radians. */
  geometry_analysis: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Faces or edges meeting at less than this are knife-like, radians. */
    knife_angle?: number
    /** Faces narrower than this are slivers, mm. */
    sliver_width?: number
    /** mm. */
    small_edge?: number
    /** mm². */
    small_face?: number
  }
  /** Feature counts, body and topology counts, and each feature's rebuild time with its share of the total (performance evaluation). With rebuild: true every feature is rebuilt first so the times are fresh. */
  statistics: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Rebuild every feature first, to time each one. */
    rebuild?: boolean
  }
  /** Recognise manufacturing features from the geometry (holes with counterbores and countersinks, slots, pockets, bosses, widths, notches, planes, chamfers, fillets and patterns) and keep them in the part's PMI. Features keep their IDs when recognised again; `new` lists ones just found. */
  pmi_recognize: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Which features to look for; the document's settings when omitted. */
    recognition?: Recognition | null
  }
  /** The part's PMI: features with their faces and measured sizes, annotations with display text, nominal values and placement, annotation views, and which annotations dangle. */
  pmi_state: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Add a 3D annotation: a size, location or angle dimension with a tolerance, a datum, datum target, feature control frame, note, surface finish or weld symbol. Targets are PMI features (from pmi_state) or faces and edges. View 1 front, 2 top, 3 right, 4 isometric, or omit to face the viewer. */
  add_pmi_annotation: {
    annotation: AnnotationKind3d
    /** Text position, model mm; placed automatically when omitted. */
    at?: [number, number, number] | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * Annotation view: 1 front, 2 top, 3 right, 4 isometric, or a custom
     * view's ID; omitted for an unassigned annotation that faces the viewer.
     */
    view?: number | null
  }
  /** Change an annotation's content, view (0 unassigned), position, visibility or flip. */
  update_pmi_annotation: {
    id: number
    /** Replaces the annotation's content. */
    annotation?: AnnotationKind3d | null
    at?: [number, number, number] | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    flipped?: boolean | null
    hidden?: boolean | null
    /** Moves it to another annotation view (`0` for unassigned). */
    view?: number | null
  }
  /** Delete annotations, PMI features (with the annotations on them) or custom annotation views by ID. */
  delete_pmi: {
    /** Annotation, feature or custom view IDs. */
    ids: number[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Define a manufacturing feature by hand from faces, for geometry recognition doesn't find. Recognition keeps it. */
  add_pmi_feature: {
    feature: PmiFeatureKind
    /** The feature's faces. */
    faces: Ref[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    name?: string | null
  }
  /** Capture a 3D view for model-based definition: camera, display style, configuration, hidden bodies, section and the annotations shown (an annotation view's, or listed IDs). 3D views go into 3D PDFs and STEP AP242 as saved views. Works in parts and assemblies; never rebuilds. */
  add_3d_view: {
    /** The camera: from the viewport when the user captures a view. */
    pose: CameraPose
    annotation_view?: number | null
    /**
     * Annotation IDs shown. Leave empty and set `annotation_view` to show
     * that annotation view's annotations as they change.
     */
    annotations?: number[]
    /** Configuration shown; the active one when omitted. */
    configuration?: number | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Bodies hidden in it, in a part. */
    hidden?: string[]
    /** Components hidden in it, in an assembly: instance keys from the top. */
    hidden_components?: string[][]
    /** Defaults to "3D View N". */
    name?: string | null
    /** Offered when publishing a 3D PDF. */
    publish?: boolean | null
    section?: SectionView | null
    style?: ModelDisplayStyle
    /** PNG thumbnail, base64, for the 3D Views tab. */
    thumbnail?: string | null
  }
  /** Change a 3D view: rename it, recapture its camera, or change what it shows. Omitted fields stay; null clears the section, configuration or annotation view. */
  update_3d_view: {
    id: number
    annotation_view?: number | null
    annotations?: number[] | null
    configuration?: number | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    hidden?: string[] | null
    hidden_components?: string[][] | null
    name?: string | null
    pose?: CameraPose | null
    publish?: boolean | null
    section?: SectionView | null
    style?: ModelDisplayStyle | null
    thumbnail?: string | null
  }
  /** Delete 3D views by ID. */
  delete_3d_views: {
    ids: number[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Put 3D views in a new order, listing every view's ID once. The order is the 3D Views tab's and a 3D PDF's. */
  reorder_3d_views: {
    /** Every 3D view's ID, in the new order. */
    ids: number[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Give faces, features, bodies or the whole part a colour and finish, by library name or as a complete appearance (sRGB colour 0-1, metalness, roughness, opacity, texture and mapping). A face shows its own, else its feature's, body's, part's, then the material's. In an assembly, give components instead: an override beats the part's own look. Never rebuilds. */
  assign_appearance: {
    /** Or a complete appearance; omitted properties take their defaults. */
    appearance?: Appearance | null
    /**
     * In an assembly: component keys from the top, such as ["3"] or
     * ["4", "1"] inside subassembly 4.
     */
    components?: string[][]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** A library appearance by name. */
    library?: string | null
    /** In a part: faces, features, bodies or the whole part. */
    targets?: AppearanceTarget[]
  }
  /** Remove the appearance assigned to faces, features, bodies, the part or an assembly's components (all: every one), so what is beneath shows. */
  clear_appearance: {
    /** Remove every assignment (or component override). */
    all?: boolean
    /** In an assembly: component keys from the top. */
    components?: string[][]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    targets?: AppearanceTarget[]
  }
  /** The part's appearance assignments (missing: true when the target is gone), decals and stored textures; in an assembly, its component overrides. */
  list_appearances: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** The built-in appearances by category, and the built-in texture names. */
  appearance_library: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Store a PNG or JPEG image in the document for appearances and decals. Returns texture.id; use it as {type: stored, id}. */
  add_texture: {
    /** Or the file's contents, base64. */
    data?: string | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Defaults to the file's name. */
    name?: string | null
    /** A PNG or JPEG file, 8 MB and 67 million pixels at most. */
    path?: string | null
  }
  /** An image file (mime, and base64 data with detail: full): a stored texture, or a built-in one's color, normal or bump map. */
  get_texture: {
    texture: TextureRef
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Which image of a built-in texture. Stored textures have only one. */
    map?: TextureMap
  }
  /** Put an image on faces, over their appearance, once. Without a mapping it is centred on the first face, sized to fit and wrapped around cylinders; a mapping's kind is projection (shown only on the side facing it), cylindrical or spherical. The mask hides the image's transparent pixels or a colour. Returns created, the decal's ID. */
  add_decal: {
    image: TextureRef
    faces: Ref[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * Placement: `kind` projection, cylindrical or spherical; the image is
     * centred on `origin` and `size` is its width and height, mm. When
     * omitted it is centred on the first face, sized to fit and wrapped
     * around cylinders.
     */
    mapping?: TextureMapping | null
    mask?: DecalMask
    /** Defaults to "Decal N". */
    name?: string | null
    /** Defaults to 1, opaque. */
    opacity?: number | null
  }
  /** Change a decal's image, mask, faces, placement, opacity or visibility. Omitted fields stay; mapping is replaced whole. */
  update_decal: {
    id: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    faces?: Ref[] | null
    hidden?: boolean | null
    image?: TextureRef | null
    mapping?: TextureMapping | null
    mask?: DecalMask | null
    name?: string | null
    opacity?: number | null
  }
  /** Delete decals by ID. */
  delete_decals: {
    ids: number[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Put decals in a new order, listing every decal's ID once. Later ones are drawn on top. */
  reorder_decals: {
    ids: number[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Every display setting of the open part or assembly: scene, lights in use, cameras, named views, 3D views, snapshots, walks, section view, hidden types, tangent edges, body or component styles, render settings, viewports and model break. Read it before changing one. */
  get_display: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Include the PNG thumbnails of 3D views and snapshots. */
    thumbnails?: boolean
  }
  /** The built-in scenes, the environment names a scene can light the model with, and the default lights. */
  scene_library: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Set the scene: background, environment lighting and floor. Give a built-in scene's name, a whole scene, or `scene: null` for the app's own background. An image background uses a stored or built-in texture. Never rebuilds. */
  set_scene: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** A built-in scene's name, from `display.scene.library`. */
    library?: string | null
    /** The whole scene, or null to go back to the app's own background. */
    scene?: Scene | null
  }
  /** Add an ambient, directional, point, spot or sun light. `display` and `render` switch it on in the viewport and in renders. A sun light takes a place (degrees), local time and UTC offset; model up is +Y and north is -Z. Returns its ID as `created`. The first change keeps the three default lights as the document's own. */
  add_light: {
    kind: LightKind
    /** Red, green and blue, 0–1; white when omitted. */
    color?: [number, number, number] | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** On in the viewport; on when omitted. */
    display?: boolean | null
    /** 1 when omitted. */
    intensity?: number | null
    /** Defaults to the light's type and a number. */
    name?: string | null
    /** On in renders; on when omitted. */
    render?: boolean | null
    shadows?: boolean | null
  }
  /** Change a light: name, type and placement, colour, intensity, shadows, or where it is on. Omitted fields stay. IDs are in get_display `lights`. */
  update_light: {
    id: number
    color?: [number, number, number] | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    display?: boolean | null
    intensity?: number | null
    /** Replaces the type with its position, direction or place. */
    kind?: LightKind | null
    name?: string | null
    render?: boolean | null
    shadows?: boolean | null
  }
  /** Delete lights by ID. The default lights can be deleted too. */
  delete_lights: {
    ids: number[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Add a camera with a position, target, up direction, field of view (radians) and roll, to view or render through. Returns its ID as `created`. */
  add_camera: {
    pose: CameraPose
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Locked cameras can't be moved. */
    locked?: boolean
    /** Defaults to "Camera N". */
    name?: string | null
    /** Roll about the line of sight, radians. */
    roll?: number
  }
  /** Move, roll, rename, lock or unlock a camera. A locked camera only moves in a call that sets `locked: false`. */
  update_camera: {
    id: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    locked?: boolean | null
    name?: string | null
    pose?: CameraPose | null
    roll?: number | null
  }
  /** Delete cameras by ID. Renders through a deleted camera go back to the current view. */
  delete_cameras: {
    ids: number[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Save an orientation, with an optional section view, under a name not in use, for the orientation dialog. */
  add_named_view: {
    /** Must not be taken by another named view. */
    name: string
    pose: CameraPose
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    section?: SectionView | null
  }
  /** Rename a named view, or replace its orientation or section (null removes the section). */
  update_named_view: {
    /** The view to change. */
    name: string
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    new_name?: string | null
    pose?: CameraPose | null
    /** null removes the section. */
    section?: SectionView | null
  }
  /** Delete named views. */
  delete_named_views: {
    names: string[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Save a display state: orientation, display style, hidden bodies and section view. Returns its ID as `created`. For model-based definition use add_3d_view. */
  add_snapshot: {
    pose: CameraPose
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Bodies hidden in it, in a part. */
    hidden?: string[]
    /** Components hidden in it, in an assembly: instance keys from the top. */
    hidden_components?: string[][]
    /** Defaults to "Snapshot N". */
    name?: string | null
    section?: SectionView | null
    style?: ModelDisplayStyle
    /** PNG thumbnail, base64. */
    thumbnail?: string | null
  }
  /** Rename a snapshot or replace what it shows. Omitted fields stay; null removes the section. */
  update_snapshot: {
    id: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    hidden?: string[] | null
    hidden_components?: string[][] | null
    name?: string | null
    pose?: CameraPose | null
    /** null removes the section. */
    section?: SectionView | null
    style?: ModelDisplayStyle | null
    thumbnail?: string | null
  }
  /** Delete snapshots by ID. */
  delete_snapshots: {
    ids: number[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Save a walk-through path: camera poses at increasing times in seconds, played back in the viewport. */
  add_walk: {
    /** At least two, in increasing time order. */
    keys: WalkKey[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Must not be taken by another walk; defaults to "Walk N". */
    name?: string | null
  }
  /** Rename a walk or replace its poses. */
  update_walk: {
    /** The walk to change. */
    name: string
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    keys?: WalkKey[] | null
    new_name?: string | null
  }
  /** Delete walks by name. */
  delete_walks: {
    names: string[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Cut the displayed model open with up to three planes (a plane or planar face reference, or an origin and normal, each with offset, rotations and flip) or a box zone. A plane hides what its normal points at (a face's normal points out of the material); `flip` hides the other side. What is behind every plane stays. Display only: the model keeps its geometry. `exclude` leaves a part's bodies uncut; in an assembly use `exclude_components`, and `component` with a reference inside a component. References, bodies and components must exist. */
  set_section_view: {
    section: SectionView
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** The world planes a section view cuts with, after references, offsets, rotations and flips: origin, x_dir, normal (toward the hidden side) and `clip`, the plane equation [a, b, c, d] that is positive for what stays. A zone gives its six sides. Uses the document's section view unless `section` is given. */
  section_planes: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** The section to resolve; the document's section view when omitted. */
    section?: SectionView | null
  }
  /** Cut the solids with a section view and measure the cut: each cut face with its body (and component), plane, area, perimeter, centroid, second moments, principal moments and axes, and the same totals per plane under `planes`. Hidden and excluded bodies are left out; `uncapped` lists surface and mesh bodies it crosses. Uses the document's section view unless `section` is given. The model keeps its geometry. */
  section_geometry: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * Coordinate system for the centroids and in-plane axes; the world when
     * omitted.
     */
    frame?: Ref | null
    /** The section to cut; the document's section view when omitted. */
    section?: SectionView | null
  }
  /** Stop showing the section view. */
  clear_section_view: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Change display options: which entity types are hidden (or `all`), tangent edges (visible, phantom, removed), the display style (shaded, with edges, hidden lines removed or visible, wireframe), realistic or cartoon display, perspective, and the viewport layout. Omitted options stay. */
  set_display_options: {
    /** Banded shading with outlines. Turning it on turns realistic off. */
    cartoon?: boolean | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    hidden_types?: HiddenTypesPatch | null
    /** Perspective instead of orthographic projection. */
    perspective?: boolean | null
    /** Shadows and ambient occlusion. Turning it on turns cartoon off. */
    realistic?: boolean | null
    /**
     * How the model is drawn; bodies and components with a style of their own
     * keep it. null leaves it to the client again.
     */
    style?: ModelDisplayStyle | null
    tangent_edges?: ModelTangentEdges | null
    viewports?: Viewports | null
  }
  /** Show a long model with the band between two parallel planes hidden and the rest closed up to a gap. `start` and `end` are mm along `normal` from the origin. null removes it. Display only. */
  set_model_break: {
    /** The break, or null to remove it. */
    model_break: ModelBreak | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Redefine the front view; the other standard views follow it. null goes back to the model's own axes. */
  set_front_view: {
    /**
     * The orientation that becomes the front view, or null for the model's
     * own axes.
     */
    pose: CameraPose | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Give bodies of a part their own display style, over the view's; null follows the view again. */
  set_body_style: {
    bodies: string[]
    /** null follows the view's style again. */
    style: ModelDisplayStyle | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Give a component of an assembly its own display style, over the view's; null follows the view again. A subassembly's style applies to its components without one. */
  set_component_style: {
    /** Instance keys from the top, as in the component tree's `key`. */
    component: string[]
    /** null follows the view's style again. */
    style: ModelDisplayStyle | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Change the render settings the desktop renders with: size, samples, time limit, denoise, bounces, DPI, camera and format (png, jpeg, tiff, bmp). Omitted settings stay. The core stores them; only the desktop produces images. */
  set_render: {
    /** Light bounces, 1 to 64. */
    bounces?: number | null
    /** Camera ID to render through; null for the current view. */
    camera?: number | null
    denoise?: boolean | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    dpi?: number | null
    /** `png`, `jpeg`, `tiff` or `bmp`. */
    format?: string | null
    /** Pixels. */
    height?: number | null
    /** Path-tracing samples per pixel. */
    samples?: number | null
    /** Seconds, 0 for no limit. */
    time_limit?: number | null
    /** Pixels. */
    width?: number | null
  }
  /** Where the sun is at a place and local time: elevation and azimuth (clockwise from north) in radians, and the direction toward it in model axes (+Y up, -Z north, +X east), null below the horizon. */
  sun_position: {
    /** Degrees, north positive. */
    latitude: number
    /** Degrees, east positive. */
    longitude: number
    /** Local date and time, `YYYY-MM-DDTHH:MM`. */
    time: string
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Hours from UTC, daylight saving included. */
    utc_offset?: number
  }
  /** The sun through one day at a place, for solar access studies: samples every `step` minutes, sunrise, sunset and minutes of daylight. */
  sun_path: {
    /** Degrees, north positive. */
    latitude: number
    /** Degrees, east positive. */
    longitude: number
    /** Local date, `YYYY-MM-DD`. */
    date: string
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** First sample's local time, `HH:MM`; midnight when omitted. */
    from?: string | null
    /** Minutes between samples, 1 to 240; 30 when omitted. */
    step?: number | null
    /** Samples stop at this local time, `HH:MM`; 23:59 when omitted. */
    to?: string | null
    /** Hours from UTC, daylight saving included. */
    utc_offset?: number
  }
  /** Publish the open part or assembly as a 3D PDF: the model with its appearances, its PMI as 3D markup and one named view per 3D view (those marked for publishing, or front, top and isometric when there are none), laid out by a template with view buttons, the BOM, notes, properties and title fields. Optionally attaches the model as STEP AP242. Readers without 3D show a picture of the opening view. `skipped` lists what the PDF can't carry. */
  publish_3d_pdf: {
    /** The `.pdf` file to write. */
    path: string
    /** Attach the model as a STEP AP242 file with its PMI. */
    attach_step?: boolean
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Notes, one paragraph each. */
    notes?: string[]
    /**
     * A picture of the opening view (PNG or JPEG, base64) for readers that
     * don't show 3D; a drawn one is made when omitted.
     */
    poster?: string | null
    /**
     * A built-in template's name ("Model and BOM", "Model, views and
     * notes") or a `.oft3d` file; the first built-in when omitted.
     */
    template?: string | null
    /** A template given in full, as the template editor holds it, instead. */
    template_data?: Template3d | null
    /** Document title; the file name when omitted. */
    title?: string | null
    /**
     * 3D view IDs in page order; the views marked for publishing when
     * omitted, or front, top and isometric when there are none.
     */
    views?: number[] | null
  }
  /** The built-in 3D PDF templates with their regions (model, view buttons, BOM, notes, properties, images, text with $PRP:"Name", $TITLE, $FILENAME, $DATE, $MATERIAL and $MASS fields). */
  pdf_templates: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Read a 3D PDF template (.oft3d). */
  read_pdf_template: {
    /** A `.oft3d` file. */
    path: string
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Write a 3D PDF template (.oft3d). Region rectangles are sheet mm from the bottom-left corner; a template has exactly one model region. */
  save_pdf_template: {
    /** Where to write the `.oft3d` file. */
    path: string
    template: Template3d
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Tolerance the whole part in one go: pick datums (the largest square planes, or a turned part's axis and end face), then size, locate and form every recognised feature, with geometric tolerances or plus/minus dimensions from the general tolerance. Recognises features first if none are. `replace` removes what an earlier run added. */
  auto_tolerance: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Only these features; every recognised one when empty. */
    features?: number[]
    part_type?: PartType
    /** Datum features; chosen automatically when omitted. */
    primary?: PmiTarget | null
    /** Remove annotations an earlier scheme made on the same features. */
    replace?: boolean
    secondary?: PmiTarget | null
    tertiary?: PmiTarget | null
    tolerance_type?: ToleranceType
  }
  /** Whether each PMI feature is fully, under or over constrained by its tolerances: size, location to datums and, for datums, form. Lists what is missing and what is redundant. */
  tolerance_status: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Set the tolerancing standard (ASME or ISO), general tolerance (ISO 2768 class or block tolerances), recognition options and annotation text height. */
  pmi_settings: {
    settings: PmiSettings
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Add a custom annotation view: a plane annotations lie in, by its normal toward the viewer and its up direction. */
  add_annotation_view: {
    name: string
    /** Normal toward the viewer. */
    normal: [number, number, number]
    /** Up on screen. */
    up: [number, number, number]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** The plane or face it follows. */
    plane?: Ref | null
  }
  /** Rename a custom annotation view, turn it (normal and up together) or change the plane it follows (null to stop following one). A view on a plane or planar face turns with it when the model changes. Delete views with delete_pmi. */
  update_annotation_view: {
    /** A custom annotation view's ID; the standard ones can't change. */
    id: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    name?: string | null
    /** New normal toward the viewer and up on screen, given together. */
    normal?: [number, number, number] | null
    /** The plane or face it follows; `null` stops following one. */
    plane?: Ref | null
    up?: [number, number, number] | null
  }
  /** Compare the open part with another .ofp: changed custom properties, material and units; added, deleted and modified features; volume, area and face counts with the volume only in each; and `pmi`: annotations added, removed or changed from the other part to this one, with the values that changed (matched by the faces they control). */
  compare_parts: {
    /** The other `.ofp` file. */
    path: string
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Create an empty sketch on a standard plane, a reference plane or a planar face, and start editing it. Returns the sketch ID as `id`. Add geometry with edit_sketch, then close_sketch. */
  new_sketch: {
    plane: SketchPlane
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Apply one edit to a sketch: add geometry, relations or dimensions, change a value, or delete. Returns the solved sketch, its definition status and the new entity IDs in `created`. Coordinates are sketch-plane mm. */
  edit_sketch: {
    /** Sketch feature ID. */
    id: number
    op: SketchOp
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Finish editing the open sketch. Close it before adding the feature that uses it. This does not commit the assistant's draft. */
  close_sketch: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Add a feature after the last one and rebuild. Returns its ID as `id`. Check `features[].error` in the result: a geometry failure is stored on the feature, not raised. A cut sketched on a face needs `reverse: true` to go into the material. */
  add_feature: {
    feature: Feature
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * Parameter path within this feature (such as `end1.depth`) to a formula,
     * stored as an equation on the new feature; null removes one.
     */
    formulas?: Record<string, string | null>
    /** Tree label; omitted uses a default such as `Boss-Extrude2`. */
    name?: string | null
  }
  /** Replace one feature's complete definition (same shape as add_feature) and rebuild from it. Read get_feature first and keep fields you are not changing. For one dimension, set_parameter is simpler. */
  update_feature: {
    id: number
    /** The complete replacement definition, same shape as `add_feature`. */
    feature: Feature
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * Parameter path within this feature to a formula; null removes that
     * parameter's equation. Paths left out keep their equations.
     */
    formulas?: Record<string, string | null>
  }
  /** Delete features and every feature that depends on them. Returns the deleted IDs as `deleted`. Do not delete existing work to fix an error unless the user asked. */
  delete_features: {
    ids: number[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Set one base parameter by its stable key from part_info `parameters`, in mm or radians. Removes that parameter's base equation; configuration overrides still apply. To change one configuration only, use update_configuration. */
  set_parameter: {
    /** Stable key from `part_info` `parameters`, such as `f2.end1.depth`. */
    key: string
    /** Core units: mm for lengths, radians for angles. */
    value: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Replace shared base variables and equations, or the selected configuration's overrides. Optional parameters atomically set numeric values; omitted configuration edits the base, and removing variant entries resets them to base. Formulas use + - * /, min, max, abs, sqrt, sin, cos, tan, pi and units mm, cm, m, in, ft, deg, rad; lengths need units. Check part_info `equation_values` and feature errors afterwards. */
  set_equations: {
    /** Every global variable: name to formula, such as `"8mm"` or `"width / 2"`. */
    variables: Record<string, string>
    /** Parameter key to formula; null disables the inherited equation in a variant. */
    equations: Record<string, string | null>
    /**
     * Omitted edits shared base values; otherwise replaces this configuration's
     * variable/equation/numeric overrides. Removing an override restores the base.
     */
    configuration?: number | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * Numeric parameter values in mm/radians. Base edits update only these keys;
     * configuration edits replace that configuration's numeric override map.
     */
    parameters?: Record<string, number>
    /** Reject a stale preview or commit if the document changed while editing. */
    revision?: number | null
  }
  /** Where a reference is now: `point` for a vertex or reference point, `plane` (origin and normal) for a plane or planar face. Values are mm. */
  locate_reference: {
    /** A vertex, reference point, plane or planar face. */
    reference: Ref
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Evaluate a formula with the part's variables and parameters (active configuration) without changing anything. Returns `value` with its value and unit powers. */
  evaluate_formula: {
    /** A formula such as `width / 2 + 1mm`. */
    expression: string
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Create a configuration and make it active. It inherits base values unless copy_from names a configuration to duplicate. Read its ID from part_info `configurations.items`. */
  create_configuration: {
    name: string
    /** Configuration to duplicate; omitted inherits base values. */
    copy_from?: number | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Replace one configuration's overrides, keeping its ID: parameter values (mm, radians), equations, variables, suppressed features and material. Features themselves are shared by every configuration. */
  update_configuration: {
    /** The complete configuration. Omitted maps and `material` are reset. */
    configuration: Configuration
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Reject an edit based on an older document revision. */
    revision?: number | null
  }
  /** Make a configuration active, end any feature edit and rebuild the part with its overrides. */
  activate_configuration: {
    /** Configuration ID from `part_info` `configurations.items`. */
    id: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Delete a configuration. At least one must remain. */
  delete_configuration: {
    /** Configuration ID from `part_info` `configurations.items`. */
    id: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Rename, hide or show a body by its stable ID from part_info `bodies`. Hidden bodies still count for mass and export. */
  body_display: {
    /** Body ID from `part_info` `bodies`. */
    id: string
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    hidden?: boolean | null
    name?: string | null
  }
  /** Set the base material by library name, a custom name with density in kg/m³, or a complete material with properties. Omit all to clear it. */
  set_material: {
    /** kg/m³, for a custom material. */
    density?: number | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * A complete material with its properties, as from a custom library;
     * takes the place of `name` and `density`.
     */
    material?: Material | null
    /**
     * Library name such as `Aluminum 6061`, or a custom name with `density`.
     * Omitted clears the material.
     */
    name?: string | null
  }
  /** The built-in materials with density, mechanical and thermal properties, linked appearance and hatch, plus custom libraries (.ofmat) from the given paths. */
  list_materials: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Custom library files (`.ofmat`) to include. */
    libraries?: string[]
  }
  /** Write a custom material library (.ofmat) that list_materials can read. */
  save_material_library: {
    path: string
    name: string
    materials: Material[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Replace the open part with an empty one. Lengths are mm and angles radians. */
  new_part: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Open an .ofp part file, replacing the open part. */
  open_part: {
    path: string
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Save the part as an .ofp file. */
  save_part: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Omitted saves to the path the part was opened from. */
    path?: string | null
  }
  /** Export a configuration (default: active) to STEP, IGES, STL, glTF (.gltf, .glb), OBJ or 3MF, by extension. Fails while active features have errors. Hidden bodies are included. STEP carries PMI and 3D views (`pmi.skipped` lists the rest). STEP and IGES carry face colours; glTF (metres) appearances, textures, decals and cameras; OBJ the same without cameras, with files beside it (`files`); 3MF a colour per face. `skipped` lists what was left out and why. A part's .dxf is its sheet metal flat patterns (layers CUT, BEND_UP, BEND_DOWN, FORM, BEND_NOTES). A drawing exports every sheet to .pdf or .dxf. */
  export: {
    /**
     * `.step`, `.stp`, `.iges`, `.igs`, `.stl`, `.gltf`, `.glb`, `.obj` or
     * `.3mf`; the extension picks the format. `.dxf` writes the flat patterns of the part's sheet metal bodies.
     */
    path: string
    /** Flat pattern DXF: write bend notes (`UP 90° R1`) beside the bend lines. */
    bend_notes?: boolean
    /**
     * Flat pattern DXF: the sheet metal bodies to write (IDs from part_info
     * `bodies`); omitted writes every sheet metal body.
     */
    bodies?: string[] | null
    /** Configuration ID; omitted exports the active configuration. */
    configuration?: number | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Flat pattern DXF version. */
    dxf_version?: DxfVersion | null
    /**
     * Flat pattern DXF: one file per body (`name-Body 1.dxf`, ...) instead of
     * all side by side in one.
     */
    per_body?: boolean
    /**
     * STEP: write the part's PMI as semantic AP242 PMI with its
     * presentation. Annotations STEP can't carry are listed in `pmi.skipped`.
     */
    pmi?: boolean
  }
  /** The weldment cut list: items of identical bodies (members by profile, length and end angles; sheet metal by blank; other bodies by shape) with quantity, folder and properties (DESCRIPTION, LENGTH, ANGLE1/2 in degrees, MASS kg, BLANK LENGTH/WIDTH, bounding sizes), the settings, and the weld folder (beads, total length mm, total mass kg). */
  cut_list: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Replace the cut list settings: manual groups (lists of body IDs), excluded bodies, property overrides keyed by an item's first body, sub-weldment folders, separate (no automatic grouping) and sort (default or profile). */
  set_cut_list: {
    /**
     * The whole settings object: manual groups, exclusions, overrides,
     * sub-weldments, separate and sort.
     */
    settings: CutListSettings
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Structural member profiles: families (ISO IPE, HEA, UPN, angles, SHS/RHS, CHS; ANSI W, C, L, HSS, pipe) with their sizes; with family and size, that section's outline (mm, centered on its bounding box), area, centroid and second moments. */
  weldment_profiles: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** With `size`: that profile's outline and section properties. */
    family?: Family | null
    size?: string | null
  }
  /** Gauge tables for sheet metal parameters' `gauge`: the built-in table names, and with `table` its gauges (name, thickness mm, allowed inside radii mm, K-factor). */
  sheet_metal_gauges: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * A built-in table (`steel`, `stainless`, `aluminum`) or a CSV path;
     * omitted lists the built-in tables only.
     */
    table?: string | null
  }
  /** Sheet metal bodies: parameters, bends (radians, mm) and cut list properties (flat bounding box, cutting lengths, cut-outs, bend count, gauge). With outline, each flat pattern's loops, bend lines and form marks in flat mm. */
  sheet_metal_info: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * Include each flat pattern's outline, bend lines and form marks in
     * flat millimetres.
     */
    outline?: boolean
  }
  /** Set part custom properties used by BOMs and drawing title blocks ($PRP:"PartNo"); values may link to {mass}, {material}, {volume}, {param:KEY} or, for sheet metal, {flat_length}, {flat_width}, {thickness}, {bends}, {cutouts}, {outer_cut}, {inner_cut} and {gauge}. Null removes one. */
  set_part_properties: {
    /**
     * Part custom properties for BOMs and title blocks (`PartNo`,
     * `Description`, ...); values may link to `{mass}`, `{material}` or
     * `{param:f2.end1.depth}`. Null removes one.
     */
    properties: Record<string, Property | null>
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Choose whether a part dimension (parameter key from part_info) is imported into drawings by insert_model_items, and the name shown under it. */
  set_dimension_display: {
    /**
     * Parameter key from part_info, such as `f2.end1.depth` or
     * `f1.dimension.4`.
     */
    key: string
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Name shown under the value in drawings; null removes it. */
    name?: string | null
    /** Import it into drawings with model items. */
    show?: boolean | null
  }
  /** Import a STEP or IGES file, an STL, OBJ, OFF, PLY, 3MF or AMF mesh, or an XYZ/TXT/ASC point cloud as a new body feature. Open shells become surface bodies; meshes become graphics bodies unless `mesh.mode` asks for a surface or solid. A STEP file's semantic PMI becomes annotations on the imported faces (features are recognised first) and its saved views become 3D views; `pmi_import` reports what came in and what didn't. STEP and IGES colours become appearances of the bodies, and of the faces that differ from their body; `color_import` counts them. */
  import: {
    path: string
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * For meshes and point clouds: graphics body, surface or solid, the
     * units scale and the facet limit.
     */
    mesh?: MeshImport | null
    /**
     * STEP: bring in the file's semantic PMI (dimensions, tolerances,
     * datums) as annotations on the imported faces.
     */
    pmi?: boolean
  }
  /** Analyse the part without changing it: draft or undercut against a pull direction, mesh deviation, projected area, body comparison, curvature, wall thickness (thin or thick regions with areas), the angle between faces along edges, curvature combs, symmetry about a plane, or a draft angle field. Per-face results carry refs; field results are per-vertex values on a tessellation with min and max. */
  analysis: {
    analysis: Analysis
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Save bodies of the saved part as new part files in a folder, linked to it and named after the bodies, optionally with an assembly placing them. */
  save_bodies: {
    /** The folder the new part files go in, one per body, named after it. */
    folder: string
    bodies: string[]
    /** Also write an assembly of this name placing the new parts. */
    assembly?: string | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Write a new, opposite-hand part linked to the saved part, mirrored in a plane (the right plane by default). */
  mirror_part: {
    /** The new, opposite-hand `.ofp` file. */
    path: string
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** The plane to mirror in; defaults to the right plane. */
    plane?: Ref | null
  }
  /** Undo the last change. */
  undo: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Replace the open document with an empty assembly. Insert parts with insert_component; the first one is fixed at the origin. */
  new_assembly: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** The open assembly: components (keys, files, fixed, remaining DOF, errors, children), mates (IDs, types, errors), patterns, mirrors, configurations, explode steps and solve diagnostics. */
  assembly_info: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Faces and edges of one component in assembly coordinates, each with the component `ref` that add_mate and measure take. */
  component_topology: {
    /** Component key path from `assembly_info` `components`, such as `["2"]`. */
    component: string[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Insert an .ofp part or .ofa subassembly. Returns its key as `key`. Transform rotation is a unit quaternion [x, y, z, w]. */
  insert_component: {
    /** `.ofp` part or `.ofa` assembly file. */
    path: string
    /** Part configuration ID; omitted uses the file's active configuration. */
    configuration?: number | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Placement; omitted puts the component at the origin. */
    transform?: Transform | null
  }
  /** Standard hardware kinds with their sizes and preferred lengths (mm). */
  hardware_catalog: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Generate (or reuse) a standard screw, bolt, nut, washer or pin from hardware_catalog and insert it. Its axis is Z, its bearing face on Z = 0, the head toward +Z. */
  insert_hardware: {
    hardware: HardwareSpec
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * Library folder; omitted uses `OPENFORGE_HARDWARE_DIR` or
     * `~/OpenForge/Hardware`.
     */
    folder?: string | null
    transform?: Transform | null
  }
  /** Rename, fix or float, hide, suppress, exclude from BOM, make a subassembly flexible, pick a part configuration or set the transform of a top-level component. */
  update_component: {
    /** Top-level component key. */
    key: string
    /**
     * Part configuration ID in the active assembly configuration; null
     * returns to the file's active configuration.
     */
    configuration?: number | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    exclude_from_bom?: boolean | null
    fixed?: boolean | null
    /** Subassemblies: solve their components with this assembly's mates. */
    flexible?: boolean | null
    hidden?: boolean | null
    name?: string | null
    /** Suppression in the active assembly configuration. */
    suppressed?: boolean | null
    transform?: Transform | null
  }
  /** Delete components and every mate that uses them. Returns `deleted_mates`. */
  delete_components: {
    /** Top-level component keys from `assembly_info` `components`. */
    keys: string[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Add a mate between component references from component_topology and solve. Fails without changing anything if the mate can't be satisfied, naming the mates it conflicts with. Lengths mm, angles radians. */
  add_mate: {
    mate: MateKind
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    name?: string | null
  }
  /** Change a mate's definition, name or suppression by ID. */
  update_mate: {
    /** Mate ID from `assembly_info` `mates`. */
    id: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    mate?: MateKind | null
    name?: string | null
    suppressed?: boolean | null
  }
  /** Delete mates by ID. */
  delete_mates: {
    ids: number[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Move or rotate a floating component within its mates: by a delta, to a point, along or about a reference. With `collision` it stops before parts overlap. */
  move_component: {
    /** Component key path: `["2"]`, or a flexible subassembly's child `["4", "1"]`. */
    component: string[]
    motion: Motion
    /** Stop before parts overlap. */
    collision?: Collision | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * Interactive drags: `start` snapshots for undo, `move` previews and
     * returns only positions, `end` (the default) records the change.
     */
    phase?: DragPhase | null
  }
  /** Pattern components: linear, circular, following a part's pattern feature, at sketch points or along a curve. Instances get keys like `2@p5.1`. */
  add_component_pattern: {
    /** Linear, circular, pattern-driven, sketch-driven or curve-driven. */
    pattern: PatternKind
    /** Seed component keys. */
    seeds: string[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    name?: string | null
    skip?: number[]
  }
  /** Mirror components about a plane: reoriented copies, or opposite-hand part files written next to the assembly. */
  mirror_components: {
    /** Plane or flat face to mirror about. */
    plane: CompRef
    components: MirrorItem[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    name?: string | null
    position?: MirrorPosition
  }
  /** Add an explode step to the active configuration and show the exploded view. Explode steps move only the display, never mates. */
  add_explode_step: {
    /** Component key paths to move. */
    components: string[][]
    /** Translate along a direction, rotate about an axis, or spread radially. */
    motion: ExplodeMotion
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    name?: string | null
  }
  /** Add a 3D annotation to the assembly between component faces: a location dimension, datum, feature control frame, note, surface finish or weld symbol. Targets are {"type": "component", "component": [key], "reference": face}. */
  add_assembly_pmi: {
    annotation: AnnotationKind3d
    /** Text position, model mm; placed automatically when omitted. */
    at?: [number, number, number] | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * Annotation view: 1 front, 2 top, 3 right, 4 isometric, or a custom
     * view's ID; omitted for an unassigned annotation that faces the viewer.
     */
    view?: number | null
  }
  /** Change an assembly annotation's content, view, position, visibility or flip. */
  update_assembly_pmi: {
    id: number
    /** Replaces the annotation's content. */
    annotation?: AnnotationKind3d | null
    at?: [number, number, number] | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    flipped?: boolean | null
    hidden?: boolean | null
    /** Moves it to another annotation view (`0` for unassigned). */
    view?: number | null
  }
  /** Delete assembly annotations by ID. */
  delete_assembly_pmi: {
    /** Annotation, feature or custom view IDs. */
    ids: number[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Find pins and holes joined by concentric mates and propose matching ISO 286 fits: clearance H7/g6, transition H7/k6 or interference H7/p6. */
  pair_tolerances: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    fit?: PairFit
    /** Concentric mates to apply to; every pin and hole pair when empty. */
    mates?: number[]
  }
  /** Write the proposed fits into the part files: each hole and pin gets a size dimension with its fit class (replacing an existing one). `mates` limits it to some concentric mates. */
  apply_pair_tolerances: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    fit?: PairFit
    /** Concentric mates to apply to; every pin and hole pair when empty. */
    mates?: number[]
  }
  /** Tolerance stack-up: how the parts' tolerances (location and size dimensions, profiles and positions) and pin-in-hole clearances add up in a measurement between two component faces. Gives nominal, worst-case and RSS ranges and each contributor's sensitivity and share. */
  run_stackup: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** A saved study. */
    id?: number | null
    /** Or a study to run without saving it. */
    study?: StackupStudy | null
  }
  /** Save a stack-up study in the assembly (id 0 adds one), to run again as the design changes. */
  save_stackup: {
    /** `id` 0 adds a new study. */
    study: StackupStudy
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Delete a saved stack-up study. */
  delete_stackup: {
    id: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Find components whose solids overlap, with each overlap's volume (mm³). */
  interference: {
    /** Check only among these component key paths; empty checks everything. */
    components?: string[][]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    include_hidden?: boolean
    subassemblies_as_components?: boolean
    treat_coincidence?: boolean
  }
  /** List gaps between components smaller than `minimum` mm, smallest first. */
  clearance: {
    /** Report gaps smaller than this, mm. */
    minimum: number
    components?: string[][]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Write a simplified part of the assembly for sharing: each visible component replaced by the box or cylinder around it, where it sits. */
  defeature_assembly: {
    /** The new part file. */
    path: string
    /** Boxes or cylinders around the components. */
    mode: Silhouette
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** The bill of materials: top-level, parts-only or indented rows with quantities and part properties. `csv` also writes it to a file. */
  bill_of_materials: {
    /** Also write the BOM as CSV here. */
    csv?: string | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    type?: BomType
  }
  /** Read a STEP file with several parts into a new assembly: one .ofp per distinct part in `folder`, each instance placed and fixed where the file had it. Colours become appearances of the parts, and a colour over a whole instance a component appearance. */
  import_step_assembly: {
    /** `.step` or `.stp` file with one or more parts. */
    path: string
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * Folder for the generated part files; omitted uses a folder named
     * after the STEP file beside it.
     */
    folder?: string | null
  }
  /** Replace the open document with a drawing of one sheet (ISO: A3, first angle; ANSI: B, third angle); with `model`, start it with a standard 3 view and isometric of that file. Add views of saved parts or assemblies with add_drawing_view; export writes every sheet to PDF or DXF. */
  new_drawing: {
    /** Part or assembly configuration ID for `model`. */
    configuration?: number | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * Make the drawing from this `.ofp` or `.ofa` file: a standard 3 view
     * and an isometric, scaled to fit.
     */
    model?: string | null
    /** Omitted uses first angle (ISO) or third angle (ANSI). */
    projection?: Projection | null
    /** First sheet's paper; omitted uses A3 (ISO) or ANSI B. */
    size?: SheetSize | null
    /** Drafting standard; omitted uses ISO. */
    standard?: StandardBase | null
  }
  /** Add a standard 3 view of a saved part or assembly to a sheet (front, top and side per the sheet's projection) and by default an isometric, laid out and scaled to fit. Returns the view IDs in `views`. */
  standard_views: {
    sheet: number
    /** `.ofp` or `.ofa` file. */
    model: string
    configuration?: number | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Also add an isometric view (default true). */
    isometric?: boolean
    /**
     * Omitted picks the largest preferred scale that fits and sets it as
     * the sheet scale.
     */
    scale?: Scale | null
  }
  /** The bodies of a part file (ID, name, and for weldment members their profile and length), for views of chosen bodies (`model.bodies`). */
  model_bodies: {
    /** `.ofp` or `.ofa` file. */
    model: string
    configuration?: number | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Planar faces of a saved part or assembly (component path, stable face ref, outward normal, area; largest first), for relative-to-model view orientations. */
  model_planar_faces: {
    /** `.ofp` or `.ofa` file. */
    model: string
    configuration?: number | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Mark every view as up to date with its model. Views always draw the saved model; render_sheet reports `stale` views whose model changed since the last update or save. */
  update_drawing: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** The open drawing: standard, drawing properties, and each sheet's ID, size, scale, projection and format with its views (IDs, kinds, parents, model files, positions) and annotations. */
  drawing_info: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Draw a sheet. Returns each view's sheet box, scale, paper axes and error; without `summary` also the display list: lines, arcs, polylines, fills and text in sheet mm, each naming its view and the model edge it shows. */
  render_sheet: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Omitted renders the first sheet. */
    sheet?: number | null
    /** Only view boxes, scales and errors, without the display list. */
    summary?: boolean
  }
  /** Add a sheet after the last one; omitted fields copy the last sheet. Returns its ID as `id`. */
  add_sheet: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    name?: string | null
    portrait?: boolean | null
    projection?: Projection | null
    scale?: Scale | null
    /** Omitted fields copy the last sheet. */
    size?: SheetSize | null
    /** Sheet format: `iso`, `ansi` or an `.ofdt` file. */
    template?: string | null
  }
  /** Rename, resize, rescale or reorder a sheet, change its projection or format, or pick the view whose model fills the title block. */
  update_sheet: {
    id: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Show the border and title block. */
    format_visible?: boolean | null
    /** New position in the sheet order, from 0. */
    index?: number | null
    name?: string | null
    portrait?: boolean | null
    projection?: Projection | null
    /**
     * View whose model fills `$PRP` title block fields; null uses the first
     * view.
     */
    properties_view?: number | null
    scale?: Scale | null
    size?: SheetSize | null
    template?: string | null
  }
  /** Delete sheets with everything on them. A drawing keeps at least one sheet. */
  delete_sheets: {
    ids: number[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Add a view to a sheet: a model view of an .ofp or .ofa file in a named or custom orientation (model Y is up; front looks along -Z), or a view projected or folded from another view. `origin` is where the model origin lands on the sheet, mm. Returns its ID as `id`. */
  add_drawing_view: {
    sheet: number
    /** What the view shows. Model paths are `.ofp` or `.ofa` files. */
    view: ViewKind
    /**
     * Sheet position of the model origin, mm. Projected and auxiliary
     * views stay aligned with their parent along the fold.
     */
    origin: [number, number]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    display?: DisplayStyle | null
    name?: string | null
    /** Omitted uses the sheet scale (model views) or the parent's. */
    scale?: Scale | null
    tangent?: TangentEdges | null
  }
  /** Move, rescale, rename or restyle a view, hide model edges or components in it, break it (gaps closed up, dimensions keep true lengths), crop it, add broken-out sections, set section hatching, or replace what it shows. */
  update_drawing_view: {
    id: number
    aligned?: boolean | null
    /** Gap between break lines, mm of paper. */
    break_gap?: number | null
    break_style?: BreakStyle | null
    /**
     * Break gaps in view-plane mm (replaces the list); empty removes the
     * break.
     */
    breaks?: Break[] | null
    /** Broken-out sections (replaces the list). */
    broken_out?: BrokenOut[] | null
    /** Crop the view to a closed profile (view-plane mm); null removes it. */
    crop?: Profile | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Null follows the parent view. */
    display?: DisplayStyle | null
    /** Section hatching: pattern (null: by material), scale and angle. */
    hatch?: HatchOptions | null
    /** Assembly components not drawn, by key path (replaces the list). */
    hidden_components?: string[][] | null
    /** Model edges not drawn (replaces the list). */
    hidden_edges?: CompRef[] | null
    label?: string | null
    name?: string | null
    origin?: [number, number] | null
    /** Null returns to the sheet or parent scale. */
    scale?: Scale | null
    tangent?: TangentEdges | null
    view?: ViewKind | null
  }
  /** Delete views and every view projected or folded from them. Returns all deleted IDs as `deleted`. */
  delete_drawing_views: {
    ids: number[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Add an annotation to a sheet: note, dimension (linear, angular, radius, diameter, arc length, chamfer, ordinate, baseline, chain, angular running or an imported model dimension), balloon, hole callout, center mark, centerline, surface finish, datum feature or target, geometric tolerance, weld symbol, area hatch, revision cloud or symbol, or a table (BOM, hole, revision, general, ISO 2768 general tolerance). With `view` its positions are relative to that view and it moves with it. Text may hold ⌀ ⌴ ⌵ ↧ ± ° and fields such as $PRP:"PartNo". Returns its ID as `id`. */
  add_annotation: {
    sheet: number
    annotation: AnnotationKind
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /**
     * Layer; omitted uses the kind's (DIMENSIONS, NOTES, CENTER, TABLES,
     * HATCH).
     */
    layer?: string | null
    /**
     * The view the annotation moves with: its positions are then sheet mm
     * relative to that view's origin. Omitted places it on the sheet.
     */
    view?: number | null
  }
  /** Replace an annotation's content, attach it to a view (it then moves with the view) or to the sheet (null) keeping where it is drawn, or change its layer. */
  update_annotation: {
    id: number
    /** Replaces the annotation's content (same or different kind). */
    annotation?: AnnotationKind | null
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    layer?: string | null
    /** Null moves it to the sheet, keeping where it is drawn. */
    view?: number | null
  }
  /** Move annotations by an offset in sheet mm; points on model geometry stay attached. */
  move_annotations: {
    ids: number[]
    /** Offset in sheet mm. */
    by: [number, number]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Import model items into part views: dimensions marked for drawing (each once, in the view showing it truest; driving), Hole Wizard callouts, cosmetic thread callouts and optionally centerlines and center marks. Returns the new annotation IDs in `added`. */
  insert_model_items: {
    sheet: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    items?: ModelItems
    /**
     * Part views to import into; omitted uses every part view on the
     * sheet. Each dimension goes to the view that shows it truest.
     */
    views?: number[] | null
  }
  /** Change an imported model dimension on the drawing (mm or degrees): the part is edited, rebuilt and saved, and every view of it updates. Fails, changing nothing, when the part would not rebuild. Undo it in the part. */
  drive_dimension: {
    /** An imported model dimension. */
    id: number
    /** New value: mm, or degrees for angles. */
    value: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Balloon the components of an assembly view with their BOM item numbers, laid out around the view (square, circular, top, bottom, left or right). Returns the new IDs in `added`. */
  auto_balloons: {
    sheet: number
    /** An assembly view on the sheet. */
    view: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** One balloon per BOM row instead of one per component. */
    ignore_multiple?: boolean
    layout?: BalloonLayout
  }
  /** The cells of a table annotation (BOM, hole, revision, general, tolerance) as CSV, returned as `csv` or written to `path`. */
  table_csv: {
    /** A table annotation. */
    id: number
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Write the CSV here; omitted returns it as `csv`. */
    path?: string | null
  }
  /** Set the drawing's drafting standard (ISO or ANSI base with overrides: text and arrow sizes, line weights, precision, zeros, decimal comma, dual units, extension lines), or load it from an .ofstd file; `save` writes it to an .ofstd file for other drawings. */
  set_drafting_standard: {
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** Load it from an `.ofstd` file instead. */
    load?: string | null
    /** Also save the result to an `.ofstd` file for other drawings. */
    save?: string | null
    /** Replaces the drafting standard (base and overrides). */
    standard?: Standard | null
  }
  /** Write chosen sheets (default: all) to a vector PDF (embedded font, true paper size, layers; optional black and white) or a DXF (R12 or 2018; one file for all sheets side by side, or one per sheet) at true scale with layers. Returns the files in `paths`. */
  export_drawing: {
    /** `.pdf` or `.dxf` file. */
    path: string
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
    /** DXF version: `r12` (AC1009) or `r2018` (AC1032, default). */
    dxf_version?: DxfVersion | null
    /** PDF: black lines and text instead of each pen's colour. */
    monochrome?: boolean
    /**
     * DXF: one file per sheet (`name-Sheet1.dxf`, ...) instead of all
     * sheets side by side in one.
     */
    per_sheet?: boolean
    /** Sheet IDs to write; omitted writes every sheet. */
    sheets?: number[] | null
  }
  /** Delete notes and other annotations by ID. */
  delete_annotations: {
    ids: number[]
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
  /** Set drawing properties shown by $PRPSHEET title block fields (DrawnBy, CheckedBy, Revision, Company, Tolerance, Date); null removes one. */
  set_drawing_properties: {
    /**
     * Drawing properties for `$PRPSHEET` fields (`DrawnBy`, `Revision`,
     * ...); null removes one.
     */
    properties: Record<string, string | null>
    /** `full` returns the untrimmed result; the default `summary` omits bulky snapshot fields. */
    detail?: 'summary' | 'full'
  }
}

export type ToolName = keyof ToolArgs

/** Core JSON-RPC method behind each tool. */
export const TOOL_METHODS = {
  core_info: 'core.info',
  part_info: 'doc.info',
  get_feature: 'doc.feature',
  topology: 'doc.topology',
  get_sketch: 'sketch.get',
  solve_spatial_sketch: 'sketch3d.solve',
  measure: 'measure',
  mass_properties: 'mass_properties',
  section_properties: 'section_properties',
  add_sensor: 'sensor.add',
  update_sensor: 'sensor.update',
  delete_sensor: 'sensor.delete',
  mass_override: 'doc.mass_override',
  set_body_material: 'doc.set_body_material',
  check_geometry: 'doc.check',
  geometry_analysis: 'doc.geometry_analysis',
  statistics: 'doc.statistics',
  pmi_recognize: 'pmi.recognize',
  pmi_state: 'pmi.state',
  add_pmi_annotation: 'pmi.add_annotation',
  update_pmi_annotation: 'pmi.update_annotation',
  delete_pmi: 'pmi.delete',
  add_pmi_feature: 'pmi.add_feature',
  add_3d_view: 'display.view3d.add',
  update_3d_view: 'display.view3d.update',
  delete_3d_views: 'display.view3d.delete',
  reorder_3d_views: 'display.view3d.reorder',
  assign_appearance: 'appearance.assign',
  clear_appearance: 'appearance.clear',
  list_appearances: 'appearance.list',
  appearance_library: 'appearance.library',
  add_texture: 'appearance.texture.add',
  get_texture: 'appearance.texture.get',
  add_decal: 'appearance.decal.add',
  update_decal: 'appearance.decal.update',
  delete_decals: 'appearance.decal.delete',
  reorder_decals: 'appearance.decal.reorder',
  get_display: 'display.get',
  scene_library: 'display.scene.library',
  set_scene: 'display.scene.set',
  add_light: 'display.light.add',
  update_light: 'display.light.update',
  delete_lights: 'display.light.delete',
  add_camera: 'display.camera.add',
  update_camera: 'display.camera.update',
  delete_cameras: 'display.camera.delete',
  add_named_view: 'display.named_view.add',
  update_named_view: 'display.named_view.update',
  delete_named_views: 'display.named_view.delete',
  add_snapshot: 'display.snapshot.add',
  update_snapshot: 'display.snapshot.update',
  delete_snapshots: 'display.snapshot.delete',
  add_walk: 'display.walk.add',
  update_walk: 'display.walk.update',
  delete_walks: 'display.walk.delete',
  set_section_view: 'display.section.set',
  section_planes: 'display.section.planes',
  section_geometry: 'display.section.geometry',
  clear_section_view: 'display.section.clear',
  set_display_options: 'display.options.set',
  set_model_break: 'display.model_break.set',
  set_front_view: 'display.front.set',
  set_body_style: 'display.body_style.set',
  set_component_style: 'display.component_style.set',
  set_render: 'display.render.set',
  sun_position: 'display.sun',
  sun_path: 'display.sun.path',
  publish_3d_pdf: 'publish.pdf',
  pdf_templates: 'publish.templates',
  read_pdf_template: 'publish.template.read',
  save_pdf_template: 'publish.template.save',
  auto_tolerance: 'pmi.auto_scheme',
  tolerance_status: 'pmi.status',
  pmi_settings: 'pmi.settings',
  add_annotation_view: 'pmi.add_view',
  update_annotation_view: 'pmi.update_view',
  compare_parts: 'doc.compare',
  new_sketch: 'sketch.new',
  edit_sketch: 'sketch.edit',
  close_sketch: 'sketch.close',
  add_feature: 'feature.add',
  update_feature: 'feature.update',
  delete_features: 'feature.delete',
  set_parameter: 'parameter.set',
  set_equations: 'equations.set',
  locate_reference: 'ref.locate',
  evaluate_formula: 'equations.evaluate',
  create_configuration: 'configuration.create',
  update_configuration: 'configuration.update',
  activate_configuration: 'configuration.activate',
  delete_configuration: 'configuration.delete',
  body_display: 'body.display',
  set_material: 'doc.set_material',
  list_materials: 'materials.list',
  save_material_library: 'materials.save_library',
  new_part: 'doc.new',
  open_part: 'doc.open',
  save_part: 'doc.save',
  export: 'export',
  cut_list: 'doc.cut_list',
  set_cut_list: 'doc.cut_list.set',
  weldment_profiles: 'weldment.profiles',
  sheet_metal_gauges: 'sheet_metal.gauges',
  sheet_metal_info: 'doc.sheet_metal',
  set_part_properties: 'doc.properties.set',
  set_dimension_display: 'doc.dimension_display.set',
  import: 'import',
  analysis: 'doc.analysis',
  save_bodies: 'bodies.save',
  mirror_part: 'part.mirror',
  undo: 'doc.undo',
  new_assembly: 'asm.new',
  assembly_info: 'asm.info',
  component_topology: 'asm.topology',
  insert_component: 'asm.insert',
  hardware_catalog: 'asm.hardware_catalog',
  insert_hardware: 'asm.insert_hardware',
  update_component: 'asm.component.update',
  delete_components: 'asm.component.delete',
  add_mate: 'asm.mate.add',
  update_mate: 'asm.mate.update',
  delete_mates: 'asm.mate.delete',
  move_component: 'asm.move',
  add_component_pattern: 'asm.pattern.add',
  mirror_components: 'asm.mirror.add',
  add_explode_step: 'asm.explode.add',
  add_assembly_pmi: 'asm.pmi.add_annotation',
  update_assembly_pmi: 'asm.pmi.update_annotation',
  delete_assembly_pmi: 'asm.pmi.delete',
  pair_tolerances: 'asm.pair_tolerances',
  apply_pair_tolerances: 'asm.apply_pair_tolerances',
  run_stackup: 'asm.stackup.run',
  save_stackup: 'asm.stackup.save',
  delete_stackup: 'asm.stackup.delete',
  interference: 'asm.interference',
  clearance: 'asm.clearance',
  defeature_assembly: 'asm.defeature',
  bill_of_materials: 'asm.bom',
  import_step_assembly: 'asm.import_step',
  new_drawing: 'drawing.new',
  standard_views: 'drawing.views.standard',
  model_bodies: 'drawing.model.bodies',
  model_planar_faces: 'drawing.model.faces',
  update_drawing: 'drawing.update',
  drawing_info: 'drawing.info',
  render_sheet: 'drawing.render',
  add_sheet: 'drawing.sheet.add',
  update_sheet: 'drawing.sheet.update',
  delete_sheets: 'drawing.sheet.delete',
  add_drawing_view: 'drawing.view.add',
  update_drawing_view: 'drawing.view.update',
  delete_drawing_views: 'drawing.view.delete',
  add_annotation: 'drawing.annotation.add',
  update_annotation: 'drawing.annotation.update',
  move_annotations: 'drawing.annotation.move',
  insert_model_items: 'drawing.model_items',
  drive_dimension: 'drawing.dimension.drive',
  auto_balloons: 'drawing.balloons.auto',
  table_csv: 'drawing.table.csv',
  set_drafting_standard: 'drawing.standard.set',
  export_drawing: 'drawing.export',
  delete_annotations: 'drawing.annotation.delete',
  set_drawing_properties: 'drawing.properties.set',
} as const satisfies Record<ToolName, string>

/** Schema examples, validated and replayed on the core by the tests. */
export const TOOL_EXAMPLES: { [K in ToolName]: ToolArgs[K][] } = {
  core_info: [{}],
  part_info: [{}],
  get_feature: [{"id":2}],
  topology: [{}],
  get_sketch: [{"id":3}],
  solve_spatial_sketch: [{"sketch":{"constraints":[],"entities":[],"next_id":1}}],
  measure: [{"refs":[{"name":"2.end","type":"face"}]}, {"refs":[{"name":"2.start","type":"face"},{"name":"2.end","type":"face"}]}, {"options":{"projection":{"plane":{"type":"top_plane"},"type":"plane"}},"refs":[{"name":"2.start","type":"face"},{"name":"2.end","type":"face"}]}],
  mass_properties: [{}, {"include_hidden":false}],
  section_properties: [{"target":{"faces":[{"name":"2.end","type":"face"}],"type":"faces"}}, {"target":{"sketch":4,"type":"sketch"}}, {"target":{"plane":{"type":"right_plane"},"type":"plane"}}],
  add_sensor: [{"limit":{"type":"greater_than","value":0.5},"sensor":{"quantity":"mass","type":"mass_property"}}, {"name":"Plate thickness","sensor":{"key":"f2.end1.depth","type":"dimension"}}],
  update_sensor: [{"id":1,"limit":{"max":1,"min":0,"type":"within"}}, {"enabled":false,"id":1}],
  delete_sensor: [{"id":1}],
  mass_override: [{"value":{"mass":0.25}}, {"value":null}],
  set_body_material: [{"body":"b2:17a163b7910805aa","material":{"density":8500,"name":"Brass"}}],
  check_geometry: [{}, {"gap":0.0001,"short_edge":0.05}],
  geometry_analysis: [{}, {"knife_angle":0.2,"small_edge":0.5}],
  statistics: [{}, {"rebuild":true}],
  pmi_recognize: [{}, {"recognition":{"chamfers":false,"fillets":false}}],
  pmi_state: [{}],
  add_pmi_annotation: [{"annotation":{"label":"A","target":{"reference":{"name":"2.start","type":"face"},"type":"topology"},"type":"datum"},"view":1}, {"annotation":{"from":{"reference":{"name":"2.start","type":"face"},"type":"topology"},"to":{"reference":{"name":"2.end","type":"face"},"type":"topology"},"tolerance":{"type":"symmetric","value":0.1},"type":"location"},"view":3}, {"annotation":{"text":"BREAK ALL SHARP EDGES","type":"note"}}],
  update_pmi_annotation: [{"hidden":true,"id":5}, {"at":[10,10,20],"id":5}],
  delete_pmi: [{"ids":[5]}],
  add_pmi_feature: [{"faces":[{"name":"2.end","type":"face"}],"feature":{"type":"plane"},"name":"Top"}],
  add_3d_view: [{"annotation_view":1,"name":"Holes","pose":{"height":120,"position":[150,-150,150],"target":[0,0,0],"up":[0,0,1]}}, {"pose":{"height":120,"position":[150,-150,150],"target":[0,0,0],"up":[0,0,1]},"style":"shaded"}],
  update_3d_view: [{"id":1,"name":"Datums"}, {"annotation_view":null,"annotations":[5],"id":1}],
  delete_3d_views: [{"ids":[1]}],
  reorder_3d_views: [{"ids":[1]}],
  assign_appearance: [{"library":"Brushed Aluminum","targets":[{"type":"part"}]}, {"appearance":{"color":[0.8,0.1,0.1],"name":"Red","roughness":0.4},"targets":[{"id":2,"type":"feature"},{"face":{"name":"2.end","type":"face"},"type":"face"}]}, {"appearance":{"color":[1,1,1],"mapping":{"kind":"box","size":[200,200]},"name":"Oak","texture":{"name":"wood_oak","type":"builtin"}},"targets":[{"body":"b2:17a163b7910805aa","type":"body"}]}],
  clear_appearance: [{"targets":[{"type":"part"}]}, {"all":true}],
  list_appearances: [{}],
  appearance_library: [{}],
  add_texture: [{"name":"Logo","path":"logo.png"}],
  get_texture: [{"map":"normal","texture":{"name":"knurl","type":"builtin"}}],
  add_decal: [{"faces":[{"name":"2.end","type":"face"}],"image":{"name":"checker","type":"builtin"},"name":"Target"}, {"faces":[{"name":"2.end","type":"face"}],"image":{"name":"checker","type":"builtin"},"mapping":{"kind":"projection","origin":[15,15,5],"size":[20,20]},"mask":{"color":[0.92,0.92,0.92],"tolerance":0.1,"type":"color"}}],
  update_decal: [{"hidden":false,"id":1,"opacity":0.5}],
  delete_decals: [{"ids":[1]}],
  reorder_decals: [{"ids":[1]}],
  get_display: [{}],
  scene_library: [{}],
  set_scene: [{"library":"Outdoor"}, {"scene":{"background":{"color":[0.9,0.9,0.95],"type":"color"},"environment":"soft_box","floor_reflectivity":0.3,"name":"Mine"}}, {"scene":null}],
  add_light: [{"intensity":2,"kind":{"position":[50,100,50],"type":"point"},"shadows":true}, {"kind":{"latitude":40,"longitude":-105,"time":"2026-06-21T15:00","type":"sun","utc_offset":-6},"name":"Sun"}],
  update_light: [{"color":[1,0.9,0.8],"id":2,"intensity":0.5}],
  delete_lights: [{"ids":[3]}],
  add_camera: [{"name":"Hero","pose":{"fov":0.8,"position":[0,0,200],"target":[0,0,0],"up":[0,1,0]}}],
  update_camera: [{"id":1,"locked":true,"roll":0.1}],
  delete_cameras: [{"ids":[1]}],
  add_named_view: [{"name":"Underside","pose":{"height":120,"position":[150,-150,150],"target":[0,0,0],"up":[0,0,1]}}],
  update_named_view: [{"name":"Saved","new_name":"Underside"}],
  delete_named_views: [{"names":["Saved"]}],
  add_snapshot: [{"pose":{"height":120,"position":[150,-150,150],"target":[0,0,0],"up":[0,0,1]},"style":"shaded"}],
  update_snapshot: [{"id":1,"name":"Before"}],
  delete_snapshots: [{"ids":[1]}],
  add_walk: [{"keys":[{"pose":{"fov":0.8,"position":[0,0,200],"target":[0,0,0],"up":[0,1,0]},"time":0},{"pose":{"fov":0.8,"position":[200,0,0],"target":[0,0,0],"up":[0,1,0]},"time":4}],"name":"Around"}],
  update_walk: [{"name":"Walk 1","new_name":"Around"}],
  delete_walks: [{"names":["Walk 1"]}],
  set_section_view: [{"section":{"planes":[{"offset":2,"reference":{"type":"front_plane"}}]}}, {"section":{"cap_color":[0.8,0.2,0.2],"zonal":[[0,0,0],[30,20,5]]}}],
  section_planes: [{"section":{"planes":[{"offset":2,"reference":{"type":"front_plane"},"rotation":[0.1,0]}]}}],
  section_geometry: [{"section":{"planes":[{"offset":2,"reference":{"type":"front_plane"}}]}}],
  clear_section_view: [{}],
  set_display_options: [{"hidden_types":{"planes":true,"sketches":true},"style":"hidden_lines_removed","tangent_edges":"phantom"}, {"perspective":true,"realistic":true,"viewports":{"layout":"four","linked":true}}],
  set_model_break: [{"model_break":{"end":45,"gap":4,"line":"zigzag","normal":[1,0,0],"start":15}}, {"model_break":null}],
  set_front_view: [{"pose":{"position":[200,0,0],"target":[0,0,0],"up":[0,1,0]}}, {"pose":null}],
  set_body_style: [{"bodies":["b2:17a163b7910805aa"],"style":"wireframe"}],
  set_component_style: [{"component":["2"],"style":"wireframe"}],
  set_render: [{"format":"jpeg","height":720,"samples":128,"width":1280}],
  sun_position: [{"latitude":40,"longitude":-105,"time":"2026-06-21T13:00","utc_offset":-6}],
  sun_path: [{"date":"2026-06-21","from":"05:00","latitude":40,"longitude":-105,"step":60,"to":"21:00","utc_offset":-6}],
  publish_3d_pdf: [{"notes":["BREAK ALL SHARP EDGES"],"path":"part.pdf"}, {"attach_step":true,"path":"part.pdf","template":"Model, views and notes"}],
  pdf_templates: [{}],
  read_pdf_template: [{"path":"template.oft3d"}],
  save_pdf_template: [{"path":"template.oft3d","template":{"name":"Plain","regions":[{"rect":[10,10,287,200],"type":"model"}],"size":{"type":"a4"}}}],
  auto_tolerance: [{}, {"replace":true,"tolerance_type":"plus_minus"}],
  tolerance_status: [{}],
  pmi_settings: [{"settings":{"general":{"class":"fine","type":"iso2768"},"standard":"iso"}}],
  add_annotation_view: [{"name":"Section A","normal":[0,0,1],"up":[0,1,0]}],
  update_annotation_view: [{"id":5,"name":"Section B"}, {"id":5,"normal":[1,0,0],"plane":null,"up":[0,0,1]}],
  compare_parts: [{"path":"other.ofp"}],
  new_sketch: [{"plane":{"type":"front_plane"}}, {"plane":{"name":"2.end","type":"face"}}],
  edit_sketch: [{"id":3,"op":{"a":[5,5],"b":[20,15],"op":"rectangle"}}, {"id":3,"op":{"center":{"at":[45,20]},"op":"add_circle","radius":4}}, {"id":3,"op":{"a":{"id":3},"b":{"at":[10,30]},"op":"add_line"}}, {"id":3,"op":{"at":[50,30],"op":"add_point"}}, {"id":3,"op":{"a":[10,30],"b":[25,30],"op":"slot","width":4}}, {"id":3,"op":{"center":[45,30],"op":"polygon","sides":6,"vertex":[48,30]}}, {"id":3,"op":{"constraint":{"a":1,"b":3,"type":"horizontal_points"},"op":"constraint"}}, {"id":3,"op":{"constraint":{"a":0,"b":1,"type":"horizontal_distance","value":0},"op":"dimension","value":30}}, {"id":3,"op":{"id":4,"op":"set_value","value":12}}, {"id":3,"op":{"ids":[3],"op":"delete"}}],
  close_sketch: [{}],
  add_feature: [{"feature":{"end1":{"depth":10,"type":"blind"},"sketch":4,"type":"extrude"}}, {"feature":{"cut":true,"end1":{"type":"through_all"},"sketch":3,"type":"extrude"}}, {"feature":{"angle":{"angle":6.283185307179586,"type":"blind"},"axis":{"entity":8,"sketch":4,"type":"sketch_entity"},"sketch":4,"type":"revolve"}}, {"feature":{"edges":[{"name":"E(2.end|2.s5)","type":"edge"}],"radius":1,"type":"fillet"}}, {"feature":{"edges":[{"name":"E(2.end|2.s5)","type":"edge"}],"mode":{"distance":1,"type":"equal"},"type":"chamfer"}}, {"feature":{"faces":[{"name":"2.end","type":"face"}],"thickness":1,"type":"shell"}}, {"feature":{"end":{"type":"through_all"},"kind":"counterbore","reverse":true,"size":"M3","sketch":3,"standard":"iso","type":"hole"}}, {"feature":{"distance":20,"mode":"offset","reference":{"type":"front_plane"},"type":"plane"}}, {"feature":{"direction1":{"count":2,"reference":{"type":"right_plane"},"spacing":70},"features":[2],"type":"linear_pattern"}}, {"feature":{"features":[2],"plane":{"type":"right_plane"},"type":"mirror"}}, {"feature":{"bodies":["b2:17a163b7910805aa"],"copy":true,"translation":[0,0,10],"type":"move_body"}}, {"feature":{"pitch":2,"plane":{"type":"top_plane"},"radius":5,"turns":3,"type":"helix"},"name":"Spring path"}],
  update_feature: [{"feature":{"end1":{"depth":8,"type":"blind"},"sketch":1,"type":"extrude"},"id":2}],
  delete_features: [{"ids":[3]}],
  set_parameter: [{"key":"f2.end1.depth","value":8}],
  set_equations: [{"equations":{"f2.end1.depth":"thickness"},"variables":{"thickness":"8mm"}}],
  locate_reference: [{"reference":{"type":"front_plane"}}],
  evaluate_formula: [{"expression":"f2.end1.depth * 2"}],
  create_configuration: [{"name":"Thin"}, {"copy_from":2,"name":"Long copy"}],
  update_configuration: [{"configuration":{"id":1,"name":"Default","parameters":{"f2.end1.depth":8}}}, {"configuration":{"id":2,"material":{"mode":"set","value":{"density":1240,"name":"PLA"}},"name":"Long","suppressed":{"3":true}}}],
  activate_configuration: [{"id":2}],
  delete_configuration: [{"id":2}],
  body_display: [{"id":"b2:17a163b7910805aa","name":"Plate"}, {"hidden":true,"id":"b2:17a163b7910805aa"}],
  set_material: [{"name":"Aluminum 6061"}, {"density":1150,"name":"Resin"}, {"material":{"density":1010,"name":"Shop PA12","properties":{"elastic_modulus":1700,"tensile_strength":48}}}],
  list_materials: [{}],
  save_material_library: [{"materials":[{"density":1010,"name":"Shop PA12"}],"name":"Shop","path":"shop.ofmat"}],
  new_part: [{}],
  open_part: [{"path":"part.ofp"}],
  save_part: [{"path":"part.ofp"}],
  export: [{"path":"part.step"}, {"configuration":2,"path":"part.stl"}, {"path":"part.glb"}],
  cut_list: [{}],
  set_cut_list: [{"settings":{}}],
  weldment_profiles: [{}, {"family":"rhs","size":"SHS 40x40x3"}],
  sheet_metal_gauges: [{}, {"table":"steel"}],
  sheet_metal_info: [{}, {"outline":true}],
  set_part_properties: [{"properties":{"PartNo":{"value":"BRK-1"},"Weight":{"value":"{mass}"}}}],
  set_dimension_display: [{"key":"f2.end1.depth","show":false}, {"key":"f2.end1.depth","name":"THICKNESS"}],
  import: [{"path":"part.step"}, {"mesh":{"mode":"solid"},"path":"scan.stl"}],
  analysis: [{"analysis":{"angle":0.0175,"pull":{"type":"front_plane"},"type":"draft"}}, {"analysis":{"pull":{"type":"front_plane"},"type":"undercut"}}, {"analysis":{"method":"ray","target":2.0,"type":"thickness"}}, {"analysis":{"kind":"gaussian","type":"curvature"}}, {"analysis":{"type":"edge_deviation"}}, {"analysis":{"plane":{"type":"right_plane"},"type":"symmetry"}}],
  save_bodies: [{"assembly":"plate","bodies":["b2:17a163b7910805aa"],"folder":"bodies"}],
  mirror_part: [{"path":"left.ofp"}],
  undo: [{}],
  new_assembly: [{}],
  assembly_info: [{}],
  component_topology: [{"component":["2"]}],
  insert_component: [{"path":"part.ofp","transform":{"rotation":[0,0,0,1],"translation":[0,0,40]}}],
  hardware_catalog: [{}],
  insert_hardware: [{"hardware":{"kind":"hex_nut","size":"M6"}}, {"hardware":{"kind":"socket_head_cap_screw","length":16,"size":"M5"},"transform":{"rotation":[0,0,0,1],"translation":[30,20,5]}}],
  update_component: [{"key":"2","name":"Lid"}, {"fixed":true,"key":"2"}],
  delete_components: [{"keys":["2"]}],
  add_mate: [{"mate":{"a":{"component":["1"],"entity":{"name":"2.end","type":"face"}},"b":{"component":["2"],"entity":{"name":"2.start","type":"face"}},"type":"coincident"}}, {"mate":{"a":{"component":[],"entity":{"type":"right_plane"}},"b":{"component":["2"],"entity":{"type":"right_plane"}},"distance":10,"type":"distance"},"name":"Offset"}],
  update_mate: [{"id":3,"name":"Seat"}, {"id":3,"suppressed":true}],
  delete_mates: [{"ids":[3]}],
  move_component: [{"component":["2"],"motion":{"mode":"delta","translation":[10,0,0]}}, {"collision":{},"component":["2"],"motion":{"angles":[0,0,0.5],"mode":"rotate"}}],
  add_component_pattern: [{"pattern":{"direction1":{"count":3,"reference":{"component":[],"entity":{"type":"right_plane"}},"spacing":70},"type":"linear"},"seeds":["2"]}],
  mirror_components: [{"components":[{"component":"2"}],"plane":{"component":[],"entity":{"type":"right_plane"}}}],
  add_explode_step: [{"components":[["2"]],"motion":{"direction":[0,0,1],"distance":30,"type":"translate"}}],
  add_assembly_pmi: [{"annotation":{"from":{"component":["1"],"reference":{"name":"2.start","type":"face"},"type":"component"},"to":{"component":["2"],"reference":{"name":"2.end","type":"face"},"type":"component"},"tolerance":{"type":"symmetric","value":0.2},"type":"location"},"view":1}],
  update_assembly_pmi: [{"hidden":true,"id":5}],
  delete_assembly_pmi: [{"ids":[5]}],
  pair_tolerances: [{}, {"fit":"interference"}],
  apply_pair_tolerances: [{"fit":"clearance"}, {"fit":"transition","mates":[3]}],
  run_stackup: [{"id":1}, {"study":{"from":{"component":["1"],"entity":{"name":"2.start","type":"face"}},"to":{"component":["2"],"entity":{"name":"2.end","type":"face"}}}}],
  save_stackup: [{"study":{"direction":[0,0,1],"from":{"component":["1"],"entity":{"name":"2.start","type":"face"}},"id":0,"name":"Gap","to":{"component":["2"],"entity":{"name":"2.end","type":"face"}}}}],
  delete_stackup: [{"id":1}],
  interference: [{}, {"treat_coincidence":true}],
  clearance: [{"minimum":50}],
  defeature_assembly: [{"mode":"bounding_box","path":"envelope.ofp"}],
  bill_of_materials: [{"type":"parts_only"}],
  import_step_assembly: [{"path":"assembly.step"}],
  new_drawing: [{}, {"standard":"ansi"}, {"model":"part.ofp"}],
  standard_views: [{"model":"part.ofp","sheet":4}, {"isometric":false,"model":"part.ofp","scale":{"den":2,"num":1},"sheet":4}],
  model_bodies: [{"model":"part.ofp"}],
  model_planar_faces: [{"model":"part.ofp"}],
  update_drawing: [{}],
  drawing_info: [{}],
  render_sheet: [{"sheet":1,"summary":true}],
  add_sheet: [{}, {"scale":{"den":2,"num":1},"size":{"type":"a2"}}],
  update_sheet: [{"id":1,"scale":{"den":2,"num":1}}, {"id":1,"name":"Plate","properties_view":2}],
  delete_sheets: [{"ids":[4]}],
  add_drawing_view: [{"origin":[300,200],"sheet":1,"view":{"model":{"path":"part.ofp"},"orientation":{"type":"isometric"},"type":"model"}}, {"origin":[150,250],"sheet":1,"view":{"parent":2,"placement":"above","type":"projected"}}],
  update_drawing_view: [{"id":2,"origin":[120,160]}, {"display":"hidden_visible","id":3}, {"break_style":"zig_zag","breaks":[{"from":20,"to":40,"vertical":true}],"id":2}, {"crop":{"center":[30,20],"radius":15,"type":"circle"},"id":2}, {"broken_out":[{"depth":3,"profile":{"center":[30,20],"radius":8,"type":"circle"}}],"id":2}],
  delete_drawing_views: [{"ids":[3]}],
  add_annotation: [{"annotation":{"at":[40,60],"text":"BREAK ALL EDGES 0.5","type":"note"},"sheet":1}, {"annotation":{"at":[0,15],"dim":"model","key":"f2.end1.depth","tolerance":{"type":"symmetric","value":0.1},"type":"dimension","view":3},"sheet":1,"view":3}, {"annotation":{"at":[250,220],"rows":[{"characteristic":"flatness","tolerance":"0.05"}],"type":"gtol"},"sheet":1}, {"annotation":{"at":[20,120],"class":"m","table":"general_tolerance","type":"table"},"sheet":1}],
  update_annotation: [{"annotation":{"at":[100,250],"text":"SEE DETAIL A","type":"note"},"id":5}, {"id":5,"view":2}],
  move_annotations: [{"by":[10,-5],"ids":[5,8]}],
  insert_model_items: [{"sheet":1}, {"items":{"axes":true,"dimensions":true,"hole_callouts":false,"threads":false},"sheet":1,"views":[2]}],
  drive_dimension: [{"id":8,"value":7.5}],
  auto_balloons: [{"sheet":4,"view":6}, {"ignore_multiple":false,"layout":"circular","sheet":4,"view":6}],
  table_csv: [{"id":7}],
  set_drafting_standard: [{"standard":{"base":"ansi"}}, {"standard":{"base":"iso","overrides":{"precision":2,"text_height":5}}}],
  export_drawing: [{"monochrome":true,"path":"drawing.pdf","sheets":[1]}, {"dxf_version":"r12","path":"drawing.dxf","per_sheet":true}],
  delete_annotations: [{"ids":[5]}],
  set_drawing_properties: [{"properties":{"DrawnBy":"AK","Revision":"B"}}],
}
