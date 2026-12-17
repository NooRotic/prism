import { act, render } from '@testing-library/react'
import { STORAGE_KEYS } from '../../../config/storageKeys'
import { useApp } from '../../../contexts/AppContext'
import { useFollowedChannels } from '../../../hooks/useFollowedChannels'
import { resetCastBrowser } from '../../../lib/cast/castBrowser'
import { resetCastConsentCache, setCastConsent, SIGNED_OUT, subscribeCastConsent, type CastConsent } from '../../../lib/cast/castConsent'
import { createCastSender } from '../../../lib/cast/castSender'
import { CAST_NAMESPACE } from '../../../lib/cast/messages'
import { installFakeCast, type FakeCast } from '../../../lib/cast/__tests__/fakeCast'
import CastAccountProvider from '../CastAccountProvider'
import CastLists from '../CastLists'
import CastProvider from '../CastProvider'

vi.mock('../../../contexts/AppContext', () => ({ useApp: vi.fn() }))
vi.mock('../../../hooks/useFollowedChannels', () => ({ useFollowedChannels: vi.fn() }))

const TOKEN = 'abcdefghij0123456789abcdefghij'
const CAPS = { v: 1, type: 'caps', tv: 2, kinds: ['hls', 'dash', 'twitch', 'twitch-vod', 'youtube'], accepts: ['twitch-sign-in', 'forget'] }
const YES: CastConsent = { share: true, account: 'u1' }
const NO: CastConsent = { share: false, account: 'u1' }

let fake: FakeCast
let redraw: () => void

/** What the TV was told of the account, by kind. */
const toTv = () => fake.sendMessage.mock.calls.filter(([namespace]) => namespace === CAST_NAMESPACE).map(([, data]) => data as { type: string; token?: string | null })
const types = () => toTv().map((message) => message.type)
const auth = (token: string | null, id: string | null) =>
  vi.mocked(useApp).mockReturnValue({ state: { auth: { token, user: id === null ? null : { id } } }, dispatch: vi.fn() } as unknown as ReturnType<typeof useApp>)

/** The layout's casting, on a TV that takes everything; the answer was given before. */
function casting(consent: CastConsent | null, caps: object = CAPS) {
  if (consent) setCastConsent(consent)
  const sender = createCastSender()
  const tree = () => (
    <CastProvider sender={sender}>
      <CastAccountProvider>
        <CastLists />
      </CastAccountProvider>
    </CastProvider>
  )
  const { rerender } = render(tree())
  redraw = () => rerender(tree())
  act(() => {
    sender.load()
    fake.sdkReady()
    fake.castState('NOT_CONNECTED')
    fake.sessionStarted('Living room')
    fake.message(caps)
  })
}
const answerElsewhere = (consent: CastConsent | null) =>
  act(() => {
    if (consent) localStorage.setItem(STORAGE_KEYS.LOCAL_CAST_CONSENT, JSON.stringify(consent))
    else localStorage.removeItem(STORAGE_KEYS.LOCAL_CAST_CONSENT)
    window.dispatchEvent(new StorageEvent('storage', { key: STORAGE_KEYS.LOCAL_CAST_CONSENT }))
  })

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetCastConsentCache()
  resetCastBrowser()
  document.head.innerHTML = ''
  fake = installFakeCast()
  auth(TOKEN, 'u1')
  const vio = { broadcaster_id: 'vio', broadcaster_login: 'vio', broadcaster_name: 'vio', followed_at: '', isLive: true }
  // The same rows from render to render, as the real store gives them.
  vi.mocked(useFollowedChannels).mockReturnValue({ data: [vio] } as unknown as ReturnType<typeof useFollowedChannels>)
  localStorage.setItem(STORAGE_KEYS.LOCAL_CATCHUP_QUEUE, JSON.stringify([{ id: 'aqz-KE-bpKQ', title: 'Big Buck Bunny', thumbnail: '' }]))
})
afterEach(() => vi.unstubAllGlobals())

