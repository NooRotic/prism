import { chapterAt, type Marker } from '../lib/cast/chapters'
import { clockTime } from './tvText'

interface TvPlayerBarProps {
  name: string
  /** Seconds in, or null before the picture has said. */
  at: number | null
  /** Seconds long, or null while unknown. */
  duration: number | null
  paused: boolean
  /** The video's chapters: a tick on the line for each, and the one playing named. */
  markers: readonly Marker[]
}

/**
 * The player bar of a VOD or a video (the owner's pick: OK shows it, 2026-11-29). It sits in the band below the squeezed
 * picture, in two rows: the name, the chapter and the time; the progress line and the keys. OK pauses or plays, Left / Right
 * seek, Down opens the guide.
 */
export default function TvPlayerBar({ name, at, duration, paused, markers }: TvPlayerBarProps) {
  const length = duration !== null && duration > 0 ? duration : null
  const done = at !== null && length !== null ? Math.min(100, (at / length) * 100) : 0
  const chapter = at === null ? null : chapterAt(markers, at)
  return (
    <section role="status" aria-label="Player" className="tv-bar">
      <div className="tv-bar-row">
        <p className="tv-bar-title">
          <span className="tv-bar-name">{name}</span>
          {chapter && <span className="tv-bar-chapter">{` · ${chapter.title}`}</span>}
        </p>
        <p className="tv-bar-time">
          {at === null ? '--:--' : clockTime(at)} / {length === null ? '--:--' : clockTime(length)} · {paused ? 'Paused' : 'Playing'}
        </p>
      </div>
      <div className="tv-bar-row">
        <div className="tv-bar-line" aria-hidden="true">
          <div className="tv-bar-done" style={{ width: `${done}%` }} />
          {length !== null &&
            markers
              .filter((marker) => marker.at <= length)
              .map((marker) => <div key={marker.at} className="tv-bar-tick" style={{ left: `${(marker.at / length) * 100}%` }} />)}
        </div>
        <p className="tv-bar-hint tv-small">OK {paused ? 'play' : 'pause'} · ◀ 10 s · ▶ 30 s · ▼ guide</p>
      </div>
    </section>
  )
}
