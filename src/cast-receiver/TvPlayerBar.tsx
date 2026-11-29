import { clockTime } from './tvText'

interface TvPlayerBarProps {
  name: string
  /** Seconds in, or null before the picture has said. */
  at: number | null
  /** Seconds long, or null while unknown. */
  duration: number | null
  paused: boolean
}

/**
 * The player bar of a VOD or a video (the owner's pick: OK shows it, 2026-11-29). It sits in the band below the squeezed
 * picture; OK pauses or plays, Left / Right seek, Down opens the guide.
 */
export default function TvPlayerBar({ name, at, duration, paused }: TvPlayerBarProps) {
  const done = at !== null && duration !== null && duration > 0 ? Math.min(100, (at / duration) * 100) : 0
  return (
    <section role="status" aria-label="Player" className="tv-bar">
      <p className="tv-bar-name">{name}</p>
      <p className="tv-bar-time">
        {at === null ? '--:--' : clockTime(at)} / {duration === null ? '--:--' : clockTime(duration)} · {paused ? 'Paused' : 'Playing'}
      </p>
      <div className="tv-bar-line" aria-hidden="true">
        <div className="tv-bar-done" style={{ width: `${done}%` }} />
      </div>
      <p className="tv-small">OK {paused ? 'play' : 'pause'} · ◀ 10 s · ▶ 30 s · ▼ guide</p>
    </section>
  )
}
