import { fireEvent, render, screen } from '@testing-library/react'
import { NO_CAST } from '../../../lib/cast/castSender'
import type { EmbedChannel } from '../../../lib/cast/messages'
import { tvNow } from '../../../lib/cast/__tests__/tvNow'
import { CastAccountContext, type CastAccount } from '../castAccountContext'
import CastPanel from '../CastPanel'
import { CastContext, type CastApi } from '../castContext'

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

it("pauses a Twitch or YouTube channel through PRISM's own message, not Cast's media controls", () => {
  const cast = api({ connected: true, device: 'TV', now: tvNow('vio', 'vio', 'playing', { kind: 'twitch' }) })
  render(
    <CastContext value={cast}>
      <CastPanel refused={null} />
    </CastContext>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Pause' }))
  expect(cast.control).toHaveBeenCalledWith('pause')
  expect(cast.togglePause).not.toHaveBeenCalled()
})

it("keeps Cast's own play / pause for a stream", () => {
  const cast = api({ connected: true, device: 'TV', now: tvNow('news', 'News', 'paused') })
  render(
    <CastContext value={cast}>
      <CastPanel refused={null} />
    </CastContext>,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Play' }))
  expect(cast.togglePause).toHaveBeenCalled()
  expect(cast.control).not.toHaveBeenCalled()
})

const FILM: EmbedChannel = { kind: 'youtube', videoId: 'aqz-KE-bpKQ', name: 'Big Buck Bunny', live: false, logo: null, at: 0, markers: [{ at: 0, title: 'Start' }, { at: 90, title: 'Part one' }, { at: 725, title: 'Part two' }] }

it("shows the TV's position, progress and chapter for a video, and says when the bar is open on the TV", () => {
  const now = tvNow('aqz-KE-bpKQ', 'Big Buck Bunny', 'playing', { kind: 'youtube', at: 100, duration: 3600, ui: 'bar' })
  render(
    <CastContext value={api({ connected: true, device: 'TV', now, sent: FILM })}>
      <CastPanel refused={null} />
    </CastContext>,
  )
  expect(screen.getByText('1:40 / 1:00:00')).toBeInTheDocument()
  expect(screen.getByText('Part one')).toBeInTheDocument()
  expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100')
  expect(screen.getByText('Player bar open on the TV')).toBeInTheDocument()
})

it('names no chapter for a video that was not sent from here', () => {
  const now = tvNow('dQw4w9WgXcQ', 'Another', 'playing', { kind: 'youtube', at: 100, duration: 3600, ui: null })
  render(
    <CastContext value={api({ connected: true, device: 'TV', now, sent: FILM })}>
      <CastPanel refused={null} />
    </CastContext>,
  )
  expect(screen.getByText('1:40 / 1:00:00')).toBeInTheDocument()
  expect(screen.queryByText('Part one')).toBeNull()
  expect(screen.queryByText('Player bar open on the TV')).toBeNull()
})

it('shows no position for a live channel', () => {
  render(
    <CastContext value={api({ connected: true, device: 'TV', now: tvNow('vio', 'vio', 'playing', { kind: 'twitch' }) })}>
      <CastPanel refused={null} />
    </CastContext>,
  )
  expect(screen.queryByRole('progressbar')).toBeNull()
})

describe("the viewer's account on this TV", () => {
  const account = (value: Partial<CastAccount>): CastAccount => ({ signedIn: true, hasQueue: () => false, answer: 'ask', remember: vi.fn(), askAgain: vi.fn(), ...value })
  const show = (mine: CastAccount, view: Partial<CastApi> = {}) =>
    render(
      <CastContext value={api({ connected: true, device: 'Living room', tvKinds: ['hls', 'dash', 'twitch', 'twitch-vod', 'youtube'], now: tvNow('vio', 'vio', 'playing', { kind: 'twitch' }), ...view })}>
        <CastAccountContext value={mine}>
          <CastPanel refused={null} />
        </CastAccountContext>
      </CastContext>,
    )
  const off = () => screen.queryByRole('button', { name: 'Take it off this TV' })
  const use = () => screen.queryByRole('button', { name: /^Use my (account|queue) on this TV$/ })

  it('says when the TV has it, and takes it off', () => {
    const mine = account({ answer: 'share' })
    show(mine)
    expect(screen.getByText('This TV is using your Twitch account and lists.')).toBeInTheDocument()
    expect(use()).toBeNull()
    fireEvent.click(off() as HTMLElement)
    expect(mine.askAgain).toHaveBeenCalledTimes(1)
    expect(mine.remember).not.toHaveBeenCalled()
  })

  it('signed out, speaks of the queue alone', () => {
    show(account({ signedIn: false, answer: 'share' }))
    expect(screen.getByText('This TV may use your Catch up queue.')).toBeInTheDocument()
    expect(screen.queryByText(/Twitch account/)).toBeNull()
    expect(off()).not.toBeNull()
  })

  it.each(['ask', 'keep'] as const)('with the answer %s, offers it through the same question', (answer) => {
    const mine = account({ answer })
    show(mine)
    expect(off()).toBeNull()
    fireEvent.click(use() as HTMLElement)
    expect(mine.remember).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toHaveTextContent('live follows to Living room, and your Catch up queue once you have one.')
    fireEvent.click(screen.getByRole('button', { name: 'Use my account' }))
    expect(mine.remember).toHaveBeenCalledExactlyOnceWith(true)
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('signed out, offers the queue by its own name', () => {
    show(account({ signedIn: false, hasQueue: () => true }))
    fireEvent.click(screen.getByRole('button', { name: 'Use my queue on this TV' }))
    expect(screen.getByRole('dialog')).toHaveTextContent('PRISM will send your Catch up queue to Living room.')
  })

  it('closing the question changes nothing', () => {
    const mine = account({ answer: 'keep' })
    show(mine)
    fireEvent.click(use() as HTMLElement)
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(mine.remember).not.toHaveBeenCalled()
  })

  it.each([
    ['the profile is still loading', account({ answer: 'wait' }), {}],
    ['there is nothing to send', account({ signedIn: false }), {}],
    ['the TV plays no Twitch', account({ answer: 'share' }), { tvKinds: null }],
  ] as const)('says nothing while %s', (_name, mine, view) => {
    show(mine, view)
    expect(off()).toBeNull()
    expect(use()).toBeNull()
  })
})
