export interface LyricLine {
  timeMs: number
  text: string
}

const TAG = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?]/g

/** Parses LRC text (including multiple timestamps per line and the [offset:] tag). */
export function parseLrc(text: string): LyricLine[] {
  const lines: LyricLine[] = []
  let offset = 0
  const off = /^\s*\[offset:\s*([+-]?\d+)\s*]/im.exec(text)
  if (off) offset = Number(off[1]) || 0
  for (const raw of text.split(/\r?\n/)) {
    const stamps: number[] = []
    let m: RegExpExecArray | null
    TAG.lastIndex = 0
    let lastEnd = 0
    while ((m = TAG.exec(raw)) !== null) {
      if (m.index !== lastEnd) break
      const frac = m[3] ? Number(m[3].padEnd(3, '0').slice(0, 3)) : 0
      stamps.push(Number(m[1]) * 60000 + Number(m[2]) * 1000 + frac)
      lastEnd = TAG.lastIndex
    }
    if (!stamps.length) continue
    const content = raw.slice(lastEnd).trim()
    for (const s of stamps) lines.push({ timeMs: Math.max(0, s - offset), text: content })
  }
  return lines.sort((a, b) => a.timeMs - b.timeMs)
}

export function activeLine(lines: LyricLine[], positionMs: number): number {
  let lo = 0
  let hi = lines.length - 1
  let found = -1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    if (lines[mid].timeMs <= positionMs) {
      found = mid
      lo = mid + 1
    } else hi = mid - 1
  }
  return found
}
