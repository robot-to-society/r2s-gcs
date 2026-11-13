import { useRef, type MouseEvent } from 'react'

/** Click selects; Ctrl / ⌘ + click toggles the multi-selection. macOS delivers Ctrl+left-click as
 * a contextmenu event (and some browsers then also fire a click): handle it there, suppress the
 * menu, and swallow the follow-up click so the vehicle is not toggled twice. */
export function useModifierToggle(sysid: number, onSelect: (sysid: number) => void, onToggle?: (sysid: number) => void) {
  const toggledByMenu = useRef(false)
  const onClick = (e: MouseEvent) => {
    const toggle = (e.ctrlKey || e.metaKey) && onToggle
    if (toggle && toggledByMenu.current) {
      toggledByMenu.current = false
      return
    }
    if (toggle) onToggle(sysid)
    else onSelect(sysid)
  }
  const onContextMenu = (e: MouseEvent) => {
    if (!e.ctrlKey || e.button !== 0 || !onToggle) return
    e.preventDefault()
    toggledByMenu.current = true
    onToggle(sysid)
  }
  return { onClick, onContextMenu }
}
