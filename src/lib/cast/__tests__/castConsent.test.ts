import { STORAGE_KEYS } from '../../../config/storageKeys'
import { castAnswer, getCastConsent, NOT_LOADED, resetCastConsentCache, setCastConsent, SIGNED_OUT, subscribeCastConsent } from '../castConsent'

const KEY = STORAGE_KEYS.LOCAL_CAST_CONSENT
/** Another tab wrote this. */
const elsewhere = (value: string | null) => {
  if (value === null) localStorage.removeItem(KEY)
  else localStorage.setItem(KEY, value)
  window.dispatchEvent(new StorageEvent('storage', { key: KEY }))
}

beforeEach(() => {
  localStorage.clear()
  resetCastConsentCache()
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('what the answer means for the account in use', () => {
  const yes = { share: true, account: 'u1' }
  const no = { share: false, account: 'u1' }

  it('holds for the account it was given for', () => {
    expect(castAnswer(yes, 'u1')).toBe('share')
    expect(castAnswer(no, 'u1')).toBe('keep')
    expect(castAnswer({ share: true, account: SIGNED_OUT }, SIGNED_OUT)).toBe('share')
  })

  it('is asked again without one, for another account, and after signing in or out', () => {
    expect(castAnswer(null, 'u1')).toBe('ask')
    expect(castAnswer(yes, 'u2')).toBe('ask')
    expect(castAnswer(yes, SIGNED_OUT)).toBe('ask')
    expect(castAnswer({ share: true, account: SIGNED_OUT }, 'u1')).toBe('ask')
    expect(castAnswer({ share: true, account: SIGNED_OUT }, NOT_LOADED)).toBe('ask')
  })

  it('waits while the profile that would tell the account is still loading', () => {
    expect(castAnswer(yes, NOT_LOADED)).toBe('wait')
    expect(castAnswer(no, NOT_LOADED)).toBe('wait')
  })

  it('given before the profile loaded, holds then and once it is known, but not after signing out', () => {
    const early = { share: true, account: NOT_LOADED }
    expect(castAnswer(early, NOT_LOADED)).toBe('share')
    expect(castAnswer(early, 'u1')).toBe('share')
    expect(castAnswer(early, SIGNED_OUT)).toBe('ask')
  })
})

describe('remembering it', () => {
  it('lasts past a reload, and can be forgotten', () => {
    setCastConsent({ share: true, account: 'u1' })
    resetCastConsentCache()
    expect(getCastConsent()).toEqual({ share: true, account: 'u1' })
    setCastConsent(null)
    resetCastConsentCache()
    expect(getCastConsent()).toBeNull()
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it('never writes down an answer whose account is not known yet', () => {
    setCastConsent({ share: true, account: NOT_LOADED })
    expect(getCastConsent()).toEqual({ share: true, account: NOT_LOADED })
    resetCastConsentCache()
    expect(getCastConsent()).toBeNull()
  })

  it.each(['', 'not json', 'null', '[]', '"yes"', '{"share":"true","account":"u1"}', '{"share":true}', '{"share":true,"account":7}', '{"share":true,"account":""}'])('reads %j as no answer', (stored) => {
    localStorage.setItem(KEY, stored)
    expect(getCastConsent()).toBeNull()
  })

  it('gives the same object until it changes, as a store must', () => {
    setCastConsent({ share: true, account: 'u1' })
    expect(getCastConsent()).toBe(getCastConsent())
  })

  it('tells its listeners, here and from another tab', () => {
    const listener = vi.fn()
    const off = subscribeCastConsent(listener)
    setCastConsent({ share: true, account: 'u1' })
    expect(listener).toHaveBeenCalledTimes(1)
    elsewhere(null)
    expect(listener).toHaveBeenCalledTimes(2)
    expect(getCastConsent()).toBeNull()
    elsewhere('{"share":false,"account":"u1"}')
    expect(getCastConsent()).toEqual({ share: false, account: 'u1' })
    off()
    elsewhere(null)
    expect(listener).toHaveBeenCalledTimes(3)
  })

  it('sees what another tab did while this page was not listening, or was kept aside for the Back button', () => {
    setCastConsent({ share: true, account: 'u1' })
    subscribeCastConsent(() => {})()
    localStorage.removeItem(KEY) // taken back elsewhere, and nothing here heard it
    const listener = vi.fn()
    const off = subscribeCastConsent(listener)
    expect(getCastConsent()).toBeNull()
    localStorage.setItem(KEY, '{"share":true,"account":"u1"}')
    window.dispatchEvent(new Event('pageshow'))
    expect(listener).toHaveBeenCalled()
    expect(getCastConsent()).toEqual({ share: true, account: 'u1' })
    off()
  })

  it('keeps an answer that is only in memory when it looks at storage again', () => {
    setCastConsent({ share: true, account: NOT_LOADED })
    const off = subscribeCastConsent(() => {})
    window.dispatchEvent(new Event('pageshow'))
    expect(getCastConsent()).toEqual({ share: true, account: NOT_LOADED })
    off()
  })

  it('holds until the page closes when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    expect(getCastConsent()).toBeNull()
    expect(() => setCastConsent({ share: true, account: 'u1' })).not.toThrow()
    expect(getCastConsent()).toEqual({ share: true, account: 'u1' })
  })
})
