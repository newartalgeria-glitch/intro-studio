import { useEffect, useRef, useState } from 'react'
import type { MediaClip, TextClip } from './engine'
import type { AudioClip } from './audio'
import { clipLen } from './audio'
import type { DICT } from './i18n'

const LAB = 74
const ROW = 26
const AROW = 38
const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

export interface TlPhoto {
  id: number
  thumb: string
  dur: number
}
export type Sel = { kind: 'text' | 'audio' | 'media' | 'photo'; id: number } | null
/** index = the gap (0..n) of the lane as it is displayed now, before the dragged photos are taken out */
export type PhotoDrop = { lane: 'main' | 'park'; index: number }

export interface TlAudio {
  name: string
  duration: number
  peaks: Float32Array
  clips: AudioClip[]
}

interface Props {
  t9: (typeof DICT)['ar']
  total: number
  t: number
  playing: boolean
  photos: TlPhoto[]
  /** photos set aside on the second photo track: they are not part of the video */
  parked: TlPhoto[]
  /** a photo was dropped: move it to this position of the photo track or of the parking track */
  onPhotoDrop: (ids: number[], to: PhotoDrop) => void
  /** photos selected together (Ctrl/Shift click or a selection rectangle) */
  psel: number[]
  onPSel: (ids: number[]) => void
  /** long templates let the user time every photo; short ones do it themselves */
  editable: boolean
  texts: TextClip[]
  mclips: MediaClip[]
  onMedia: (id: number, patch: Partial<MediaClip>) => void
  onMediaSettle: (id: number) => void
  audio: TlAudio | null
  sel: Sel
  onSel: (s: Sel) => void
  onSeek: (t: number) => void
  onDur: (id: number, d: number) => void
  length: number
  onLength: (n: number) => void
  extra: { dur: number; thumb: string }[]
  onDurAll: (d: number) => void
  onRemove: (id: number) => void
  onText: (id: number, patch: Partial<TextClip>) => void
  /** called when a drag ends so overlapping clips can be moved to a free track */
  onSettle: (id: number) => void
  onAudioClip: (id: number, patch: Partial<AudioClip>) => void
}

const VMAX = 2
const PARK_W = 64

function Wave({ peaks, duration, inPt, outPt, w }: { peaks: Float32Array; duration: number; inPt: number; outPt: number; w: number }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const cv = ref.current
    if (!cv) return
    const cw = Math.max(1, Math.min(3000, Math.round(w)))
    cv.width = cw
    cv.height = AROW - 6
    const c = cv.getContext('2d')!
    c.clearRect(0, 0, cw, cv.height)
    c.fillStyle = 'rgba(255,255,255,.85)'
    const n = peaks.length
    for (let x = 0; x < cw; x++) {
      const tt = inPt + ((outPt - inPt) * x) / cw
      const v = peaks[Math.min(n - 1, Math.floor((tt / duration) * n))] ?? 0
      const h = Math.max(1, v * (cv.height - 2))
      c.fillRect(x, (cv.height - h) / 2, 1, h)
    }
  }, [peaks, duration, inPt, outPt, w])
  return <canvas ref={ref} style={{ width: '100%', height: '100%', pointerEvents: 'none' }} />
}

