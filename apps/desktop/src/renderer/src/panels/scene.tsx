/** The scene around the model, and the realistic and cartoon displays. */
import { useEffect, useState } from 'react'
import type { SceneBackground, TextureRef } from '../../../shared/tools.gen'
import { call } from '../core'
import type { AppearanceLibrary, DisplayScene, SceneLibrary } from '../protocol'
import { useStore } from '../store'
import { documentDisplay } from '../viewport/display-state'
import { ColorField, Slider, previewDisplay, storeDisplay } from './display-controls'
import { Check, Choice, LengthField, PanelShell, Section } from './fields'
import './scene.css'

const DEGREES = 180 / Math.PI
/** Choices that are not the name of a library scene. */
const NONE = ' none'
const CUSTOM = ' custom'

const title = (name: string) =>
  name.replaceAll('_', ' ').replace(/^./, (first) => first.toUpperCase())

const BACKGROUNDS: { value: SceneBackground['type']; label: string }[] = [
  { value: 'none', label: 'None' },
  { value: 'color', label: 'Colour' },
  { value: 'gradient', label: 'Gradient' },
  { value: 'image', label: 'Image' },
  { value: 'environment', label: 'Environment' },
]

const sameTexture = (a: TextureRef, b: TextureRef) => JSON.stringify(a) === JSON.stringify(b)

function BackgroundFields({
  open,
  scene,
  images,
  change,
  preview,
}: {
  open: boolean
  scene: DisplayScene
  /** Built-in images. */
  images: string[]
  change: (part: Partial<DisplayScene>) => void
  preview: (part: Partial<DisplayScene>) => void
}) {
  const b = scene.background
  const chosen = (type: SceneBackground['type']): SceneBackground => {
    // Start from the colours that are there.
    const top = b.type === 'gradient' ? b.top : b.type === 'color' ? b.color : null
    const bottom = b.type === 'gradient' ? b.bottom : top
    if (type === 'color') return { type, color: top ?? [0.9, 0.92, 0.95] }
    if (type === 'gradient')
      return { type, top: top ?? [0.93, 0.94, 0.96], bottom: bottom ?? [0.74, 0.77, 0.82] }
    if (type === 'image') return { type, image: { type: 'builtin', name: images[0]! } }
    return { type }
  }
  const addImage = async () => {
    const path = await window.openforge.openDialog('image')
    if (!path) return
    try {
      const { texture } = await call<{ texture: { id: string } }>('appearance.texture.add', {
        path,
      })
      change({ background: { type: 'image', image: { type: 'stored', id: texture.id } } })
    } catch (e) {
      useStore.getState().toast((e as Error).message)
    }
  }
  const choices = images.map((name) => ({
    label: title(name),
    image: { type: 'builtin', name } as TextureRef,
  }))
  if (b.type === 'image' && !choices.some((c) => sameTexture(c.image, b.image)))
    choices.unshift({ label: 'From a file', image: b.image })
  const colors: {
    label: string
    value: [number, number, number]
    as: (c: never) => SceneBackground
  }[] =
    b.type === 'color'
      ? [{ label: 'Colour', value: b.color, as: (color) => ({ type: 'color', color }) }]
      : b.type === 'gradient'
        ? [
            { label: 'Top', value: b.top, as: (top) => ({ ...b, top }) },
            { label: 'Bottom', value: b.bottom, as: (bottom) => ({ ...b, bottom }) },
          ]
        : []
  return (
    <Section title="Background" open={open}>
      <Choice
        label="Show"
        value={b.type}
        options={BACKGROUNDS.filter((o) => o.value !== 'image' || images.length > 0)}
        onChange={(type) => change({ background: chosen(type) })}
      />
      {colors.map(({ label, value, as }) => (
        <ColorField
          key={label}
          label={label}
          value={value}
          onPreview={(c) => preview({ background: as(c as never) })}
          onCommit={(c) => change({ background: as(c as never) })}
        />
      ))}
      {b.type === 'image' && (
        <>
          <Choice
            label="Image"
            value={choices.findIndex((c) => sameTexture(c.image, b.image))}
            options={choices.map((c, value) => ({ value, label: c.label }))}
            onChange={(i) => change({ background: { type: 'image', image: choices[i]!.image } })}
          />
          <button onClick={() => void addImage()}>Open Image…</button>
        </>
      )}
    </Section>
  )
}

