import { fireEvent, render, screen } from '@testing-library/react'
import { NO_CAST } from '../../../lib/cast/castSender'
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
