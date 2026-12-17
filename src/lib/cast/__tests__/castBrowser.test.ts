import { STORAGE_KEYS } from '../../../config/storageKeys'
import { castBrowser, resetCastBrowser } from '../castBrowser'
import { parseToTv } from '../messages'

beforeEach(() => {
  localStorage.clear()
  resetCastBrowser()
})
afterEach(() => vi.restoreAllMocks())

it('makes one random name, keeps it past a reload, and one the TV takes', () => {
  const name = castBrowser()
  expect(castBrowser()).toBe(name)
  resetCastBrowser()
  expect(castBrowser()).toBe(name)
  expect(parseToTv({ v: 1, type: 'forget', browser: name })).toEqual({ v: 1, type: 'forget', browser: name })
  localStorage.clear()
  resetCastBrowser()
  expect(castBrowser()).not.toBe(name)
})

it('replaces a name the TV would not take', () => {
  localStorage.setItem(STORAGE_KEYS.LOCAL_CAST_BROWSER, 'no good')
  expect(castBrowser()).toMatch(/^[0-9a-f]{32}$/)
  expect(localStorage.getItem(STORAGE_KEYS.LOCAL_CAST_BROWSER)).toBe(castBrowser())
})

it('holds until the page closes when storage is blocked', () => {
  for (const method of ['getItem', 'setItem'] as const) {
    vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new Error('blocked')
    })
  }
  expect(castBrowser()).toBe(castBrowser())
})
