import { fireEvent, render, screen } from '@testing-library/react'
import { NO_CAST } from '../../../lib/cast/castSender'
import type { EmbedChannel } from '../../../lib/cast/messages'
import { tvNow } from '../../../lib/cast/__tests__/tvNow'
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
