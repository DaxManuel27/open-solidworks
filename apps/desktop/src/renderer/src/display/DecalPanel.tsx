/** Adding a decal, and editing one with the model showing every change. */
import './display.css'
import { useEffect, useState } from 'react'
import type { DecalMask, TextureMapping, TextureRef } from '../../../shared/tools.gen'
import { Choice, PanelShell, RefBox, Section } from '../panels/fields'
import type { Decal, Ref, TextureInfo } from '../protocol'
import { type PickKind, useStore } from '../store'
import { MappingFields } from './MappingFields'
import { ColorField, Slider, TextureField } from './controls'
import { openDecal, useCalm } from './editing'
import { useImports } from './imports'
import { locateFaces } from './places'
import { partLook, showLook } from './preview'

const FACES: PickKind[] = ['face']
const NO_TEXTURES: TextureInfo[] = []

export function DecalPanel(props: { variant?: string }) {
  const [decal] = useState(() =>
    useStore.getState().snapshot?.appearances?.decals.find((d) => String(d.id) === props.variant),
  )
  return decal ? <EditDecal decal={decal} /> : <NewDecal />
}

const useTextures = () => useStore((s) => s.snapshot?.appearances?.textures) ?? NO_TEXTURES

/** Only what a decal can't be without; the core centres it on the first face. */
function NewDecal() {
  const [image, setImage] = useState<TextureRef | null>(null)
  const [faces, setFaces] = useState<Ref[]>(() =>
    useStore.getState().selection.flatMap((s) => (s.pick.kind === 'face' ? [s.ref] : [])),
  )
  const close = useStore((s) => s.closePanel)
  const textures = useTextures()
  const undoImports = useImports()
  const place = async () => {
    const s = useStore.getState()
    // Images with nothing clear in them show whole all the same.
    const mask: DecalMask = { type: image?.type === 'stored' ? 'image_alpha' : 'none' }
    const r = await s.editDisplay('appearance.decal.add', { image, faces, mask })
    if (!r) return
    const added = useStore.getState().snapshot?.appearances?.decals.at(-1)
    await close()
    if (added) openDecal(added.id)
  }
  return (
    <PanelShell
      title="Add Decal"
      onOk={() => void place()}
      okDisabled={!image || !faces.length}
      onCancel={() => void close().then(undoImports)}
    >
      <Section title="Decal">
        <TextureField label="Image" value={image} stored={textures} onChange={setImage} />
        <RefBox
          label="Faces"
          refs={faces}
          onChange={setFaces}
          kinds={FACES}
          active
          onActivate={() => {}}
        />
        <p className="hint">OK puts it on the first face; then size and move it there</p>
      </Section>
    </PanelShell>
  )
}

function EditDecal({ decal }: { decal: Decal }) {
  const [draft, setDraft] = useState(decal)
  const [indices, setIndices] = useState<number[] | null>(null)
  const [active, setActive] = useState<'faces' | 'place' | null>(null)
  const [saving, setSaving] = useState(false)
  const close = useStore((s) => s.closePanel)
  const textures = useTextures()
  const undoImports = useImports()
  const { faces, mask } = draft
  useCalm(!active)
  const set = (d: Partial<Decal>) => {
    setDraft((was) => ({ ...was, ...d }))
    // Any other field ends the choice of faces, and with it their marks.
    if (!d.faces) setActive((was) => (was === 'faces' ? null : was))
  }

  useEffect(() => {
    let live = true
    void locateFaces(faces).then((found) => live && setIndices(found.filter((i) => i !== null)))
    return () => {
      live = false
    }
  }, [faces])
  const own = useStore(partLook)
  useEffect(() => {
    if (!own || !indices) return
    const decals = own.decals.map((d) =>
      d.id === decal.id ? { ...draft, face_indices: indices } : d,
    )
    showLook({ part: { ...own, decals } })
  }, [own, draft, indices, decal.id])
  useEffect(() => () => showLook({}), [])

  const ok = async () => {
    setSaving(true)
    const { id, name, image, mapping, opacity, hidden } = draft
    const r = await useStore.getState().editDisplay('appearance.decal.update', {
      id,
      name: name.trim(),
      image,
      faces,
      mask,
      mapping,
      opacity,
      hidden,
    })
    setSaving(false)
    if (r) await close()
  }
  return (
    <PanelShell
      title="Decal"
      onOk={() => void ok()}
      okDisabled={saving || !draft.name.trim() || !faces.length}
      onCancel={() => void close().then(undoImports)}
    >
      <Section title="Decal">
        <label className="field">
          <span>Name</span>
          <input
            aria-label="Decal name"
            value={draft.name}
            onChange={(e) => set({ name: e.target.value })}
          />
        </label>
        <TextureField
          label="Image"
          value={draft.image}
          stored={textures}
          onChange={(image) => image && set({ image })}
        />
        <RefBox
          label="Faces"
          refs={faces}
          onChange={(refs) => set({ faces: refs })}
          kinds={FACES}
          active={active === 'faces'}
          onActivate={() => setActive('faces')}
        />
        <Slider label="Opacity" value={draft.opacity} onChange={(opacity) => set({ opacity })} />
      </Section>
      <Section title="Mask">
        <Choice
          label="Leave out"
          value={mask.type}
          options={[
            { value: 'none', label: 'Nothing' },
            { value: 'image_alpha', label: 'Clear parts of the image' },
            { value: 'color', label: 'A color' },
          ]}
          onChange={(type) =>
            set({ mask: type === 'color' ? { type, color: [1, 1, 1], tolerance: 0.1 } : { type } })
          }
        />
        {mask.type === 'color' && (
          <>
            <ColorField
              label="Mask color"
              value={mask.color}
              onChange={(color) => set({ mask: { ...mask, color } })}
            />
            <Slider
              label="Tolerance"
              value={mask.tolerance}
              onChange={(tolerance) => set({ mask: { ...mask, tolerance } })}
            />
          </>
        )}
      </Section>
      <Section title="Mapping">
        <MappingFields
          decal
          mapping={draft.mapping}
          onChange={(mapping: TextureMapping) => set({ mapping })}
          onPlaced={(mapping, index, face) =>
            // A decal shows only on its faces.
            set({ mapping, faces: indices?.includes(index) ? faces : [...faces, face] })
          }
          placing={active === 'place'}
          onPlacing={(on) => setActive(on ? 'place' : null)}
        />
      </Section>
    </PanelShell>
  )
}
