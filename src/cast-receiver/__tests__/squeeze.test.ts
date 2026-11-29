import { BOXES, pictureSize, type Rect } from '../squeeze'

const overlaps = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
const shown = { guide: false, card: false, banner: false, notice: false, bar: false, playing: true }

describe('squeeze-back', () => {
  it.each(['banner', 'guide'] as const)('lets no panel touch the picture at %s size', (size) => {
    const { picture, panels } = BOXES[size]
    for (const [name, rect] of Object.entries(panels)) expect([name, overlaps(rect, picture)]).toEqual([name, false])
  })

  it.each(['banner', 'guide'] as const)('keeps every panel inside the 5 %% safe margin at %s size', (size) => {
    for (const rect of Object.values(BOXES[size].panels)) {
      expect(rect.x).toBeGreaterThanOrEqual(5)
      expect(rect.y).toBeGreaterThanOrEqual(5)
      expect(rect.x + rect.w).toBeLessThanOrEqual(95)
      expect(rect.y + rect.h).toBeLessThanOrEqual(95)
    }
  })

  it('keeps the picture 16:9 on a 16:9 screen: as tall as it is wide, in percent', () => {
    for (const size of ['full', 'banner', 'guide'] as const) expect(BOXES[size].picture.w).toBe(BOXES[size].picture.h)
    expect(BOXES.full.picture).toEqual({ x: 0, y: 0, w: 100, h: 100 })
    expect(BOXES.banner.picture).toEqual({ x: 9, y: 2, w: 82, h: 82 })
    expect(BOXES.guide.picture).toEqual({ x: 37, y: 5, w: 58, h: 58 })
  })

  it('picks the size from what is shown', () => {
    expect(pictureSize({ ...shown, guide: true })).toBe('guide')
    expect(pictureSize({ ...shown, card: true })).toBe('guide')
    expect(pictureSize({ ...shown, banner: true })).toBe('banner')
    expect(pictureSize({ ...shown, notice: true })).toBe('banner')
    expect(pictureSize({ ...shown, bar: true })).toBe('banner')
    expect(pictureSize({ ...shown, guide: true, banner: true })).toBe('guide')
    expect(pictureSize(shown)).toBe('full')
  })

  it('leaves the picture full when nothing plays: there is nothing to protect', () => {
    expect(pictureSize({ ...shown, guide: true, playing: false })).toBe('full')
  })
})
