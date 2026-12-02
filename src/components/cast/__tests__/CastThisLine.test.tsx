import { act, fireEvent, render, renderHook, screen } from '@testing-library/react'
import type { ReactNode } from 'react'
import { NO_CAST, type CastView } from '../../../lib/cast/castSender'
import type { EmbedChannel } from '../../../lib/cast/messages'
import { tvNow } from '../../../lib/cast/__tests__/tvNow'
import CastThisLine from '../CastThisLine'
import { CastContext, type CastApi } from '../castContext'
import { useOnTv } from '../useOnTv'

const TV_KINDS = ['hls', 'dash', 'twitch', 'twitch-vod', 'youtube'] as const
const TWITCH: EmbedChannel = { kind: 'twitch', login: 'vio', name: 'vio', logo: null }
const api = (view: Partial<CastApi>): CastApi =>
  ({
    ...NO_CAST,
    load: vi.fn(),
    start: vi.fn(),
    tune: vi.fn(),
    togglePause: vi.fn(),
    stop: vi.fn(),
    clearEnded: vi.fn(),
    offer: vi.fn(),
    watch: vi.fn(),
    sendLists: vi.fn(),
    sendKey: vi.fn(),
    control: vi.fn(),
    ...view,
  }) as CastApi
const CASTING: Partial<CastView> = { connected: true, device: 'TV', now: tvNow('news', 'News', 'playing'), tvKinds: [...TV_KINDS] }

describe('CastThisLine', () => {
  it("says what the TV plays and puts this page's channel on it, only while casting", () => {
    const cast = api(CASTING)
    const onSent = vi.fn()
    render(
      <CastContext value={cast}>
        <CastThisLine kind="twitch" pick={() => TWITCH} onSent={onSent} />
      </CastContext>,
    )
    expect(screen.getByRole('status')).toHaveTextContent('Your TV is playing News.')
    fireEvent.click(screen.getByRole('button', { name: 'Put this on the TV' }))
    expect(cast.watch).toHaveBeenCalledWith(TWITCH)
    expect(onSent).toHaveBeenCalled()
  })

  it('asks for the channel at the click, so a recording goes from where it is', () => {
    const pick = vi.fn(() => TWITCH)
    render(
      <CastContext value={api(CASTING)}>
        <CastThisLine kind="twitch" pick={pick} onSent={() => {}} />
      </CastContext>,
    )
    expect(pick).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Put this on the TV' }))
    expect(pick).toHaveBeenCalledTimes(1)
  })

  it('says to update the TV app when the TV does not play Twitch', () => {
    render(
      <CastContext value={api({ ...CASTING, tvKinds: null })}>
        <CastThisLine kind="twitch" pick={() => TWITCH} onSent={() => {}} />
      </CastContext>,
    )
    const button = screen.getByRole('button', { name: 'Put this on the TV' })
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute('title', 'Update the TV app')
  })

  it('is nothing while not casting', () => {
    const { container } = render(
      <CastContext value={api({})}>
        <CastThisLine kind="twitch" pick={() => TWITCH} onSent={() => {}} />
      </CastContext>,
    )
    expect(container).toBeEmptyDOMElement()
  })
})

describe('useOnTv', () => {
  function withCast(view: Partial<CastApi>) {
    let current = api(view)
    const wrapper = ({ children }: { children: ReactNode }) => <CastContext value={current}>{children}</CastContext>
    const hook = renderHook(() => useOnTv(), { wrapper })
    return {
      hook,
      change: (next: Partial<CastApi>) => {
        current = api(next)
        hook.rerender()
      },
      cast: () => current,
    }
  }

  it('is on the TV once sent while casting, and back here after Stop', () => {
    const { hook, change } = withCast(CASTING)
    expect(hook.result.current.onTv).toBe(false)
    act(() => hook.result.current.sent())
    expect(hook.result.current.onTv).toBe(true)
    change({ connected: false, endedBySelf: false })
    expect(hook.result.current).toMatchObject({ onTv: false, ended: false })
  })

  it('waits for Play here when the cast ended by itself, and makes no sound before', () => {
    const { hook, change, cast } = withCast(CASTING)
    act(() => hook.result.current.sent())
    change({ connected: false, endedBySelf: true })
    expect(hook.result.current).toMatchObject({ onTv: false, ended: true })
    act(() => hook.result.current.playHere())
    expect(cast().clearEnded).toHaveBeenCalled()
    expect(hook.result.current.ended).toBe(false)
  })
})

describe('what CastThisLine sends', () => {
  it('cuts a long name to what the TV takes, keeping whole characters', () => {
    const cast = api(CASTING)
    const long = '🎮'.repeat(60)
    render(
      <CastContext value={cast}>
        <CastThisLine kind="youtube" pick={() => ({ kind: 'youtube', videoId: 'aqz-KE-bpKQ', name: long, live: false, logo: null, at: 0 })} onSent={() => {}} />
      </CastContext>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Put this on the TV' }))
    expect(cast.watch).toHaveBeenCalledWith(expect.objectContaining({ name: '🎮'.repeat(50) }))
  })

  it('sends nothing the TV would refuse, and leaves the player here', () => {
    const cast = api(CASTING)
    const onSent = vi.fn()
    render(
      <CastContext value={cast}>
        <CastThisLine kind="twitch" pick={() => ({ kind: 'twitch', login: 'x', name: 'x', logo: null })} onSent={onSent} />
      </CastContext>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Put this on the TV' }))
    expect(cast.watch).not.toHaveBeenCalled()
    expect(onSent).not.toHaveBeenCalled()
  })
})
