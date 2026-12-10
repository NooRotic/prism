import { clockParts, debugLine, type DebugInput, failureText, qualityLabel, signInLine, stopText } from '../tvText'

const base: DebugInput = { state: 'tuning', sinceTuneMs: 1420, startedInMs: null, report: { engine: 'shaka', step: 'PLAYER_LOADING' }, kind: 'hls', live: true, place: { at: 12, of: 58 } }
const PLAYING = { engine: 'shaka', step: 'PLAYING', width: 1920, height: 1080, bitrate: 6.2e6, bandwidth: 4.1e7, buffered: 8.4, behindLive: 4.1, dropped: 0 }

describe('the debug line', () => {
  it('while tuning: time since the tune, the player’s step, the engine, the kind and the place in the list', () => {
    expect(debugLine(base)).toBe('00:01.42 · PLAYER_LOADING · shaka · hls · ch 12/58')
  })

  it('while playing: the picture, the bitrate, the buffer, the live delay, dropped frames and how long the start took', () => {
    expect(debugLine({ ...base, state: 'playing', report: PLAYING, startedInMs: 2310 })).toBe(
      'PLAYING · 1920×1080 · 6.2 of 41 Mb/s · buf 8.4 s · behind live 4.1 s · dropped 0 · start 2.31 s',
    )
  })

  it('paused says so', () => {
    expect(debugLine({ ...base, state: 'paused', report: { engine: 'shaka', step: 'PAUSE', width: 1280, height: 720 }, startedInMs: 900 })).toBe('PAUSED · 1280×720 · start 0.90 s')
  })

  it('a dead channel leads with the player’s error', () => {
    expect(debugLine({ ...base, state: 'failed', sinceTuneMs: 20_000, report: { engine: 'shaka', step: 'ERROR 905' } })).toBe('ERROR 905 · 00:20.00 · shaka · hls')
  })

  it('leaves out what it does not have', () => {
    const line = debugLine({ ...base, sinceTuneMs: 500, report: { engine: 'shaka', step: null }, place: null })
    expect(line).toBe('00:00.50 · shaka · hls')
    expect(debugLine({ ...base, state: 'playing', report: { engine: 'shaka', step: 'PLAYING', bitrate: 6.2e6 }, startedInMs: null })).toBe('PLAYING · 6.2 Mb/s')
  })

  it('never says NaN, undefined, Infinity or null', () => {
    const odd = { engine: 'shaka', step: null, width: Number.NaN, height: 5, bitrate: Number.POSITIVE_INFINITY, buffered: Number.NaN, dropped: -1 }
    for (const state of ['tuning', 'playing', 'failed', 'buffering'] as const) {
      expect(debugLine({ ...base, state, report: odd, startedInMs: Number.NaN, sinceTuneMs: Number.NaN })).not.toMatch(/NaN|undefined|Infinity|null/)
    }
  })

  it('a slow connection keeps its decimal, and a bandwidth of 0 is not yet known', () => {
    const at = (report: object) => debugLine({ ...base, state: 'playing', report: { engine: 'shaka', step: 'PLAYING', bitrate: 8e5, ...report }, startedInMs: null })
    expect(at({ bandwidth: 4e5 })).toBe('PLAYING · 0.8 of 0.4 Mb/s')
    expect(at({ bandwidth: 0 })).toBe('PLAYING · 0.8 Mb/s')
    expect(at({ bitrate: 0, bandwidth: 0 })).toBe('PLAYING')
    expect(at({ bitrate: 6.2e6, bandwidth: 4.1e7 })).toBe('PLAYING · 6.2 of 41 Mb/s')
  })

  it('a recording is never "behind live"', () => {
    expect(debugLine({ ...base, state: 'playing', live: false, report: PLAYING, startedInMs: 2310 })).not.toContain('behind live')
  })

  it('says nothing with nothing on', () => {
    expect(debugLine({ ...base, state: 'idle' })).toBe('')
  })
})

