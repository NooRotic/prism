/**
 * Squeeze-back (the owner's pick, 2026-11-29): whenever PRISM shows something while a picture plays, the picture shrinks
 * and PRISM draws beside it, never over it. Twitch pauses when anything covers its frame (the lab, findings 6); YouTube
 * gets the same layout so there is one look. The picture is resized by its real box, never by a CSS scale or a fade (those
 * count as hidden too). Numbers are percent of the screen; the screen is 16:9, so a 16:9 picture is as tall as it is wide.
 */

export type PictureSize = 'full' | 'banner' | 'guide'
export interface Rect {
  x: number
  y: number
  w: number
  h: number
}
export type Panel = 'guide' | 'card' | 'now' | 'clock' | 'banner' | 'notice'

/** Every panel stays inside a 5 % safe margin (phase 1); the picture itself may reach the edges. */
export const BOXES: Record<PictureSize, { picture: Rect; panels: Partial<Record<Panel, Rect>> }> = {
  full: { picture: { x: 0, y: 0, w: 100, h: 100 }, panels: {} },
  banner: {
    picture: { x: 9, y: 2, w: 82, h: 82 },
    panels: {
      banner: { x: 9, y: 86, w: 66, h: 9 },
      notice: { x: 9, y: 86, w: 66, h: 9 },
      clock: { x: 77, y: 86, w: 14, h: 9 },
    },
  },
  guide: {
    picture: { x: 37, y: 5, w: 58, h: 58 },
    panels: {
      clock: { x: 5, y: 5, w: 29, h: 7 },
      guide: { x: 5, y: 13, w: 29, h: 82 },
      card: { x: 5, y: 13, w: 29, h: 82 },
      now: { x: 37, y: 66, w: 58, h: 29 },
    },
  },
}

/** The guide and the share card take the most room; the banner, a notice and the player bar a band below the picture. */
export function pictureSize(shown: { guide: boolean; card: boolean; banner: boolean; notice: boolean; bar: boolean; playing: boolean }): PictureSize {
  if (!shown.playing) return 'full'
  if (shown.guide || shown.card) return 'guide'
  if (shown.banner || shown.notice || shown.bar) return 'banner'
  return 'full'
}

/** A box as inline style. */
export const boxStyle = (rect: Rect) => ({ left: `${rect.x}%`, top: `${rect.y}%`, width: `${rect.w}%`, height: `${rect.h}%` })
