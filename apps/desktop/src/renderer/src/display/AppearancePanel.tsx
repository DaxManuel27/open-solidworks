/** The appearance editor. The sphere and the model show every change before it is made. */
import './display.css'
import { useEffect, useState } from 'react'
import type { Appearance } from '../../../shared/tools.gen'
import { Choice, PanelShell, Section } from '../panels/fields'
import type { TextureInfo } from '../protocol'
import { useStore } from '../store'
import { MappingFields } from './MappingFields'
import { LiveSphere } from './Sphere'
import { ColorField, Slider, TextureField } from './controls'
import { appearanceEdit, useCalm } from './editing'
import { useImports } from './imports'
import { assign, placeLabel, useListing } from './places'
import { appearancePreview, partLook, showLook } from './preview'

const NO_TEXTURES: TextureInfo[] = []

export function AppearancePanel() {
  const [edit] = useState(appearanceEdit)
  const [look, setLook] = useState<Appearance>(edit?.look ?? { name: '' })
  const [placing, setPlacing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [preview, setPreview] = useState<{ show: (a: Appearance) => void } | null>(null)
  const textures = useListing()?.textures ?? NO_TEXTURES
  const close = useStore((s) => s.closePanel)
  const where = useStore((s) => {
    if (!edit?.places.length) return ''
    const label = placeLabel(s, edit.places[0]!)
    return edit.places.length > 1 ? `${label} and ${edit.places.length - 1} more` : label
  })

  // The document may change under the panel, as by undo.
  const own = useStore((s) => s.assembly?.look ?? partLook(s))
  useEffect(() => {
    if (!edit) return
    let live = true
    appearancePreview(edit.places, edit.look).then(
      (show) => live && setPreview({ show }),
      (e: Error) => live && useStore.getState().toast(e.message),
    )
    return () => {
      live = false
    }
  }, [edit, own])
  useEffect(() => preview?.show(look), [preview, look])
  useEffect(() => () => showLook({}), [])
  useCalm(!placing)
  const undoImports = useImports()

  if (!edit) return null
  const set = (a: Partial<Appearance>) => setLook((was) => ({ ...was, ...a }))
  const ok = async () => {
    setSaving(true)
    const done = await assign(edit.places, { appearance: { ...look, name: look.name.trim() } })
    setSaving(false)
    if (done) await close()
  }
  const relief = look.normal_map ? 'normal' : look.bump_map ? 'bump' : 'none'
  const image = look.normal_map ?? look.bump_map
  const laid = !!(look.texture || image)

  return (
    <PanelShell
      title="Appearance"
      onOk={() => void ok()}
      okDisabled={saving || !look.name.trim()}
      onCancel={() => void close().then(undoImports)}
    >
      <LiveSphere look={look} />
      <Section title="Appearance">
        <label className="field">
          <span>Name</span>
          <input
            aria-label="Appearance name"
            value={look.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
        <p className="hint">On: {where}</p>
        <ColorField
          label="Color"
          value={look.color ?? [0.72, 0.74, 0.78]}
          onChange={(color) => set({ color })}
        />
        <Slider
          label="Metalness"
          value={look.metalness ?? 0}
          onChange={(metalness) => set({ metalness })}
        />
        <Slider
          label="Roughness"
          value={look.roughness ?? 0.5}
          onChange={(roughness) => set({ roughness })}
        />
        <Slider
          label="Opacity"
          value={look.opacity ?? 1}
          onChange={(opacity) => set({ opacity })}
        />
      </Section>
      <Section title="Texture">
        <TextureField
          label="Image"
          none="None"
          value={look.texture}
          stored={textures}
          onChange={(texture) => set({ texture })}
        />
        <Choice
          label="Relief"
          value={relief}
          options={[
            { value: 'none', label: 'None' },
            { value: 'normal', label: 'Normal map' },
            { value: 'bump', label: 'Height map' },
          ]}
          onChange={(kind) => {
            const from = image ?? look.texture ?? { type: 'builtin', name: 'hammered' }
            set({
              normal_map: kind === 'normal' ? from : null,
              bump_map: kind === 'bump' ? from : null,
            })
          }}
        />
        {image && (
          <>
            <TextureField
              label="Relief image"
              value={image}
              stored={textures}
              onChange={(t) => set(relief === 'normal' ? { normal_map: t } : { bump_map: t })}
            />
            <Slider
              label="Relief depth"
              max={4}
              step={0.05}
              value={(relief === 'normal' ? look.normal_scale : look.bump_scale) ?? 1}
              onChange={(v) => set(relief === 'normal' ? { normal_scale: v } : { bump_scale: v })}
            />
          </>
        )}
      </Section>
      {laid && (
        <Section title="Mapping">
          <MappingFields
            mapping={look.mapping ?? {}}
            onChange={(mapping) => set({ mapping })}
            placing={placing}
            onPlacing={setPlacing}
          />
        </Section>
      )}
      <Section title="Glass and Lacquer" open={false}>
        <Slider
          label="Transmission"
          value={look.transmission ?? 0}
          onChange={(transmission) => set({ transmission })}
        />
        <Slider
          label="Refractive index"
          min={1}
          max={2.5}
          value={look.ior ?? 1.5}
          onChange={(ior) => set({ ior })}
        />
        <Slider
          label="Clear coat"
          value={look.clearcoat ?? 0}
          onChange={(clearcoat) => set({ clearcoat })}
        />
        <Slider
          label="Coat roughness"
          value={look.clearcoat_roughness ?? 0}
          onChange={(clearcoat_roughness) => set({ clearcoat_roughness })}
        />
      </Section>
      <Section title="Glow" open={false}>
        <ColorField
          label="Glow color"
          value={look.emissive ?? [0, 0, 0]}
          onChange={(emissive) => set({ emissive })}
        />
        <Slider
          label="Glow strength"
          max={10}
          step={0.1}
          value={look.emissive_strength ?? 1}
          onChange={(emissive_strength) => set({ emissive_strength })}
        />
      </Section>
    </PanelShell>
  )
}