it('with a yes for this account, the TV gets the sign-in and both lists', () => {
  casting(YES)
  expect(types().sort()).toEqual(['lists', 'twitch-sign-in'])
  expect(toTv()).toContainEqual(expect.objectContaining({ type: 'lists', twitchLive: [expect.objectContaining({ login: 'vio' })], youtube: [expect.objectContaining({ videoId: 'aqz-KE-bpKQ' })] }))
})

it.each([
  ['a yes for another account', { share: true, account: 'u2' }],
  ['a yes given while signed out', { share: true, account: SIGNED_OUT }],
] as const)('with %s, the TV is told nothing at all', (_name, consent) => {
  casting(consent)
  expect(types()).toEqual([])
})

it.each([
  ['no answer', null],
  ['a no', NO],
] as const)('with %s, the TV gets nothing of the account, and is told once to drop what this browser gave it before', (_name, consent) => {
  casting(consent)
  act(() => fake.message(CAPS)) // the TV says it twice per connection
  expect(toTv()).toEqual([{ v: 1, type: 'forget', browser: localStorage.getItem(STORAGE_KEYS.LOCAL_CAST_BROWSER) }])
})

it('a yes taken back while no page was casting reaches the TV with the next cast, whatever is answered then', () => {
  casting(YES)
  act(() => fake.sessionEnded()) // the TV plays on with the account
  fake.sendMessage.mockClear()
  act(() => setCastConsent(null))
  act(() => setCastConsent(NO))
  expect(types()).toEqual([])
  act(() => {
    fake.sessionStarted('Living room')
    fake.message(CAPS)
  })
  expect(types()).toEqual(['forget'])
})

it('back from a page outside the layout (/admin), a yes taken back meanwhile sends nothing, not even for a moment', () => {
  setCastConsent(YES)
  subscribeCastConsent(() => {})() // the layout was here, and left
  localStorage.removeItem(STORAGE_KEYS.LOCAL_CAST_CONSENT) // another tab: nobody here heard it
  const sender = createCastSender()
  sender.load()
  fake.sdkReady()
  fake.castState('NOT_CONNECTED')
  fake.sessionStarted('Living room')
  fake.message(CAPS)
  render(
    <CastProvider sender={sender}>
      <CastAccountProvider>
        <CastLists />
      </CastAccountProvider>
    </CastProvider>,
  )
  expect(types()).toEqual(['forget'])
})

it('asks nothing of a TV from before the message', () => {
  casting(NO, { ...CAPS, accepts: ['twitch-sign-in'] })
  expect(types()).toEqual([])
})

it('waits for the profile: nothing goes until the account is known to be the one that said yes', () => {
  auth(TOKEN, null)
  casting(YES)
  expect(types()).toEqual([])
  auth(TOKEN, 'u1')
  act(redraw)
  expect(types().sort()).toEqual(['lists', 'twitch-sign-in'])
})

it('taken back, here or in another tab, this tab tells the TV once and sends nothing after', () => {
  casting(YES)
  fake.sendMessage.mockClear()
  answerElsewhere(null)
  expect(types()).toEqual(['forget'])
  act(redraw)
  expect(types()).toEqual(['forget'])
  act(() => fake.sessionEnded())
  act(() => {
    fake.sessionResumed('Living room')
    fake.message(CAPS)
  })
  expect(types()).toEqual(['forget', 'forget']) // a new connection is told again, and gets nothing else
})

it('a yes that becomes a no is taken back too', () => {
  casting(YES)
  fake.sendMessage.mockClear()
  answerElsewhere(NO)
  expect(types()).toEqual(['forget'])
})

it('signing out is not taking it back: the TV drops the sign-in and keeps its lists, and the next TV gets neither', () => {
  casting(YES)
  fake.sendMessage.mockClear()
  auth(null, null)
  act(redraw)
  expect(toTv()).toEqual([expect.objectContaining({ type: 'twitch-sign-in', token: null })])
  act(() => {
    fake.sessionEnded()
    fake.sessionResumed('Bedroom')
    fake.message(CAPS)
  })
  expect(toTv()).toHaveLength(1)
})

it('a yes while casting sends it all at once', () => {
  casting(null)
  fake.sendMessage.mockClear()
  act(() => setCastConsent(YES))
  expect(types().sort()).toEqual(['lists', 'twitch-sign-in'])
})
