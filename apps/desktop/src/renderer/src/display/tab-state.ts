/** What the Display tab keeps while a panel or another tab is in its place. */
import { useEffect } from 'react'
import { create } from 'zustand'
import { useStore } from '../store'

interface TabState {
  /** Headings that are folded, by section id. */
  closed: Record<string, boolean>
  category: string
  /** The one selected row of all sections. */
  row: string | null
}

export const useTab = create<TabState>(() => ({ closed: {}, category: 'Metal', row: null }))

export const selectRow = (row: string | null): void => useTab.setState({ row })

/** Drop the selected row and what it marks in the viewport. */
export function unselectRow(): void {
  selectRow(null)
  void useStore.getState().setHighlights([])
}

/** Run `remove` when Delete is pressed with a row selected. */
export function useDeleteKey(remove: (row: string) => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes((e.target as HTMLElement).tagName)) return
      const { row } = useTab.getState()
      if ((e.key === 'Delete' || e.key === 'Backspace') && row !== null) remove(row)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [remove])
}
