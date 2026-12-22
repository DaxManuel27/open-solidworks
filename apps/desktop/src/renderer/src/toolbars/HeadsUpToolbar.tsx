import { Toolbar, ToolbarControl, type Control } from './controls'
const controls: Control[] = [
  { command: 'fit' },
  { command: 'zoomArea', menu: ['zoomSelection', 'rotateAbout', 'rollView'] },
  { command: 'previousView' },
  {
    label: 'Orientation',
    icon: 'orientation',
    menu: [
      'front',
      'back',
      'left',
      'right',
      'top',
      'bottom',
      'iso',
      'dimetric',
      'trimetric',
      'perspective',
      'orientationDialog',
      'cameras',
      'snapshots',
      'walkThrough',
    ],
  },
  { command: 'normal' },
  {
    label: 'Viewports',
    icon: 'viewportFour',
    menu: [
      'viewportSingle',
      'viewportTwoHorizontal',
      'viewportTwoVertical',
      'viewportFour',
      'viewportLinked',
    ],
  },
  { command: 'section', menu: ['section', 'removeSection', 'modelBreak', 'removeBreak'] },
  {
    label: 'Display Style',
    icon: 'styleShaded',
    menu: [
      'styleShadedEdges',
      'styleShaded',
      'styleHiddenRemoved',
      'styleHiddenVisible',
      'styleWireframe',
      'tangentVisible',
      'tangentPhantom',
      'tangentRemoved',
    ],
  },
  {
    label: 'Hide/Show Types',
    icon: 'visibility',
    menu: [
      'typesHideAll',
      'typePlanes',
      'typeAxes',
      'typeTemporaryAxes',
      'typeOrigins',
      'typeCoordinateSystems',
      'typePoints',
      'typeCurves',
      'typeSketches',
      'typeSketchRelations',
      'typeDimensionNames',
      'typeAnnotations',
      'typeLights',
      'typeCameras',
      'typeDecals',
    ],
  },
  { command: 'appearance' },
  { command: 'scene', menu: ['lights', 'realistic', 'cartoon'] },
  { command: 'viewSettings' },
]
export function HeadsUpToolbar() {
  return (
    <Toolbar label="Heads-Up View" className="of-heads-up">
      {controls.map((control, i) => (
        <ToolbarControl key={i} control={{ ...control, variant: 'icon' }} />
      ))}
    </Toolbar>
  )
}
