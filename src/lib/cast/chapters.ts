/** A chapter of a video or a recording: where it starts, in seconds, and its title. */
export interface Marker {
  at: number
  title: string
}

export const MAX_MARKERS = 100
export const MAX_MARKER_TITLE = 100
const MIN_CHAPTERS = 3
const MIN_CHAPTER_S = 10

/** A line that starts with h:mm:ss, mm:ss or m:ss, then the title (after a dash, a bar or a colon, if there is one). */
const CHAPTER_LINE = /^\s*(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?![\d:])\s*(?:[-–—|:]\s*)?(.*)$/

/**
 * A YouTube description's chapters, read by YouTube's rule: lines that start with a time, the first at 0:00, at least three,
 * each at least 10 s after the one before. Anything else is no chapters at all. At most 100, titles cut to 100 characters.
 */
export function parseChapters(description: string): Marker[] {
  const markers: Marker[] = []
  for (const line of description.split(/\r?\n/)) {
    const match = CHAPTER_LINE.exec(line)
    if (!match) continue
    const [, hours, minutes, seconds, rest] = match
    // 1:75 is not a time: the line is text.
    if (Number(seconds) > 59 || (hours !== undefined && Number(minutes) > 59)) continue
    const title = rest.trim().slice(0, MAX_MARKER_TITLE)
    if (!title) continue
    markers.push({ at: Number(hours ?? 0) * 3600 + Number(minutes) * 60 + Number(seconds), title })
    if (markers.length === MAX_MARKERS) break
  }
  if (markers.length < MIN_CHAPTERS || markers[0].at !== 0) return []
  for (let i = 1; i < markers.length; i++) if (markers[i].at - markers[i - 1].at < MIN_CHAPTER_S) return []
  return markers
}

/** The chapter a position is in: the last one that starts at or before it. */
export function chapterAt(markers: readonly Marker[], at: number): Marker | null {
  let found: Marker | null = null
  for (const marker of markers) {
    if (marker.at > at) break
    found = marker
  }
  return found
}

/** A position or a length as a clock shows it: 1:40, or 1:00:00 past the hour. */
export function clockTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds))
  const two = (n: number) => String(n).padStart(2, '0')
  const h = Math.floor(whole / 3600)
  const m = Math.floor(whole / 60) % 60
  return h > 0 ? `${h}:${two(m)}:${two(whole % 60)}` : `${m}:${two(whole % 60)}`
}
