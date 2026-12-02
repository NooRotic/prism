import { chapterAt, clockTime, parseChapters } from '../chapters'

describe('parseChapters', () => {
  it('reads chapters as YouTube does', () => {
    expect(parseChapters('Intro\n0:00 Start\n1:30 Part one\n12:05 Part two\n1:02:10 End')).toEqual([
      { at: 0, title: 'Start' },
      { at: 90, title: 'Part one' },
      { at: 725, title: 'Part two' },
      { at: 3730, title: 'End' },
    ])
  })

  it('has none unless the first is at 0:00', () => {
    expect(parseChapters('0:30 a\n1:00 b\n2:00 c')).toEqual([])
  })

  it('has none with fewer than three', () => {
    expect(parseChapters('0:00 a\n1:00 b')).toEqual([])
  })

  it('has none when a chapter is under 10 s', () => {
    expect(parseChapters('0:00 a\n0:05 b\n1:00 c')).toEqual([])
  })

  it('has none when the times do not rise', () => {
    expect(parseChapters('0:00 a\n2:00 b\n1:00 c')).toEqual([])
  })

  it('takes a dash or a bar between the time and the title, and a time not at a line start is text', () => {
    expect(parseChapters('00:00 - Start\n01:00 | Middle\n2:00 – End\nsee 5:00 for more')).toEqual([
      { at: 0, title: 'Start' },
      { at: 60, title: 'Middle' },
      { at: 120, title: 'End' },
    ])
  })

  it('reads Windows line ends, cuts long titles and keeps at most 100', () => {
    const many = Array.from({ length: 120 }, (_, i) => `${Math.floor((i * 20) / 60)}:${String((i * 20) % 60).padStart(2, '0')} part ${i}`).join('\r\n')
    const markers = parseChapters(many)
    expect(markers).toHaveLength(100)
    expect(markers[1]).toEqual({ at: 20, title: 'part 1' })
    expect(parseChapters(`0:00 ${'x'.repeat(150)}\n1:00 b\n2:00 c`)[0].title).toHaveLength(100)
  })

  it('refuses a time that is not a clock time', () => {
    expect(parseChapters('0:00 a\n1:75 b\n2:00 c')).toEqual([])
  })
})

describe('chapterAt', () => {
  const MARKERS = [
    { at: 0, title: 'Start' },
    { at: 90, title: 'Part one' },
    { at: 725, title: 'Part two' },
  ]

  it('is the chapter the position is in', () => {
    expect(chapterAt(MARKERS, 0)?.title).toBe('Start')
    expect(chapterAt(MARKERS, 100)?.title).toBe('Part one')
    expect(chapterAt(MARKERS, 725)?.title).toBe('Part two')
  })

  it('is none without chapters', () => {
    expect(chapterAt([], 100)).toBeNull()
  })
})

describe('clockTime', () => {
  it('writes minutes and seconds, and hours when there are any', () => {
    expect(clockTime(100)).toBe('1:40')
    expect(clockTime(3600)).toBe('1:00:00')
    expect(clockTime(-3)).toBe('0:00')
  })
})