export function Timeline(p: Props) {
  const { t9, total, t } = p
  const [zoom, setZoom] = useState(1)
  const [menu, setMenu] = useState<{ id: number; x: number; y: number } | null>(null)
  useEffect(() => {
    if (!menu) return
    const close = () => setMenu(null)
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [menu])
  const menuVal = useRef(5)
  const menuPhoto = menu ? p.photos.find((x) => x.id === menu.id) : undefined
  const menuParked = menu ? p.parked.find((x) => x.id === menu.id) : undefined
  const mainLane = useRef<HTMLDivElement>(null)
  const parkLane = useRef<HTMLDivElement>(null)
  const [ghost, setGhost] = useState<{ x: number; y: number; thumb: string; n: number } | null>(null)
  const [marq, setMarq] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null)
  const [drop, setDrop] = useState<{ lane: 'main' | 'park'; index: number; x: number } | null>(null)
  const [dragIds, setDragIds] = useState<number[]>([])
  const box = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const [vw, setVw] = useState(520)

  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(() => setVw(Math.max(200, el.clientWidth - LAB - 8)))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const px = (vw / total) * zoom
  const width = total * px
  const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v))

  // keep the playhead in view while playing
  useEffect(() => {
    const el = box.current
    if (!el || zoom <= 1 || !p.playing) return
    const x = t * px
    if (x < el.scrollLeft || x > el.scrollLeft + vw - 40) el.scrollLeft = Math.max(0, x - 60)
  }, [t, px, vw, zoom, p.playing])

  const drag = (e: React.PointerEvent, move: (dt: number, dy: number) => void, done?: () => void) => {
    e.stopPropagation()
    e.preventDefault()
    const x0 = e.clientX
    const y0 = e.clientY
    const mv = (ev: PointerEvent) => move((ev.clientX - x0) / px, ev.clientY - y0)
    const up = () => {
      window.removeEventListener('pointermove', mv)
      window.removeEventListener('pointerup', up)
      done?.()
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', up)
  }

  const seekAt = (e: React.PointerEvent<HTMLElement>) => {
    const lane = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const go = (cx: number) => p.onSeek(clamp((cx - lane.left) / px, 0, total))
    go(e.clientX)
    const mv = (ev: PointerEvent) => go(ev.clientX)
    const up = () => {
      window.removeEventListener('pointermove', mv)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', up)
  }

  /** Press on a photo: a click selects it (Ctrl adds/removes one, Shift selects a range) and moves the playhead; a drag moves the whole selection to any gap of the photo track or to the second track. */
  const photoDrag = (e: React.PointerEvent, c: TlPhoto, from: 'main' | 'park', start: number) => {
    if (e.button !== 0) return
    e.stopPropagation()
    e.preventDefault()
    const had = p.psel.includes(c.id)
    if (e.ctrlKey || e.metaKey) {
      const n = had ? p.psel.filter((i) => i !== c.id) : [...p.psel, c.id]
      p.onSel(n.length ? { kind: 'photo', id: n[n.length - 1] } : null)
      p.onPSel(n)
      return
    }
    if (e.shiftKey && p.sel?.kind === 'photo') {
      const lane = from === 'main' ? p.photos : p.parked
      const a = lane.findIndex((k) => k.id === p.sel!.id)
      const b = lane.findIndex((k) => k.id === c.id)
      if (a >= 0 && b >= 0) {
        p.onSel({ kind: 'photo', id: c.id })
        p.onPSel(lane.slice(Math.min(a, b), Math.max(a, b) + 1).map((k) => k.id))
        return
      }
    }
    // pressing a selected photo keeps the group (to drag it); pressing another one selects just that one
    const ids = had ? p.psel : [c.id]
    p.onSel({ kind: 'photo', id: c.id })
    if (!had) p.onPSel(ids)
    const grp = [...p.photos, ...p.parked].map((k) => k.id).filter((i) => ids.includes(i))
    const x0 = e.clientX
    const y0 = e.clientY
    let moving = false
    // the drop line snaps to the nearest gap between clips, measured on the layout you see
    const target = (cx: number, cy: number) => {
      const pr = parkLane.current?.getBoundingClientRect()
      if (pr && cy >= pr.top && cy <= pr.bottom && cx >= pr.left - 20) {
        const gap = Math.min(p.parked.length, Math.max(0, Math.round((cx - pr.left) / PARK_W)))
        return { lane: 'park' as const, index: gap, x: gap * PARK_W }
      }
      const mr = mainLane.current?.getBoundingClientRect()
      if (mr && cy >= mr.top - 8 && cy <= mr.bottom + 8 && cx >= mr.left - 20) {
        const time = (cx - mr.left) / px
        let a = 0
        let gap = 0
        let best = Infinity
        let gx = 0
        for (let i = 0; i <= p.photos.length; i++) {
          const d = Math.abs(time - a)
          if (d < best) {
            best = d
            gap = i
            gx = a
          }
          if (i < p.photos.length) a += p.photos[i].dur
        }
        return { lane: 'main' as const, index: gap, x: gx * px }
      }
      return null
    }
    const mv = (ev: PointerEvent) => {
      if (!moving && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return
      moving = true
      setDragIds(grp)
      setGhost({ x: ev.clientX, y: ev.clientY, thumb: c.thumb, n: grp.length })
      setDrop(target(ev.clientX, ev.clientY))
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', mv)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      setGhost(null)
      setDrop(null)
      setDragIds([])
      if (!moving) {
        if (had && ids.length > 1) p.onPSel([c.id])
        if (from === 'main') p.onSeek(start)
        return
      }
      const tg = target(ev.clientX, ev.clientY)
      if (tg) p.onPhotoDrop(grp, { lane: tg.lane, index: tg.index })
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  /** Press on an empty part of a photo track: a click moves the playhead, a drag draws a selection rectangle over the photos it touches. */
  const laneDown = (e: React.PointerEvent<HTMLElement>, lane: 'main' | 'park') => {
    if (e.button !== 0) return
    const add = e.ctrlKey || e.metaKey || e.shiftKey
    const base = add ? p.psel : []
    if (!add) p.onSel(null)
    const rect = e.currentTarget.getBoundingClientRect()
    const x0 = e.clientX
    const y0 = e.clientY
    p.onSeek(clamp((x0 - rect.left) / px, 0, total))
    let moved = false
    const mv = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return
      moved = true
      setMarq({ x0, y0, x1: ev.clientX, y1: ev.clientY })
      const xa = Math.min(x0, ev.clientX)
      const xb = Math.max(x0, ev.clientX)
      const ya = Math.min(y0, ev.clientY)
      const yb = Math.max(y0, ev.clientY)
      const hit: number[] = [...base]
      const mr = mainLane.current?.getBoundingClientRect()
      if (mr && yb >= mr.top && ya <= mr.bottom) {
        let a = 0
        for (const k of p.photos) {
          const l = mr.left + a * px
          const r = l + k.dur * px
          if (r >= xa && l <= xb && !hit.includes(k.id)) hit.push(k.id)
          a += k.dur
        }
      }
      const pr = parkLane.current?.getBoundingClientRect()
      if (pr && yb >= pr.top && ya <= pr.bottom) {
        p.parked.forEach((k, i) => {
          const l = pr.left + i * PARK_W
          if (l + PARK_W >= xa && l <= xb && !hit.includes(k.id)) hit.push(k.id)
        })
      }
      p.onSel(hit.length ? { kind: 'photo', id: hit[hit.length - 1] } : null)
      p.onPSel(hit)
    }
    const up = () => {
      window.removeEventListener('pointermove', mv)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      setMarq(null)
    }
    window.addEventListener('pointermove', mv)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  const step = [1, 2, 5, 10, 15, 30, 60].find((s) => s * px >= 64) ?? 120
  const ticks: number[] = []
  for (let s = 0; s <= total; s += step) ticks.push(s)

  const maxTr = p.texts.reduce((m, k) => Math.max(m, k.track), -1)
  const nTracks = Math.max(3, maxTr + 2)
  const maxMt = p.mclips.reduce((m, k) => Math.max(m, k.track), -1)
  const nMTracks = Math.max(1, maxMt + 2)
  let acc = 0
  const clips = p.photos.map((ph) => {
    const start = acc
    acc += ph.dur
    return { ...ph, start }
  })
  // short templates: show photos evenly across the template, read-only
  const even = !p.editable && p.photos.length > 0 ? total / p.photos.length : 0

  return (
    <div className="tl" dir="ltr">
      <div className="tlbar">
        <small>{t9.tlHint}</small>
        <label>
          <span>{t9.tlZoom}</span>
          <input type="range" min={1} max={10} step={0.5} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} />
        </label>
      </div>
      <div className="tlscroll" ref={box}>
        <div className="tlin" ref={inner} style={{ width: LAB + width + 8 }}>
          <div className="tlrow ruler">
            <div className="tllab" />
            <div className="tllane" style={{ width }} onPointerDown={seekAt}>
              {ticks.map((s) => (
                <span key={s} className="tick" style={{ left: s * px }}>
                  {fmt(s)}
                </span>
              ))}
              <i
              className="knob" style={{ left: t * px }}
              onPointerDown={(e) => {
                e.stopPropagation()
                e.preventDefault()
                const el = inner.current!
                const go = (cx: number) => p.onSeek(clamp((cx - el.getBoundingClientRect().left - LAB) / px, 0, total))
                const mv = (ev: PointerEvent) => go(ev.clientX)
                const up = () => {
                  window.removeEventListener('pointermove', mv)
                  window.removeEventListener('pointerup', up)
                }
                window.addEventListener('pointermove', mv)
                window.addEventListener('pointerup', up)
              }}
            />
            </div>
          </div>

          <div className="tlrow">
            <div className="tllab">{t9.tlPhotosLab}</div>
            <div className="tllane photo" ref={mainLane} style={{ width }} onPointerDown={(e) => (p.editable ? laneDown(e, 'main') : (p.onSel(null), seekAt(e)))}>
              {p.photos.length === 0 && <div className="clip ghost" style={{ left: 0, width }}>{t9.tlSample}</div>}
              {p.editable &&
                clips.map((c) => (
                  <div
                    key={c.id}
                    className={'clip pic' + (p.psel.includes(c.id) || (p.sel?.kind === 'photo' && p.sel.id === c.id) ? ' on' : '') + (dragIds.includes(c.id) ? ' lifted' : '')}
                    style={{ left: c.start * px, width: Math.max(4, c.dur * px - 1), backgroundImage: `url(${c.thumb})` }}
                    title={`${c.dur.toFixed(1)} ${t9.tlSeconds}`}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      menuVal.current = c.dur
                      setMenu({ id: c.id, x: e.clientX, y: e.clientY })
                    }}
                    onPointerDown={(e) => photoDrag(e, c, 'main', c.start)}
                  >
                    <i
                      className="grip"
                      onPointerDown={(e) => {
                        p.onSel({ kind: 'photo', id: c.id })
                        const d0 = c.dur
                        drag(e, (dt) => p.onDur(c.id, clamp(Math.round((d0 + dt) * 2) / 2, 2, 40)))
                      }}
                    />
                  </div>
                ))}
              {drop?.lane === 'main' && <i className="dropline" style={{ left: drop.x }} />}
              {p.editable &&
                p.extra.map((c, i) => {
                  const start = acc + p.extra.slice(0, i).reduce((a, b) => a + b.dur, 0)
                  return <div key={'x' + i} className="clip pic dim" title={t9.tlLoop} style={{ left: start * px, width: Math.max(4, c.dur * px - 1), backgroundImage: `url(${c.thumb})` }} />
                })}
              {!p.editable &&
                p.photos.map((c, i) => (
                  <div key={c.id} className="clip pic dim" style={{ left: i * even * px, width: Math.max(4, even * px - 1), backgroundImage: `url(${c.thumb})` }} />
                ))}
            </div>
          </div>

          <div className="tlrow">
            <div className="tllab" title={t9.tlParkHint}>{t9.tlPhotos2Lab}</div>
            <div className={'tllane photo park' + (drop?.lane === 'park' ? ' hot' : '')} ref={parkLane} style={{ width }} onPointerDown={(e) => laneDown(e, 'park')}>
              {p.parked.length === 0 && <div className="clip ghost" style={{ left: 0, width: Math.min(width, 460) }}>{t9.tlParkHint}</div>}
              {p.parked.map((c, i) => (
                <div
                  key={c.id}
                  className={'clip pic park' + (p.psel.includes(c.id) || (p.sel?.kind === 'photo' && p.sel.id === c.id) ? ' on' : '') + (dragIds.includes(c.id) ? ' lifted' : '')}
                  style={{ left: i * PARK_W, width: PARK_W - 3, backgroundImage: `url(${c.thumb})` }}
                  title={t9.tlParkOut}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    setMenu({ id: c.id, x: e.clientX, y: e.clientY })
                  }}
                  onPointerDown={(e) => photoDrag(e, c, 'park', 0)}
                />
              ))}
              {drop?.lane === 'park' && <i className="dropline" style={{ left: drop.x }} />}
            </div>
          </div>

          {Array.from({ length: nTracks }, (_, tr) => (
            <div key={'tt' + tr} className="tlrow">
              <div className="tllab">
                {t9.tlTextLab} {tr + 1}
              </div>
              <div className="tllane" style={{ width }} onPointerDown={(e) => { p.onSel(null); seekAt(e) }}>
                {p.texts
                  .filter((k) => k.track === tr)
                  .map((k) => {
                    const on = p.sel?.kind === 'text' && p.sel.id === k.id
                    return (
                      <div
                        key={k.id}
                        className={'clip txt' + (on ? ' on' : '')}
                        style={{ left: k.start * px, width: Math.max(10, k.dur * px) }}
                        title={`${fmt(k.start)} → ${fmt(k.start + k.dur)}`}
                        onPointerDown={(ev) => {
                          p.onSel({ kind: 'text', id: k.id })
                          const s0 = k.start
                          const tr0 = k.track
                          drag(
                            ev,
                            (dt, dy) =>
                              p.onText(k.id, {
                                start: clamp(Math.round((s0 + dt) * 10) / 10, 0, Math.max(0, total - k.dur)),
                                track: Math.max(0, tr0 + Math.round(dy / ROW)),
                              }),
                            () => p.onSettle(k.id),
                          )
                        }}
                      >
                        <i className="grip l" onPointerDown={(ev) => { p.onSel({ kind: 'text', id: k.id }); const s0 = k.start, e0 = k.start + k.dur; drag(ev, (dt) => { const ns = clamp(Math.round((s0 + dt) * 10) / 10, 0, e0 - 0.5); p.onText(k.id, { start: ns, dur: e0 - ns }) }, () => p.onSettle(k.id)) }} />
                        <span>{k.text.replace(/\n/g, ' ')}</span>
                        <i className="grip" onPointerDown={(ev) => { p.onSel({ kind: 'text', id: k.id }); const d0 = k.dur; drag(ev, (dt) => p.onText(k.id, { dur: clamp(Math.round((d0 + dt) * 10) / 10, 0.5, total - k.start) }), () => p.onSettle(k.id)) }} />
                      </div>
                    )
                  })}
              </div>
            </div>
          ))}

          <div className="tlrow aud" style={{ height: AROW }}>
            <div className="tllab note" title={t9.tlAudio}>♪</div>
            <div className="tllane" style={{ width }} onPointerDown={(e) => { p.onSel(null); seekAt(e) }}>
              {!p.audio && <div className="clip ghost" style={{ left: 0, width: Math.min(width, 340) }}>{t9.tlAudio}: {t9.musicNone}</div>}
              {p.audio?.clips.map((c) => {
                const on = p.sel?.kind === 'audio' && p.sel.id === c.id
                const a = p.audio!
                const w = clipLen(c) * px
                return (
                  <div
                    key={c.id}
                    className={'clip aud' + (on ? ' on' : '')}
                    style={{ left: c.start * px, width: Math.max(10, w) }}
                    title={`${a.name} · ${fmt(c.start)} → ${fmt(c.start + clipLen(c))}`}
                    onPointerDown={(ev) => {
                      p.onSel({ kind: 'audio', id: c.id })
                      const s0 = c.start
                      drag(ev, (dt) => p.onAudioClip(c.id, { start: clamp(Math.round((s0 + dt) * 10) / 10, 0, Math.max(0, total - 0.5)) }))
                    }}
                  >
                    <Wave peaks={a.peaks} duration={a.duration} inPt={c.inPt} outPt={c.outPt} w={w} />
                    {(() => {
                      const vol = c.vol ?? 1
                      const fade = Math.min(c.fade ?? 0, clipLen(c))
                      const ly = (1 - vol / VMAX) * (AROW - 6)
                      const fx = Math.max(0, w - 16 - fade * px)
                      return (
                        <>
                          <svg className="vline" width={Math.max(10, w)} height={AROW - 6} style={{ pointerEvents: 'none' }}>
                            <polyline points={`0,${ly} ${fx},${ly} ${Math.max(10, w)},${AROW - 6}`} fill="none" stroke="#ff2d2d" strokeWidth="3" strokeLinejoin="round" />
                          </svg>
                          <i
                            className="vhit"
                            title={t9.musicVolume}
                            style={{ top: ly - 6, width: Math.max(0, fx) }}
                            onPointerDown={(ev) => {
                              p.onSel({ kind: 'audio', id: c.id })
                              const v0 = vol
                              drag(ev, (_dt, dy) => p.onAudioClip(c.id, { vol: Math.round(clamp(v0 - (dy / (AROW - 6)) * VMAX, 0, VMAX) * 20) / 20 }))
                            }}
                          />
                          <i
                            className="fpt"
                            title={t9.musicFade}
                            style={{ left: fx - 6, top: ly - 6 }}
                            onPointerDown={(ev) => {
                              p.onSel({ kind: 'audio', id: c.id })
                              const f0 = fade
                              drag(ev, (dt) => p.onAudioClip(c.id, { fade: Math.round(clamp(f0 - dt, 0, Math.max(0, clipLen(c) - 16 / px)) * 10) / 10 }))
                            }}
                          />
                        </>
                      )
                    })()}
                    <i
                      className="grip l"
                      onPointerDown={(ev) => {
                        p.onSel({ kind: 'audio', id: c.id })
                        const i0 = c.inPt, s0 = c.start, o0 = c.outPt
                        drag(ev, (dt) => {
                          const d = clamp(dt, -Math.min(i0, s0), o0 - i0 - 0.5)
                          p.onAudioClip(c.id, { inPt: i0 + d, start: s0 + d })
                        })
                      }}
                    />
                    <i
                      className="grip"
                      onPointerDown={(ev) => {
                        p.onSel({ kind: 'audio', id: c.id })
                        const o0 = c.outPt
                        drag(ev, (dt) => p.onAudioClip(c.id, { outPt: clamp(o0 + dt, c.inPt + 0.5, a.duration) }))
                      }}
                    />
                  </div>
                )
              })}
            </div>
          </div>

          {Array.from({ length: nMTracks }, (_, tr) => (
            <div key={'mt' + tr} className="tlrow mrow">
              <div className="tllab note" title={t9.tlChroma}>{tr === 0 ? '▣' : ''}</div>
              <div className="tllane" style={{ width }} onPointerDown={(e) => { p.onSel(null); seekAt(e) }}>
                {tr === 0 && p.mclips.length === 0 && <div className="clip ghost" style={{ left: 0, width: Math.min(width, 380) }}>{t9.tlChroma}: {t9.chromaNone}</div>}
                {p.mclips
                  .filter((k) => k.track === tr)
                  .map((k) => {
                    const on = p.sel?.kind === 'media' && p.sel.id === k.id
                    return (
                      <div
                        key={k.id}
                        className={'clip mda' + (on ? ' on' : '')}
                        style={{ left: k.start * px, width: Math.max(10, k.dur * px) }}
                        title={`${k.name} · ${fmt(k.start)} → ${fmt(k.start + k.dur)}`}
                        onPointerDown={(ev) => {
                          p.onSel({ kind: 'media', id: k.id })
                          const s0 = k.start
                          const tr0 = k.track
                          drag(
                            ev,
                            (dt, dy) =>
                              p.onMedia(k.id, {
                                start: clamp(Math.round((s0 + dt) * 10) / 10, 0, Math.max(0, total - k.dur)),
                                track: Math.max(0, tr0 + Math.round(dy / ROW)),
                              }),
                            () => p.onMediaSettle(k.id),
                          )
                        }}
                      >
                        <i className="grip l" onPointerDown={(ev) => { p.onSel({ kind: 'media', id: k.id }); const s0 = k.start, e0 = k.start + k.dur, i0 = k.inPt; drag(ev, (dt) => { const ns = clamp(Math.round((s0 + dt) * 10) / 10, 0, e0 - 0.5); p.onMedia(k.id, { start: ns, dur: e0 - ns, inPt: k.kind === 'video' ? Math.max(0, i0 + (ns - s0)) : 0 }) }, () => p.onMediaSettle(k.id)) }} />
                        <span>{k.kind === 'video' ? '▶ ' : ''}{k.name}</span>
                        <i className="grip" onPointerDown={(ev) => { p.onSel({ kind: 'media', id: k.id }); const d0 = k.dur; drag(ev, (dt) => p.onMedia(k.id, { dur: clamp(Math.round((d0 + dt) * 10) / 10, 0.5, total - k.start) }), () => p.onMediaSettle(k.id)) }} />
                      </div>
                    )
                  })}
              </div>
            </div>
          ))}
          <div className="playhead" style={{ left: LAB + t * px }} />
        </div>
      </div>
      {menu && menuParked && (
        <div className="ctx" style={{ left: Math.min(menu.x, window.innerWidth - 230), top: Math.min(menu.y, window.innerHeight - 120) }} onPointerDown={(e) => e.stopPropagation()}>
          <b>{t9.tlParkOut}</b>
          <button className="danger" onClick={() => { p.onRemove(menu.id); setMenu(null) }}>✕</button>
        </div>
      )}
      {ghost && <div className="phghost" data-n={ghost.n > 1 ? ghost.n : undefined} style={{ left: ghost.x + 10, top: ghost.y + 10, backgroundImage: `url(${ghost.thumb})` }} />}
      {marq && <div className="marq" style={{ left: Math.min(marq.x0, marq.x1), top: Math.min(marq.y0, marq.y1), width: Math.abs(marq.x1 - marq.x0), height: Math.abs(marq.y1 - marq.y0) }} />}
      {menu && menuPhoto && (
        <div className="ctx" style={{ left: Math.min(menu.x, window.innerWidth - 230), top: Math.min(menu.y, window.innerHeight - 320) }} onPointerDown={(e) => e.stopPropagation()}>
          <b>
            {t9.photoSec}: {menuPhoto.dur}
          </b>
          <input key={menu.id} type="number" min={2} max={40} step={0.5} defaultValue={menuPhoto.dur} onChange={(e) => { menuVal.current = Number(e.target.value) }} />
          <div className="okrow">
            <button onClick={() => { const v = menuVal.current; if (v >= 2 && v <= 40) p.onDur(menu.id, v); setMenu(null) }}>{t9.ok}</button>
            <button onClick={() => { const v = menuVal.current; if (v >= 2 && v <= 40) p.onDurAll(v); setMenu(null) }}>{t9.applyAll}</button>
          </div>
          <button className="danger" onClick={() => { p.onRemove(menu.id); setMenu(null) }}>✕</button>
        </div>
      )}
    </div>
  )
}
