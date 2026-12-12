/** Photos sit on two free tracks: every photo has a start time, a track (0 or 1) and a length. Gaps are allowed. */
export interface Placed {
  id: number
  start: number
  track: number
  dur: number
}
export const TRACKS = 2
const EPS = 0.001
const r2 = (v: number) => Math.round(v * 100) / 100
const byTime = (a: Placed, b: Placed) => a.start - b.start || a.track - b.track

export const sortPhotos = <T extends Placed>(l: T[]): T[] => [...l].sort(byTime)

export interface Slot<T> {
  /** null = nothing on screen for this stretch (a gap) */
  src: T | null
  dur: number
}

/** The photos in play order, as the template engine wants them. The photo that starts later takes over from an overlapping one. */
export function sequence<T extends Placed>(list: T[], gaps = true): Slot<T>[] {
  const out: Slot<T>[] = []
  let cur = 0
  for (const p of sortPhotos(list)) {
    if (gaps && p.start > cur + 0.05) {
      out.push({ src: null, dur: p.start - cur })
      cur = p.start
    } else if (p.start < cur - 0.05 && out.length) {
      const prev = out[out.length - 1]
      const cut = Math.max(0.3, prev.dur - (cur - p.start))
      cur = cur - prev.dur + cut
      prev.dur = cut
    }
    out.push({ src: p, dur: p.dur })
    cur += p.dur
  }
  return out
}

/** Where can the selected photos go? Moves them by dt seconds (and dTrack tracks), snapping to neighbouring edges and never overlapping a photo that stays. null = nowhere valid. */
export function solveMove<T extends Placed>(list: T[], ids: number[], dt: number, dTrack: number, thr: number): { dt: number; dTrack: number } | null {
  const set = new Set(ids)
  const mv = list.filter((p) => set.has(p.id))
  if (!mv.length) return null
  const still = list.filter((p) => !set.has(p.id))
  const single = new Set(mv.map((p) => p.track)).size === 1
  const dTr = single ? Math.min(TRACKS - 1 - mv[0].track, Math.max(-mv[0].track, dTrack)) : 0
  const minStart = Math.min(...mv.map((p) => p.start))
  const valid = (d: number) => {
    if (minStart + d < -EPS) return false
    for (const m of mv) {
      const s = m.start + d
      const e = s + m.dur
      for (const u of still) if (u.track === m.track + dTr && s < u.start + u.dur - EPS && e > u.start + EPS) return false
    }
    return true
  }
  const cands: number[] = [-minStart]
  for (const m of mv) {
    for (const u of still) {
      cands.push(u.start + u.dur - m.start, u.start - (m.start + m.dur), u.start - m.start, u.start + u.dur - (m.start + m.dur))
    }
  }
  const ok = cands.filter(valid).sort((a, b) => Math.abs(a - dt) - Math.abs(b - dt))
  if (ok.length && Math.abs(ok[0] - dt) <= thr) return { dt: ok[0], dTrack: dTr }
  const free = r2(dt)
  if (valid(free)) return { dt: free, dTrack: dTr }
  return ok.length ? { dt: ok[0], dTrack: dTr } : null
}

export function applyMove<T extends Placed>(list: T[], ids: number[], dt: number, dTrack: number): T[] {
  const set = new Set(ids)
  return list.map((p) => (set.has(p.id) ? { ...p, start: Math.max(0, r2(p.start + dt)), track: p.track + dTrack } : p))
}

/** New photos go one after another at the end of the first track. */
export function appendAfter<T extends Placed>(list: T[], add: T[]): T[] {
  let at = list.filter((p) => p.track === 0).reduce((m, p) => Math.max(m, p.start + p.dur), 0)
  return [
    ...list,
    ...add.map((p) => {
      const q = { ...p, start: r2(at), track: 0 }
      at += p.dur
      return q
    }),
  ]
}

/** Close every gap of one track: its photos follow each other from the start. */
export function closeGaps<T extends Placed>(list: T[], track: number): T[] {
  let at = 0
  const to = new Map<number, number>()
  for (const p of sortPhotos(list.filter((x) => x.track === track))) {
    to.set(p.id, r2(at))
    at += p.dur
  }
  return list.map((p) => (to.has(p.id) ? { ...p, start: to.get(p.id)! } : p))
}

/** After every photo got a new length: each track is laid out again in its own order (its first photo keeps its place). */
export function repack<T extends Placed>(list: T[]): T[] {
  const to = new Map<number, number>()
  for (let tr = 0; tr < TRACKS; tr++) {
    const l = sortPhotos(list.filter((x) => x.track === tr))
    let at = l[0]?.start ?? 0
    for (const p of l) {
      to.set(p.id, r2(at))
      at += p.dur
    }
  }
  return list.map((p) => ({ ...p, start: to.get(p.id) ?? p.start }))
}

/** One photo gets a new length: the photos right behind it on its track follow (no gap, no overlap). */
export function setDurRipple<T extends Placed>(list: T[], id: number, d: number): T[] {
  const me = list.find((p) => p.id === id)
  if (!me) return list
  const delta = d - me.dur
  const end = me.start + me.dur
  return list.map((p) => {
    if (p.id === id) return { ...p, dur: d }
    if (p.track === me.track && p.start >= end - 0.01) return { ...p, start: r2(Math.max(0, p.start + delta)) }
    return p
  })
}

/** Take photos out and pull the ones behind them on the same track forward. */
export function removeRipple<T extends Placed>(list: T[], ids: number[]): T[] {
  let out = list
  for (const id of ids) {
    const me = out.find((p) => p.id === id)
    if (!me) continue
    const end = me.start + me.dur
    out = out.filter((p) => p.id !== id).map((p) => (p.track === me.track && p.start >= end - 0.01 ? { ...p, start: r2(Math.max(0, p.start - me.dur)) } : p))
  }
  return out
}

/** Swap two neighbours of the play order. */
export function swapNeighbours<T extends Placed>(list: T[], i: number, j: number): T[] {
  const s = sortPhotos(list)
  const a = s[Math.min(i, j)]
  const b = s[Math.max(i, j)]
  if (!a || !b) return list
  const same = a.track === b.track
  return list.map((p) => {
    if (p.id === b.id) return { ...p, start: r2(a.start), track: a.track }
    if (p.id === a.id) return { ...p, start: r2(same ? a.start + b.dur : b.start), track: b.track }
    return p
  })
}
