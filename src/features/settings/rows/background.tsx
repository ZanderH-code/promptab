import { Minus, Plus, Trash2 } from 'lucide-react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { DEFAULT_GRADIENT_ANGLE, RANGES } from '../../../core/schema/defaults'
import type { ProfileV2 } from '../../../core/schema/profile'
import type { MessageKey } from '../../../i18n'
import { ColorField, RangeField, Row, Segmented } from '../controls'
import { FilePicker } from '../FilePicker'
import { backgroundDefaults } from '../rowDefaults'
import { colorsFor } from '../themeApi'
import { touch, type Ctx, type Item } from './shared'
import '../../../i18n/lazy'

const NAMED_POSITIONS = [
  ['top-left', 'settings.posTopLeft', 0, 0], ['top', 'settings.posTop', 50, 0], ['top-right', 'settings.posTopRight', 100, 0],
  ['left', 'settings.posLeft', 0, 50], ['center', 'settings.posCenter', 50, 50], ['right', 'settings.posRight', 100, 50],
  ['bottom-left', 'settings.posBottomLeft', 0, 100], ['bottom', 'settings.posBottom', 50, 100], ['bottom-right', 'settings.posBottomRight', 100, 100],
] as const

/** Named positions are stored hyphenated ("top-left", as the renderer expects); exact ones as "X% Y%". */
export function parsePosition(position: string): { named?: string; x: number; y: number } {
  const normalized = position.trim().toLowerCase().split(/[\s-]+/)
  const named = NAMED_POSITIONS.find(([name]) => {
    const parts = name.split('-')
    return parts.length === normalized.length && parts.every(part => normalized.includes(part))
  })
  if (named) return { named: named[0], x: named[2], y: named[3] }
  const match = /^(-?\d+(?:\.\d+)?)%\s+(-?\d+(?:\.\d+)?)%$/.exec(position.trim())
  return match ? { x: Math.min(100, Math.max(0, Number(match[1]))), y: Math.min(100, Math.max(0, Number(match[2]))) } : { x: 50, y: 50 }
}

const GRADIENT_DEFAULT_ANGLE = DEFAULT_GRADIENT_ANGLE

