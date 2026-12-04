import { MAX_LIST } from '../messages'
import { toTwitchLive, type LiveRow } from '../twitchLive'

const row = (login: string, startedAt: string | null = null, rest: Partial<LiveRow> = {}): LiveRow => ({ login, name: login.toUpperCase(), game: null, thumbnail: null, startedAt, ...rest })

describe('toTwitchLive', () => {
  it('keeps the login lowercase, and drops a row whose login is not a login', () => {
    expect(toTwitchLive([row('Vio'), row('no spaces'), row('ab')]).map((e) => e.login)).toEqual(['vio'])
  })

  it('names a channel by its login when its name is unusable', () => {
    expect(toTwitchLive([row('vio', null, { name: '' })])[0].name).toBe('vio')
    expect(toTwitchLive([row('vio', null, { name: null })])[0].name).toBe('vio')
  })

  it('takes the stream picture at 320 x 180, from Twitch only', () => {
    const [ok, elsewhere] = toTwitchLive([
      row('vio', null, { thumbnail: 'https://static-cdn.jtvnw.net/previews-ttv/live_user_vio-{width}x{height}.jpg', game: 'Just Chatting' }),
      row('cleo', null, { thumbnail: 'https://evil.test/{width}x{height}.jpg' }),
    ])
    expect(ok).toEqual({ login: 'vio', name: 'VIO', game: 'Just Chatting', logo: 'https://static-cdn.jtvnw.net/previews-ttv/live_user_vio-320x180.jpg' })
    expect(elsewhere.logo).toBeNull()
  })

  it('puts the channel that went live most recently first, ties in the order given', () => {
    const rows = [row('old', '2026-12-03T10:00:00Z'), row('tie_a', '2026-12-03T11:00:00Z'), row('tie_b', '2026-12-03T11:00:00Z'), row('new', '2026-12-03T12:00:00Z'), row('unknown')]
    expect(toTwitchLive(rows).map((e) => e.login)).toEqual(['new', 'tie_a', 'tie_b', 'old', 'unknown'])
  })

  it('keeps at most the list a TV takes', () => {
    const rows = Array.from({ length: 250 }, (_, i) => row(`chan_${i}`))
    expect(toTwitchLive(rows)).toHaveLength(MAX_LIST)
  })
})
