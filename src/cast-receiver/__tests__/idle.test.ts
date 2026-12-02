import { IDLE_CLOSE_MS, idleAction, PAUSED_CLOSE_MS, PAUSED_HIDE_MS } from '../idle'

describe('the TV\'s own idle close', () => {
  it('waits 10 minutes to close, 10 to hide a pause and 30 to close one', () => {
    expect([IDLE_CLOSE_MS, PAUSED_HIDE_MS, PAUSED_CLOSE_MS]).toEqual([600_000, 600_000, 1_800_000])
  })

  it('never times out while a picture plays, starts or buffers', () => {
    for (const state of ['playing', 'tuning', 'buffering'] as const) expect(idleAction(state, true, 0, 99 * 60_000)).toBe('none')
  })

  it('closes after 10 minutes with nothing playing', () => {
    expect(idleAction('idle', false, 0, 599_999)).toBe('none')
    expect(idleAction('idle', false, 0, 600_000)).toBe('close')
    expect(idleAction('failed', true, 0, 600_000)).toBe('close')
    expect(idleAction('ended', true, 0, 600_000)).toBe('close')
  })

  it('counts from the last key, message or change', () => {
    expect(idleAction('idle', false, 300_000, 899_999)).toBe('none')
    expect(idleAction('idle', false, 300_000, 900_000)).toBe('close')
  })

  it('hides the interface after 10 minutes paused and closes after 30', () => {
    expect(idleAction('paused', true, 0, 599_999)).toBe('none')
    expect(idleAction('paused', true, 0, 600_000)).toBe('hide')
    expect(idleAction('paused', true, 0, 1_799_999)).toBe('hide')
    expect(idleAction('paused', true, 0, 1_800_000)).toBe('close')
  })
})