export function backgroundItems(ctx: Ctx): Item[] {
  const { t, profile, mode, change } = ctx
  const bg = profile.background
  const image = bg.image
  const video = bg.video
  const colors = colorsFor(profile.theme, mode)
  const fallback = ctx.defaults ? backgroundDefaults(ctx.defaults) : null
  const resetLabel = (label: MessageKey) => t('settings.resetRow', { label: t(label) })
  const setBackground = (update: (background: ProfileV2['background']) => ProfileV2['background']) => change(p => touch({ ...p, background: update(p.background) }))
  const setImage = (changes: Partial<NonNullable<ProfileV2['background']['image']>>) => setBackground(b => b.image ? { ...b, image: { ...b.image, ...changes } } : b)
  const setVideo = (changes: Partial<NonNullable<ProfileV2['background']['video']>>) => setBackground(b => b.video ? { ...b, video: { ...b.video, ...changes } } : b)
  const setType = (type: ProfileV2['background']['type']) => change(p => {
    const current = colorsFor(p.theme, mode)
    const background = { ...p.background, type }
    if (type === 'color' && !background.color) background.color = current.bg
    if (type === 'gradient' && !background.gradient) background.gradient = { angle: GRADIENT_DEFAULT_ANGLE, stops: [current.bg, current.surface] }
    return touch({ ...p, background })
  })
  const stops = bg.gradient?.stops ?? []
  const angle = bg.gradient?.angle ?? GRADIENT_DEFAULT_ANGLE
  // A function of the saved stops: saves are queued, so quick clicks must not each start from this render's copy.
  const setStops = (update: (current: string[]) => string[]) => setBackground(b => ({ ...b, gradient: { angle: b.gradient?.angle ?? GRADIENT_DEFAULT_ANGLE, stops: update(b.gradient?.stops ?? []) } }))
  const position = parsePosition(image?.position ?? 'center')
  const defaultPosition = parsePosition(fallback?.image.position ?? 'center')
  const setExact = (x: number, y: number) => setImage({ position: `${x}% ${y}%` })
  /** Pointer moves on the preview write the same exact position the sliders write. */
  const moveFocal = (event: ReactPointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const x = Math.round(Math.min(100, Math.max(0, (event.clientX - rect.left) / rect.width * 100)))
    const y = Math.round(Math.min(100, Math.max(0, (event.clientY - rect.top) / rect.height * 100)))
    setExact(x, y)
  }
  const imageRange = (id: string, label: MessageKey, value: number, bounds: { min: number; max: number }, set: (value: number) => void, extra: { step?: number; unit?: string; hint?: MessageKey } = {}, fallbackValue?: number): Item => ({
    id, group: 'settings.imageGroup', keys: [label],
    node: <RangeField t={t} label={t(label)} value={value} min={bounds.min} max={bounds.max} {...extra} hint={extra.hint ? t(extra.hint) : undefined} changed={fallbackValue !== undefined && value !== fallbackValue} onReset={fallbackValue !== undefined ? () => set(fallbackValue) : undefined} resetLabel={resetLabel(label)} onChange={set} />,
  })
  const uploadHint = bg.type === 'image' && !image ? <p className="sd-hint">{t('settings.imageNone')}</p> : null
  const items: Item[] = [
    {
      id: 'bg-type', keys: ['settings.bgType', 'settings.bgTheme', 'settings.bgColor', 'settings.bgGradient', 'settings.bgAccent', 'settings.bgImage', 'settings.bgVideo', 'settings.wallpaperVideo'],
      node: (
        <Row label={t('settings.bgType')} stack>
          <Segmented label={t('settings.bgType')} value={bg.type} onChange={setType} options={[
            { value: 'theme', label: t('settings.bgTheme') }, { value: 'color', label: t('settings.bgColor') }, { value: 'gradient', label: t('settings.bgGradient') },
            { value: 'accent', label: t('settings.bgAccent') }, { value: 'image', label: t('settings.bgImage') }, { value: 'video', label: t('settings.bgVideo') },
          ]} />
        </Row>
      ),
    },
  ]
  if (bg.type === 'color') {
    items.push({ id: 'bg-color', keys: ['settings.bgColor'], node: <ColorField t={t} label={t('settings.bgColor')} value={bg.color ?? colors.bg} onChange={value => setBackground(b => ({ ...b, color: value }))} /> })
  }
  if (bg.type === 'gradient') {
    items.push({
      id: 'bg-gradient', keys: ['settings.bgGradient', 'settings.gradientAngle'],
      node: (
        <div className="sd-gradient">
          <div className="sd-gradient-preview" aria-hidden="true" data-angle={angle} style={{ background: `linear-gradient(${angle}deg, ${stops.join(', ')})` }}>
            <span className="sd-gradient-arrow" style={{ transform: `rotate(${angle}deg)` }}>↑</span>
            <span className="sd-gradient-angle">{angle}°</span>
            {stops.map((stop, index) => (
              <span key={index} className="sd-gradient-stop" data-position={Math.round((index / Math.max(1, stops.length - 1)) * 100)} style={{ background: stop, left: `clamp(5px, ${(index / Math.max(1, stops.length - 1)) * 100}%, calc(100% - 5px))` }} />
            ))}
          </div>
          {mode === 'light' && <p className="sd-hint">{t('settings.gradientDarkOnly')}</p>}
          <RangeField t={t} label={t('settings.gradientAngle')} value={angle} min={0} max={360} unit="°" changed={!!fallback && angle !== fallback.gradientAngle} onReset={fallback ? () => setBackground(b => ({ ...b, gradient: { angle: fallback.gradientAngle, stops: b.gradient?.stops ?? stops } })) : undefined} resetLabel={resetLabel('settings.gradientAngle')} onChange={angle => setBackground(b => ({ ...b, gradient: { angle, stops: b.gradient?.stops ?? stops } }))} />
          {stops.map((stop, index) => (
            <div className="sd-stop" key={index}>
              <ColorField t={t} label={t('settings.gradientStop', { n: index + 1 })} value={stop} onChange={value => setStops(current => current.map((item, i) => i === index ? value : item))} />
              {stops.length > 2 && <button type="button" className="sd-icon-button" aria-label={t('settings.gradientRemove', { n: index + 1 })} onClick={() => setStops(current => current.length > 2 ? current.filter((_, i) => i !== index) : current)}><Minus size={16} strokeWidth={1.5} aria-hidden="true" /></button>}
            </div>
          ))}
          {stops.length < 3 && <button type="button" className="sd-button" onClick={() => setStops(current => current.length < 3 ? [...current, current[current.length - 1] ?? colors.accent] : current)}><Plus size={14} strokeWidth={1.5} aria-hidden="true" />{t('settings.gradientAdd')}</button>}
        </div>
      ),
    })
  }
  // Uploads only make sense for the media types; the hint that explains the adjustments sits with them.
  if (bg.type === 'image' || bg.type === 'video') {
    items.push({
      id: 'wallpaper', keys: ['settings.wallpaper', 'settings.wallpaperUpload', 'settings.wallpaperRemove', 'settings.blur', 'settings.grayscale', 'settings.imageScale', 'settings.vignette', 'settings.focal'],
      node: (
        <div className="sd-upload">
          {/* Each background type offers only its own upload; picking 图片 and seeing a video button read as a mistake. */}
          {bg.type === 'image' && <FilePicker t={t} label={t('settings.wallpaperUpload')} accept="image/png,image/jpeg,image/webp" multiple onFiles={ctx.onWallpaperFiles} />}
          {uploadHint}
          {bg.type === 'video' && <FilePicker t={t} label={t('settings.wallpaperVideo')} accept="video/mp4,video/webm" onFiles={files => ctx.onWallpaperVideoFile(files[0])} />}
          {(image || video || bg.rotation) && <button type="button" className="sd-button" onClick={ctx.onWallpaperRemove}><Trash2 size={14} strokeWidth={1.5} aria-hidden="true" />{t('settings.wallpaperRemove')}</button>}
        </div>
      ),
    })
  }
  if (bg.type === 'image' || bg.type === 'video' || ctx.searching) {
    items.push(
      { id: 'dim', keys: ['settings.overlay'], node: <RangeField t={t} label={t('settings.overlay')} hint={t('settings.hint.overlay')} value={bg.dim} min={RANGES.dim.min} max={RANGES.dim.max} unit="%" changed={!!fallback && bg.dim !== fallback.dim} onReset={fallback ? () => setBackground(b => ({ ...b, dim: fallback.dim })) : undefined} resetLabel={resetLabel('settings.overlay')} onChange={dim => setBackground(b => ({ ...b, dim }))} /> },
    )
  }
  if (bg.type === 'image' && bg.rotation) items.push({
    id: 'wallpaper-rotation', keys: ['settings.wallpaperRotation', 'settings.rotationOpen', 'settings.rotationHour', 'settings.rotationDay'],
    node: <Row label={t('settings.wallpaperRotation')} stack><Segmented label={t('settings.wallpaperRotation')} value={bg.rotation.interval} onChange={interval => setBackground(b => b.rotation ? { ...b, rotation: { ...b.rotation, interval: interval as 'open' | 'hour' | 'day' } } : b)} options={[
      { value: 'open', label: t('settings.rotationOpen') }, { value: 'hour', label: t('settings.rotationHour') }, { value: 'day', label: t('settings.rotationDay') },
    ]} /></Row>,
  })
  if (image) {
    items.push(
      imageRange('blur', 'settings.blur', image.blur, RANGES.blur, blur => setImage({ blur }), { unit: 'px' }, fallback?.image.blur),
      imageRange('grayscale', 'settings.grayscale', image.grayscale, RANGES.grayscale, grayscale => setImage({ grayscale }), { unit: '%', hint: 'settings.hint.grayscale' }, fallback?.image.grayscale),
      imageRange('image-scale', 'settings.imageScale', image.scale, RANGES.scale, scale => setImage({ scale }), { step: 0.05, unit: '×', hint: 'settings.hint.imageScale' }, fallback?.image.scale),
      imageRange('vignette', 'settings.vignette', image.vignette, RANGES.vignette, vignette => setImage({ vignette }), { unit: '%', hint: 'settings.hint.vignette' }, fallback?.image.vignette),
      imageRange('image-opacity', 'settings.mediaOpacity', image.opacity ?? 100, { min: 0, max: 100 }, opacity => setImage({ opacity: opacity === 100 ? undefined : opacity }), { unit: '%' }, 100),
      imageRange('image-tint', 'settings.wallpaperTint', bg.tint ?? 0, { min: 0, max: 100 }, tint => setBackground(b => ({ ...b, tint: tint || undefined })), { unit: '%', hint: 'settings.hint.wallpaperTint' }, 0),
      {
        id: 'focal', group: 'settings.imageGroup', keys: ['settings.focal', 'settings.focalX', 'settings.focalY', ...NAMED_POSITIONS.map(([, key]) => key)],
        node: (
          <div className="sd-focal">
            {ctx.wallpaperUrl && (
              <div
                className="sd-focal-preview" aria-hidden="true"
                style={{ backgroundImage: `url("${ctx.wallpaperUrl}")`, backgroundPosition: `${position.x}% ${position.y}%` }}
                onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); moveFocal(event) }}
                onPointerMove={event => { if (event.buttons === 1) moveFocal(event) }}
              >
                <span className="sd-focal-crosshair" style={{ left: `${position.x}%`, top: `${position.y}%` }} />
              </div>
            )}
            <Row label={t('settings.focal')} stack changed={!!fallback && (position.x !== defaultPosition.x || position.y !== defaultPosition.y)} onReset={fallback ? () => setImage({ position: fallback.image.position }) : undefined} resetLabel={resetLabel('settings.focal')}>
              <Segmented label={t('settings.focal')} columns={3} value={position.named ?? ''} onChange={value => setImage({ position: value })}
                options={NAMED_POSITIONS.map(([value, key]) => ({ value, label: t(key) }))} />
            </Row>
            <RangeField t={t} label={t('settings.focalX')} value={position.x} min={0} max={100} unit="%" changed={!!fallback && position.x !== defaultPosition.x} onReset={fallback ? () => setExact(defaultPosition.x, position.y) : undefined} resetLabel={resetLabel('settings.focalX')} onChange={x => setExact(x, position.y)} />
            <RangeField t={t} label={t('settings.focalY')} value={position.y} min={0} max={100} unit="%" changed={!!fallback && position.y !== defaultPosition.y} onReset={fallback ? () => setExact(position.x, defaultPosition.y) : undefined} resetLabel={resetLabel('settings.focalY')} onChange={y => setExact(position.x, y)} />
          </div>
        ),
      },
    )
  }
  if (video) {
    items.push(
      imageRange('video-blur', 'settings.blur', video.blur, RANGES.blur, blur => setVideo({ blur }), { unit: 'px' }, fallback?.video.blur),
      imageRange('video-grayscale', 'settings.grayscale', video.grayscale, RANGES.grayscale, grayscale => setVideo({ grayscale }), { unit: '%', hint: 'settings.hint.grayscale' }, fallback?.video.grayscale),
      imageRange('video-scale', 'settings.videoScale', video.scale ?? 1, RANGES.scale, scale => setVideo({ scale }), { step: 0.05, unit: '×', hint: 'settings.hint.videoScale' }, fallback?.video.scale),
      imageRange('video-opacity', 'settings.mediaOpacity', video.opacity ?? 100, { min: 0, max: 100 }, opacity => setVideo({ opacity: opacity === 100 ? undefined : opacity }), { unit: '%' }, 100),
      imageRange('video-vignette', 'settings.vignette', video.vignette ?? 0, RANGES.vignette, vignette => setVideo({ vignette: vignette || undefined }), { unit: '%', hint: 'settings.hint.vignette' }, 0),
      imageRange('video-tint', 'settings.wallpaperTint', bg.tint ?? 0, { min: 0, max: 100 }, tint => setBackground(b => ({ ...b, tint: tint || undefined })), { unit: '%', hint: 'settings.hint.wallpaperTint' }, 0),
    )
  }
  return items
}
