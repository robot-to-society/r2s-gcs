// Vehicle selection model: the ids in click order; the primary (last) drives the single-vehicle panels.
import { useCallback, useMemo, useState } from 'react'

export interface Selection {
  readonly ids: readonly number[]
}

export const EMPTY_SELECTION: Selection = { ids: [] }

export function single(sysid: number | null): Selection {
  return sysid === null ? EMPTY_SELECTION : { ids: [sysid] }
}

export function toggle(s: Selection, sysid: number): Selection {
  return s.ids.includes(sysid) ? { ids: s.ids.filter((id) => id !== sysid) } : { ids: [...s.ids, sysid] }
}

export function primary(s: Selection): number | null {
  return s.ids.length > 0 ? s.ids[s.ids.length - 1] : null
}

export function isMulti(s: Selection): boolean {
  return s.ids.length >= 2
}

export function collapse(s: Selection): Selection {
  return single(primary(s))
}

/** Drops ids that no longer exist; returns `s` itself when nothing is dropped. */
export function prune(s: Selection, exists: (sysid: number) => boolean): Selection {
  const ids = s.ids.filter(exists)
  return ids.length === s.ids.length ? s : { ids }
}

export interface UseSelection {
  readonly selected: number | null
  readonly picked: ReadonlySet<number>
  readonly multi: boolean
  readonly setSelected: (sysid: number | null) => void
  readonly toggleSelected: (sysid: number) => void
  readonly collapseSelection: () => void
}

export function useSelection(exists: (sysid: number) => boolean): UseSelection {
  const [raw, setRaw] = useState<Selection>(EMPTY_SELECTION)
  const sel = prune(raw, exists)
  // Commit the pruned value so a vehicle that reappears later does not silently rejoin (prune returns `raw` itself when unchanged, so no loop).
  if (sel !== raw) setRaw(sel)
  const setSelected = useCallback((sysid: number | null) => setRaw(single(sysid)), [])
  const toggleSelected = useCallback((sysid: number) => setRaw((s) => toggle(prune(s, exists), sysid)), [exists])
  const collapseSelection = useCallback(() => setRaw((s) => collapse(prune(s, exists))), [exists])
  const picked = useMemo(() => new Set(sel.ids), [sel])
  return { selected: primary(sel), picked, multi: isMulti(sel), setSelected, toggleSelected, collapseSelection }
}
