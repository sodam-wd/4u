/**
 * 템플릿 미리보기 (ui 소유). catalog 좌표를 viewBox 그대로 SVG로 그린다.
 * - 배경: primary → fallbackSvg → fallbackColor (로드 성공한 것만)
 * - 장식: 로드 성공한 sticker만 표시(보류 PNG 미존재 시 숨김, 깨진 이미지 노출 없음)
 * - 사진 슬롯은 자리 표시(PHOTO n)
 */
import type { Collection, Template, WindowStyle } from '../shared/types';
import { useLoadedPaths, versionedAssetUrl } from './components';

const SLOT_FILLS = ['#dac8c0', '#c2d2c8', '#c9c6dc', '#e0d2b8'];

export interface TemplatePreviewProps {
  collection: Collection;
  template: Template;
  /** 'template' = 슬롯+장식, 'background' = 자유 모드 시작 상태(배경만) */
  variant: 'template' | 'background';
  className?: string;
}

const n = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const s = (v: unknown, d: string) => (typeof v === 'string' && v ? v : d);

/** editor renderScene(drawWindowFrame)과 같은 의미/기본값 */
function PixelFrame({ ws, H, x, y, w, h, i, fill }: { ws: WindowStyle; H: number; x: number; y: number; w: number; h: number; i: number; fill: string }) {
  const k = H / 1800;
  const b = n(ws.borderWidth, Math.round(7 * k));
  const o = n(ws.outlineWidth, Math.max(2, Math.round(3 * k)));
  const t = n(ws.titleBarHeight, Math.round(32 * k));
  const so = n(ws.shadowOffset, Math.round(9 * k));
  const fs = Math.max(8, Math.round(t * 0.5));
  const pad = Math.max(6, Math.round(t * 0.35));
  const ox = x - b - o;
  const oy = y - b - t - o;
  const ow = w + 2 * (b + o);
  const oh = h + 2 * (b + o) + t;
  const text = s(ws.textColor, '#3e3434');
  const outline = s(ws.outlineColor, '#4e6d66');
  const label = ws.labels?.[i] ?? `PIC_0${i + 1}.JPG`;
  const il = Math.max(1, Math.round(o / 2));
  return (
    <g>
      {so > 0 && <rect x={ox + so} y={oy + so} width={ow} height={oh} fill={s(ws.shadowColor, '#5f8178')} />}
      <rect x={ox} y={oy} width={ow} height={oh} fill={outline} />
      <rect x={ox + o} y={oy + o} width={ow - 2 * o} height={oh - 2 * o} fill={s(ws.borderColor, '#fbf1dc')} />
      {t > 0 && (
        <>
          <rect x={ox + o} y={oy + o} width={ow - 2 * o} height={t} fill={s(ws.titleBarColor, '#eba09b')} />
          <text x={ox + o + pad} y={oy + o + t / 2} dominantBaseline="central" fontFamily="'Courier New', monospace" fontWeight="700" fontSize={fs} fill={text}>
            {label}
          </text>
          <text x={ox + ow - o - pad} y={oy + o + t / 2} dominantBaseline="central" textAnchor="end" fontFamily="'Courier New', monospace" fontWeight="700" fontSize={fs} fill={text}>
            x
          </text>
        </>
      )}
      <rect x={x - il} y={y - il} width={w + 2 * il} height={h + 2 * il} fill={outline} />
      <rect x={x} y={y} width={w} height={h} fill={fill} />
    </g>
  );
}

export function TemplatePreview({ collection, template, variant, className }: TemplatePreviewProps) {
  const { width: W, height: H } = template;
  const bg = collection.background;
  const stickerPath = new Map(collection.stickers.map((st) => [st.id, st.path]));
  const decoPaths = variant === 'template' ? template.decorations.map((d) => stickerPath.get(d.assetId)) : [];
  const loaded = useLoadedPaths([bg.primary, bg.fallbackSvg, ...decoPaths]);
  const bgPath = loaded ? [bg.primary, bg.fallbackSvg].find((p) => p && loaded.has(p)) : undefined;
  const ws = template.windowStyle;

  type Item = { z: number; key: string; node: JSX.Element };
  const items: Item[] = [];
  if (variant === 'template') {
    template.photoSlots.forEach((sl, i) => {
      const cx = sl.x + sl.w / 2;
      const cy = sl.y + sl.h / 2;
      const fill = SLOT_FILLS[i % 4];
      items.push({
        z: sl.z,
        key: `slot${i}`,
        node: (
          <g transform={sl.rotation ? `rotate(${sl.rotation} ${cx} ${cy})` : undefined}>
            {ws?.kind === 'pixel-diary' ? (
              <PixelFrame ws={ws} H={H} x={sl.x} y={sl.y} w={sl.w} h={sl.h} i={i} fill={fill} />
            ) : (
              <rect x={sl.x} y={sl.y} width={sl.w} height={sl.h} fill={fill} opacity={0.92} />
            )}
            <text x={cx} y={cy} textAnchor="middle" dominantBaseline="central" fontFamily="monospace" fontWeight="700" fontSize={Math.min(sl.w, sl.h) * 0.12} fill="#6b6170">
              PHOTO {i + 1}
            </text>
          </g>
        ),
      });
    });
    template.decorations.forEach((d, i) => {
      const p = stickerPath.get(d.assetId);
      if (!p || !loaded?.has(p)) return;
      const cx = d.x + d.w / 2;
      const cy = d.y + d.h / 2;
      items.push({
        z: d.z,
        key: `deco${i}`,
        node: (
          <image
            href={versionedAssetUrl(p)}
            x={d.x}
            y={d.y}
            width={d.w}
            height={d.h}
            preserveAspectRatio="xMidYMid meet"
            transform={d.rotation ? `rotate(${d.rotation} ${cx} ${cy})` : undefined}
          />
        ),
      });
    });
  }
  items.sort((a, b) => a.z - b.z);

  return (
    <svg className={`tpl-preview ${className ?? ''}`} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${collection.name} 미리보기`} preserveAspectRatio="xMidYMid meet">
      <rect width={W} height={H} fill={bg.fallbackColor ?? '#ffffff'} />
      {bgPath && <image href={versionedAssetUrl(bgPath)} width={W} height={H} preserveAspectRatio="xMidYMid slice" />}
      {items.map((it) => (
        <g key={it.key}>{it.node}</g>
      ))}
      {variant === 'template' && ws?.kind === 'pixel-diary' && typeof ws.footerText === 'string' && (
        <text
          x={W / 2}
          y={H - n(ws.footerBottom, Math.round(52 * (H / 1800)))}
          textAnchor="middle"
          fontFamily="'Courier New', monospace"
          fontSize={n(ws.footerSize, Math.round(40 * (H / 1800)))}
          fill={s(ws.footerColor, '#557a70')}
        >
          {ws.footerText}
        </text>
      )}
    </svg>
  );
}

/** 해당 규격 템플릿 찾기 (없으면 첫 템플릿) */
export function templateFor(collection: Collection, layoutId: string): Template {
  return collection.templates.find((t) => t.layoutId === layoutId) ?? collection.templates[0];
}

/** 로드 가능한 장식 개수 (자유 모드 트레이 안내용) */
export function useAvailableStickerCount(collection: Collection): number | null {
  const loaded = useLoadedPaths(collection.stickers.map((st) => st.path));
  return loaded ? collection.stickers.filter((st) => loaded.has(st.path)).length : null;
}
