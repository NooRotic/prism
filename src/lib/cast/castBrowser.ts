import { STORAGE_KEYS } from '../../config/storageKeys'
import { isBrowserName } from './messages'

/**
 * A random name for this browser, told only to the TV along with what the viewer shares and with "forget". Cast gives a page a
 * new sender id on every load, so without it the TV could not tell a reloaded page, or another tab, from another viewer.
 */

let name: string | null = null

function randomName(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The same name until this browser's storage is cleared; with storage blocked, until the page closes. */
export function castBrowser(): string {
  if (name !== null) return name
  try {
    const stored = localStorage.getItem(STORAGE_KEYS.LOCAL_CAST_BROWSER)
    if (isBrowserName(stored)) return (name = stored)
  } catch {
    /* blocked: the name below lasts as long as the page */
  }
  name = randomName()
  try {
    localStorage.setItem(STORAGE_KEYS.LOCAL_CAST_BROWSER, name)
  } catch {
    /* blocked or full, as above */
  }
  return name
}

/** Forgets what was read from storage. For tests. */
export function resetCastBrowser(): void {
  name = null
}