/**
 * All of the scene's settings, for a panel or, with the finer ones folded, the
 * Display tab, which has its own heading.
 */
export function SceneSettings({ inTab = false }: { inTab?: boolean }) {
  const display = useStore(documentDisplay)
  const [library, setLibrary] = useState<SceneLibrary | null>(null)
  const [images, setImages] = useState<string[]>([])
  useEffect(() => {
    const failed = (e: Error) => useStore.getState().toast(e.message)
    call<SceneLibrary>('display.scene.library', {}).then(setLibrary, failed)
    call<AppearanceLibrary>('appearance.library', {}).then((l) => setImages(l.textures), failed)
    // A drag that was never let go.
    return () => previewDisplay({})
  }, [])
  if (!display || !library) return null
  const { scene } = display

  const change = (part: Partial<DisplayScene>) =>
    void storeDisplay('display.scene.set', { scene: { ...scene!, ...part } })
  const preview = (part: Partial<DisplayScene>) => previewDisplay({ scene: { ...scene!, ...part } })
  /** A setting of the scene that is dragged. */
  const live = (as: (v: number) => Partial<DisplayScene>) => ({
    onPreview: (v: number) => preview(as(v)),
    onCommit: (v: number) => change(as(v)),
  })
  const known =
    scene &&
    library.scenes.some(
      (s) => s.name === scene.name && JSON.stringify(s) === JSON.stringify({ ...s, ...scene }),
    )
  const main = (
    <>
      <Choice
        label="Scene"
        value={!scene ? NONE : known ? scene.name : CUSTOM}
        options={[
          { value: NONE, label: 'None (app default)' },
          ...(scene && !known ? [{ value: CUSTOM, label: `${scene.name} (changed)` }] : []),
          ...library.scenes.map((s) => ({ value: s.name, label: s.name })),
        ]}
        onChange={(name) =>
          void storeDisplay(
            'display.scene.set',
            name === NONE ? { scene: null } : { library: name },
          )
        }
      />
      <Check
        label="Realistic display"
        value={display.realistic}
        onChange={(realistic) => void storeDisplay('display.options.set', { realistic })}
      />
      <Check
        label="Cartoon display"
        value={display.cartoon}
        onChange={(cartoon) => void storeDisplay('display.options.set', { cartoon })}
      />
    </>
  )
  return (
    <>
      {inTab ? <div className="section-body">{main}</div> : <Section title="Scene">{main}</Section>}
      {scene && (
        <>
          <BackgroundFields
            open={!inTab}
            scene={scene}
            images={images}
            change={change}
            preview={preview}
          />
          <Section title="Environment" open={!inTab}>
            <Choice
              label="Surroundings"
              value={scene.environment}
              options={library.environments.map((value) => ({ value, label: title(value) }))}
              onChange={(environment) => change({ environment })}
            />
            <Slider
              label="Rotation"
              min={-180}
              max={180}
              step={1}
              value={Math.round(scene.environment_rotation * DEGREES)}
              show={(v) => `${v}°`}
              {...live((v) => ({ environment_rotation: v / DEGREES }))}
            />
            <Slider
              label="Brightness"
              min={0}
              max={3}
              step={0.05}
              value={scene.environment_intensity}
              show={(v) => `${Math.round(v * 100)} %`}
              {...live((environment_intensity) => ({ environment_intensity }))}
            />
          </Section>
          <Section title="Floor" open={!inTab}>
            <Check label="Floor" value={scene.floor} onChange={(floor) => change({ floor })} />
            {scene.floor && (
              <>
                <LengthField
                  label="Gap below model"
                  value={scene.floor_offset}
                  min={-1e9}
                  onChange={(floor_offset) => change({ floor_offset })}
                />
                <Check
                  label="Shadows"
                  value={scene.floor_shadows}
                  onChange={(floor_shadows) => change({ floor_shadows })}
                />
                <Slider
                  label="Reflections"
                  min={0}
                  max={1}
                  step={0.05}
                  value={scene.floor_reflectivity}
                  show={(v) => `${Math.round(v * 100)} %`}
                  {...live((floor_reflectivity) => ({ floor_reflectivity }))}
                />
              </>
            )}
          </Section>
        </>
      )}
    </>
  )
}

export function ScenePanel() {
  const close = useStore((s) => s.closePanel)
  return (
    <PanelShell title="Scene" onOk={() => void close()} onCancel={() => void close()}>
      <SceneSettings />
    </PanelShell>
  )
}
