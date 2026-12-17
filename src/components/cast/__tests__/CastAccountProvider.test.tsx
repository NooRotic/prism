import { act, render } from '@testing-library/react'
import { useLayoutEffect } from 'react'
import { STORAGE_KEYS } from '../../../config/storageKeys'
import { useApp } from '../../../contexts/AppContext'
import { getCastConsent, NOT_LOADED, resetCastConsentCache, setCastConsent, SIGNED_OUT } from '../../../lib/cast/castConsent'
import CastAccountProvider from '../CastAccountProvider'
import { useCastAccount, type CastAccount } from '../castAccountContext'

vi.mock('../../../contexts/AppContext', () => ({ useApp: vi.fn() }))

const auth = (token: string | null, id: string | null) =>
  vi.mocked(useApp).mockReturnValue({ state: { auth: { token, user: id === null ? null : { id } } }, dispatch: vi.fn() } as unknown as ReturnType<typeof useApp>)

let account: CastAccount
function Spy() {
  const now = useCastAccount()
  useLayoutEffect(() => {
    account = now
  })
  return null
}
const tree = () => (
  <CastAccountProvider>
    <Spy />
  </CastAccountProvider>
)

beforeEach(() => {
  localStorage.clear()
  resetCastConsentCache()
})

it('remembers the answer for the signed-in account, and asks again when told to', () => {
  auth('token', 'u1')
  render(tree())
  expect(account).toMatchObject({ signedIn: true, answer: 'ask' })
  act(() => account.remember(true))
  expect(account.answer).toBe('share')
  expect(getCastConsent()).toEqual({ share: true, account: 'u1' })
  act(() => account.askAgain())
  expect(account.answer).toBe('ask')
  expect(getCastConsent()).toBeNull()
})

it('remembers a signed-out answer as one, and asks again after signing in', () => {
  auth(null, null)
  const { rerender } = render(tree())
  act(() => account.remember(false))
  expect(getCastConsent()).toEqual({ share: false, account: SIGNED_OUT })
  expect(account).toMatchObject({ signedIn: false, answer: 'keep' })
  auth('token', 'u1')
  rerender(tree())
  expect(account.answer).toBe('ask')
})

it('waits for the profile with an answer in hand, then takes it or asks', () => {
  setCastConsent({ share: true, account: 'u1' })
  auth('token', null)
  const { rerender } = render(tree())
  expect(account).toMatchObject({ signedIn: true, answer: 'wait' })
  auth('token', 'u1')
  rerender(tree())
  expect(account.answer).toBe('share')
  auth('token', 'u2')
  rerender(tree())
  expect(account.answer).toBe('ask')
})

it('writes an answer given before the profile loaded down for the account, once it is known', () => {
  auth('token', null)
  const { rerender } = render(tree())
  act(() => account.remember(true))
  expect(getCastConsent()).toEqual({ share: true, account: NOT_LOADED })
  expect(account.answer).toBe('share')
  auth('token', 'u1')
  rerender(tree())
  expect(account.answer).toBe('share')
  resetCastConsentCache()
  expect(getCastConsent()).toEqual({ share: true, account: 'u1' })
})

it('says whether a Catch up queue is there to send, as it is now', () => {
  auth(null, null)
  render(tree())
  expect(account.hasQueue()).toBe(false)
  localStorage.setItem(STORAGE_KEYS.LOCAL_CATCHUP_QUEUE, JSON.stringify([{ id: 'short', title: 'No video id', thumbnail: '' }]))
  expect(account.hasQueue()).toBe(false)
  localStorage.setItem(STORAGE_KEYS.LOCAL_CATCHUP_QUEUE, JSON.stringify([{ id: 'aqz-KE-bpKQ', title: 'Big Buck Bunny', thumbnail: '' }]))
  expect(account.hasQueue()).toBe(true)
})

it('outside the layout there is nothing to send', () => {
  render(<Spy />)
  expect(account).toMatchObject({ signedIn: false, answer: 'ask' })
  expect(account.hasQueue()).toBe(false)
  expect(() => {
    account.remember(true)
    account.askAgain()
  }).not.toThrow()
  expect(getCastConsent()).toBeNull()
})
