/**
 * The sections of the Display tab, in order. Each owns its rows and what
 * they open; the tab draws the heading around them. To take one over, point
 * its entry at a component of your own.
 */
import type { ComponentType } from 'react'
import type { DisplaySettings } from '../protocol'
import { AppearanceRows } from './appearances'
import { CameraRows, addCamera } from '../views/Cameras'
import { SnapshotRows, takeSnapshot } from '../views/Snapshots'
import { DecalRows, addDecal } from './decals'
import { LightRows, SceneRows } from './read-only'

export interface DisplaySection {
  id: string
  title: string
  /** Shown beside the title. */
  count?: (display: DisplaySettings) => number
  Rows: ComponentType
  /** A button in the heading. */
  add?: { label: string; run: () => void }
  /** Parts have it, assemblies don't. */
  partOnly?: boolean
}

export const SECTIONS: DisplaySection[] = [
  { id: 'appearances', title: 'Appearances', Rows: AppearanceRows },
  {
    id: 'decals',
    title: 'Decals',
    Rows: DecalRows,
    add: { label: 'Add Decal', run: addDecal },
    partOnly: true,
  },
  { id: 'scene', title: 'Scene', Rows: SceneRows },
  { id: 'lights', title: 'Lights', count: (d) => d.lights.length, Rows: LightRows },
  {
    id: 'cameras',
    title: 'Cameras',
    count: (d) => d.cameras.length,
    Rows: CameraRows,
    add: { label: 'Add Camera from View', run: () => void addCamera() },
  },
  {
    id: 'snapshots',
    title: 'Snapshots',
    count: (d) => d.snapshots.length,
    Rows: SnapshotRows,
    add: { label: 'Take Snapshot', run: takeSnapshot },
  },
]
