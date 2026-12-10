import ChannelPicture from '../components/streams/ChannelPicture'
import CountryFlag from '../components/streams/CountryFlag'
import type { GuidePosition } from '../lib/cast/remote'
import type { GuideGroup } from '../lib/cast/surf'
import TvRing from './TvRing'
import { tvPixels } from './tvPixels'

/** Rows on screen. A group can hold thousands, so only these are drawn. */
const ROWS = 7

interface TvGuideProps {
  groups: GuideGroup[]
  at: GuidePosition
  playingId: string | null
  /** Whether a live Twitch channel carries a content warning: its row says so after its game. */
  isWarned?: (login: string) => boolean
}

/** The channel list, beside the picture that plays on. The remote moves it; nothing here takes focus. */
export default function TvGuide({ groups, at, playingId, isWarned }: TvGuideProps) {
  const group = groups[at.group]
  const count = group.entries.length
  const first = Math.max(0, Math.min(at.row - Math.floor(ROWS / 2), count - ROWS))
  const platform = group.key === 'twitch-live' ? 'Twitch' : group.key === 'youtube' ? 'YouTube' : 'HLS / DASH'

  return (
    <TvRing as="aside" className="tv-guide">
      <p className="tv-guide-platform">{platform}</p>
      <p className="tv-guide-group">
        <span aria-hidden="true">◂</span>
        {group.key === 'favorites' && (
          <span aria-hidden="true" className="tv-heart">
            ♥
          </span>
        )}
        <span className="tv-guide-label">{group.label}</span>
        <span aria-hidden="true">▸</span>
      </p>
      <ul role="listbox" aria-label={group.label} className="tv-rows">
        {group.entries.slice(first, first + ROWS).map((entry, index) => {
          const selected = first + index === at.row
          const playing = entry.id === playingId
          const { kind } = entry.channel
          const platform = kind === 'twitch' || kind === 'twitch-vod' ? ' tv-row-twitch' : kind === 'youtube' ? ' tv-row-youtube' : ''
          const warned = entry.channel.kind === 'twitch' && isWarned?.(entry.channel.login) === true
          return (
            <li key={entry.id} role="option" aria-selected={selected} aria-current={playing ? 'true' : undefined} className={`tv-row${platform}`}>
              {entry.stream === null && entry.logo !== null ? (
                <img src={entry.logo} alt="" width={tvPixels(44)} height={tvPixels(44)} className="tv-row-logo" />
              ) : (
                <ChannelPicture stream={entry.stream ?? { id: entry.id, name: entry.name, logo: null }} size={tvPixels(44)} />
              )}
              <span className="tv-row-name">
                {entry.name}
                {(entry.detail || warned) && (
                  // The game shortens in a narrow guide; the mark after it is kept whole (tv.css).
                  <span className="tv-row-detail">
                    {entry.detail && <span className="tv-row-game">{entry.detail}</span>}
                    {warned && <span className="tv-row-warning">{entry.detail ? ' · ' : ''}⚠ Content warning</span>}
                  </span>
                )}
              </span>
              <CountryFlag code={entry.stream?.country ?? null} size={tvPixels(32)} />
              {playing && (
                <span aria-hidden="true" className="tv-row-playing">
                  ▶
                </span>
              )}
            </li>
          )
        })}
      </ul>
      <p className="tv-small tv-guide-foot">
        {at.row + 1} of {count} · OK watch · Back close
      </p>
    </TvRing>
  )
}
