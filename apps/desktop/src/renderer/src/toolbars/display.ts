/** Commands of the Display Style and Hide/Show Types menus. */
import type {
  HiddenTypesPatch,
  ModelDisplayStyle,
  ModelTangentEdges,
} from '../../../shared/tools.gen'
import { useStore } from '../store'
import { STYLE_NAMES, chooseStyle, documentDisplay, useViewStyle } from '../viewport/display-state'
import type { Definition } from './commands'
import type { IconId } from './icons'

type State = ReturnType<typeof useStore.getState>

export const noModel = (s: State) => (s.drawing ? 'Open a part or assembly to use this' : undefined)

const style = (name: ModelDisplayStyle, icon: IconId): Definition => ({
  label: STYLE_NAMES[name],
  icon,
  view: true,
  run: () => chooseStyle(name),
  active: () => useViewStyle.getState().style === name,
  unavailable: noModel,
})

const tangentEdges = (value: ModelTangentEdges, label: string): Definition => ({
  label: `Tangent Edges ${label}`,
  icon: 'tangent',
  view: true,
  run: (s) => s.editDisplay('display.options.set', { tangent_edges: value }),
  active: (s) => documentDisplay(s)?.tangent_edges === value,
  unavailable: noModel,
})

/** Ticked while the type is shown. */
const type = (name: Exclude<keyof HiddenTypesPatch, 'all'>, label: string): Definition => ({
  label,
  icon: 'visibility',
  view: true,
  keepOpen: true,
  run: (s) =>
    s.editDisplay('display.options.set', {
      hidden_types: { [name]: !documentDisplay(s)?.hidden_types[name] },
    }),
  active: (s) => !documentDisplay(s)?.hidden_types[name],
  unavailable: (s) =>
    noModel(s) ?? (documentDisplay(s)?.hidden_types.all ? 'Hide All Types is on' : undefined),
})

export const displayCommands = {
  styleShadedEdges: style('shaded_with_edges', 'orientation'),
  styleShaded: style('shaded', 'styleShaded'),
  styleHiddenRemoved: style('hidden_lines_removed', 'styleHiddenRemoved'),
  styleHiddenVisible: style('hidden_lines_visible', 'styleHiddenVisible'),
  styleWireframe: style('wireframe', 'styleWireframe'),
  tangentVisible: tangentEdges('visible', 'Visible'),
  tangentPhantom: tangentEdges('phantom', 'Phantom'),
  tangentRemoved: tangentEdges('removed', 'Removed'),
  typesHideAll: {
    label: 'Hide All Types',
    icon: 'visibility',
    view: true,
    keepOpen: true,
    run: (s) =>
      s.editDisplay('display.options.set', {
        hidden_types: { all: !documentDisplay(s)?.hidden_types.all },
      }),
    active: (s) => !!documentDisplay(s)?.hidden_types.all,
    unavailable: noModel,
  },
  typePlanes: type('planes', 'Planes'),
  typeAxes: type('axes', 'Axes'),
  typeTemporaryAxes: type('temporary_axes', 'Temporary Axes'),
  typeOrigins: type('origins', 'Origins'),
  typeCoordinateSystems: type('coordinate_systems', 'Coordinate Systems'),
  typePoints: type('points', 'Points'),
  typeCurves: type('curves', 'Curves'),
  typeSketches: type('sketches', 'Sketches'),
  typeSketchRelations: type('sketch_relations', 'Sketch Relations'),
  typeDimensionNames: type('dimension_names', 'Dimension Names'),
  typeAnnotations: type('annotations', 'Annotations'),
  typeLights: type('lights', 'Lights'),
  typeCameras: type('cameras', 'Cameras'),
  typeDecals: type('decals', 'Decals'),
} satisfies Record<string, Definition>