describe('the clock', () => {
  const at = new Date('2026-11-26T02:47:00Z')

  it('keeps the device’s own 12-hour habit and time zone', () => {
    expect(clockParts(at, 'en-US', 'America/New_York')).toMatchObject({ time: '9:47', period: 'PM' })
  })

  it('and its 24-hour one', () => {
    expect(clockParts(at, 'en-GB', 'Europe/London')).toMatchObject({ time: '02:47', period: null })
  })

  it('midnight on a 24-hour clock is 00:00', () => {
    expect(clockParts(new Date('2026-11-26T00:00:00Z'), 'en-GB', 'Europe/London')).toMatchObject({ time: '00:00', period: null })
  })

  it('midnight is 12, in the morning', () => {
    expect(clockParts(new Date('2026-11-26T05:00:00Z'), 'en-US', 'America/New_York')).toMatchObject({ time: '12:00', period: 'AM' })
  })

  it('gives the hour, the separator and the minutes apart, whatever digits the locale writes', () => {
    expect(clockParts(at, 'en-US', 'America/New_York')).toMatchObject({ hour: '9', separator: ':', minute: '47' })
    for (const locale of ['ar-EG', 'fa-IR', 'fr-CA']) {
      const { hour, separator, minute, time } = clockParts(at, locale, 'UTC')
      expect(separator).not.toMatch(/\p{Nd}/u)
      expect(hour).toMatch(/^\p{Nd}+$/u)
      expect(minute).toMatch(/^\p{Nd}+$/u)
      expect(time).toContain(`${hour}${separator}${minute}`)
    }
  })

  it('works with no locale or zone given', () => {
    expect(clockParts(at).time).toMatch(/^\d{1,2}\D\d{2}$/)
  })
})

describe('qualityLabel', () => {
  it('labels height, and 60 when the player says about 60 frames a second', () => {
    expect(qualityLabel({ engine: 'twitch', step: null, height: 1080, fps: 59 })).toBe('1080p60')
    expect(qualityLabel({ engine: 'shaka', step: null, height: 720 })).toBe('720p')
    expect(qualityLabel({ engine: 'twitch', step: null, height: 1080, fps: 30 })).toBe('1080p')
    expect(qualityLabel({ engine: 'shaka', step: null })).toBeNull()
  })
})

describe('the words for a stopped picture', () => {
  it('says why, without a hint', () => {
    expect(stopText('Vio', 'failed', 'offline')).toBe('Vio is offline')
    expect(stopText('Vio', 'ended', null)).toBe('Vio has finished')
    expect(stopText('Vio', 'failed', 'not-embeddable')).toBe("Vio can't be played on a TV")
    expect(stopText('Vio', 'failed', null)).toBe('Vio is not available right now')
    expect(stopText('Vio', 'failed', 'blocked')).toBe('Vio is not available right now')
  })

  it('says nothing while a picture is on or starting', () => {
    for (const state of ['playing', 'tuning', 'paused', 'buffering', 'idle'] as const) expect(stopText('Vio', state, null)).toBeNull()
  })

  it('says a channel with a content warning has one, unless Twitch says it is offline', () => {
    expect(stopText('Vio', 'failed', null, true)).toBe('Vio has a content warning')
    expect(stopText('Vio', 'failed', 'blocked', true)).toBe('Vio has a content warning')
    expect(stopText('Vio', 'failed', 'offline', true)).toBe('Vio is offline')
    expect(stopText('Vio', 'tuning', null, true)).toBeNull()
  })
})

describe('the message for a picture that is not on', () => {
  it('adds the way on', () => {
    expect(failureText('Vio', 'failed', null)).toBe('Vio is not available right now. Press Up or Down for another channel.')
    expect(failureText('Vio', 'failed', 'offline', true)).toBe('Vio is offline. Press Up or Down for another channel.')
    expect(failureText('Vio', 'ended', null)).toBe('Vio has finished. Press Up or Down for another channel.')
    expect(failureText('Vio', 'playing', null, true)).toBeNull()
  })

  it('explains a content warning the remote cannot reach', () => {
    expect(failureText('Vio', 'failed', null, true)).toBe(
      "Vio has a content warning that Twitch asks you to accept on screen, and the TV remote can't reach it. Watch it on your phone or computer, or press Up or Down for another channel.",
    )
  })
})

describe('the sign-in line', () => {
  const view = { given: true, signedIn: true, user: '1', own: { entries: [], at: 100_000 }, failing: false, ids: new Map<string, string>(), warnings: new Map() }

  it('says nothing on a TV that never got a token', () => {
    expect(signInLine({ ...view, given: false }, 'sent', 140_000, null)).toBeNull()
  })

  it('says where Twitch Live came from, and how old the TV\u2019s own is', () => {
    expect(signInLine(view, 'tv', 140_400, null)).toBe('Twitch Live: TV, 40 s')
    expect(signInLine(view, 'sent', 140_400, null)).toBe('Twitch Live: sent')
  })

  it('says whether raids are followed', () => {
    expect(signInLine(view, 'tv', 100_000, 'on')).toBe('Twitch Live: TV, 0 s · raids: on')
    expect(signInLine(view, 'sent', 100_000, 'failing')).toBe('Twitch Live: sent · raids: failing')
  })
})
