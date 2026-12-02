import type { CastView } from '../castSender'

type Now = NonNullable<CastView['now']>

/** What a TV says is on, as a test writes it: an HLS stream with nothing new, unless told otherwise. */
export const tvNow = (id: string | null, name: string, state: Now['state'], more: Partial<Now> = {}): Now => ({
  kind: 'hls',
  id,
  name,
  state,
  login: null,
  reason: null,
  surf: null,
  quality: null,
  at: null,
  duration: null,
  ui: null,
  ...more,
})
