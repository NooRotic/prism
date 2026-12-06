import { sortNewestLiveFirst } from '../sortLiveFollows'
import { isLogin, MAX_LIST, nameOf, safeLogo, type TwitchListEntry } from './messages'

/**
 * Twitch Live as PRISM gives it to the TV, shared by the computer (from the rail's follows) and by a signed-in TV (from its
 * own fetch). Nothing here may import the site's Twitch client: the TV's build takes this file too.
 */

/** How often who is live is fetched again: the rail on the computer, and a signed-in TV. */
export const LIVE_REFRESH_MS = 60_000

/** One live channel, as either side has it before it is checked. */
export interface LiveRow {
  login: string
  name: string | null
  game: string | null
  /** Twitch's stream picture, with `{width}` and `{height}` in its address. */
  thumbnail: string | null
  startedAt: string | null
}

/** The rows as the TV's Twitch Live: newest live first, checked by the TV's own rules, at most `MAX_LIST`. */
export function toTwitchLive(rows: LiveRow[]): TwitchListEntry[] {
  return sortNewestLiveFirst(rows)
    .map((row): TwitchListEntry | null => {
      const login = row.login.toLowerCase()
      const picture = row.thumbnail ? row.thumbnail.replace('{width}', '320').replace('{height}', '180') : null
      return isLogin(login) ? { login, name: nameOf(row.name) ?? login, game: nameOf(row.game), logo: safeLogo(picture) } : null
    })
    .filter((entry): entry is TwitchListEntry => entry !== null)
    .slice(0, MAX_LIST)
}
