import { useEffect, useRef, useState, type RefObject } from 'react'

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Focus for a modal dialog: focus moves inside when it opens (unless an `autoFocus` field already took it), Tab and
 * Shift+Tab cycle inside it, Esc closes it wherever focus is, and focus returns to whatever had it before (the button
 * that opened it) when it closes. When that opener has left the page (a suggestion that went away once the link was
 * saved), or was never focused (Safari and Firefox on macOS do not focus a clicked button), focus goes to `fallback`.
 */
export function useDialogFocus(ref: RefObject<HTMLElement | null>, onClose: () => void, fallback?: RefObject<HTMLElement | null>): void {
  // Read during the first render, before React applies autoFocus inside the dialog, so this is the opener.
  const [opener] = useState(() => (typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null)))
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  }, [onClose])

  useEffect(() => {
    const box = ref.current
    if (!box) return
    // The main button already exists when the box opens; read it now, as the lint rule asks of refs used in cleanup.
    const fallbackNode = fallback?.current ?? null
    const focusables = () => Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE))
    if (!box.contains(document.activeElement)) focusables()[0]?.focus()

    const onKey = (e: KeyboardEvent) => {
      // Esc while an input method is composing text cancels the composition, not the dialog.
      if (e.isComposing) return
      if (e.key === 'Escape') {
        e.preventDefault()
        closeRef.current()
        return
      }
      if (e.key !== 'Tab') return
      const list = focusables()
      if (list.length === 0) return
      const first = list[0]
      const last = list[list.length - 1]
      const active = document.activeElement
      if (e.shiftKey && (active === first || active === box || !box.contains(active))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (active === last || !box.contains(active))) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      const back = opener && opener.isConnected && opener !== document.body ? opener : fallbackNode
      back?.focus()
    }
  }, [ref, opener, fallback])
}
