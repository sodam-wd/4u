/**
 * 템플릿 미리보기 (ui 소유). catalog 좌표를 viewBox 그대로 SVG로 그린다.
 * - 배경: primary → fallbackSvg → fallbackColor (로드 성공한 것만)
 * - 장식: 로드 성공한 sticker만 표시(보류 PNG 미존재 시 숨김, 깨진 이미지 노출 없음)
 * - 사진 슬롯은 흰 빈 네모(글자/색 없음)
 * - 브랜드(4U.exe + 오늘 날짜): editor/render의 BrandLayout을 그대로 SVG로 그림 (실제 출력과 같은 자리)
 */
import { useEffect, useMemo, useState } from 'react';
import { FORMATS, type Collection, type Template, type WindowStyle } from '../shared/types';
import { brandLayout, type BrandLayout } from '../render';
import { alignSlots, collectionBackground, formatTemplate, freeSceneBrand, templateBrandLayout } from '../editor/compose';
import { useLoadedPaths, versionedAssetUrl } from './components';

const SLOT_FILL = '#ffffff';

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

/** 미리보기 브랜드 배치: template=composeTemplateScene과 동일, background=FreeEditor 시작 상태와 동일 */
function useBrandLayout(collection: Collection, template: Template, variant: 'template' | 'background'): BrandLayout | null {
  return useMemo(() => {
    try {
      if (variant === 'template') return templateBrandLayout(collection, template);
      const format = FORMATS[template.layoutId] ?? { id: template.layoutId, label: '', width: template.width, height: template.height };
      const bg = collectionBackground(collection);
      // FreeEditor와 동일: 규격 템플릿(formatTemplate)의 창 스타일
      const ftWs = formatTemplate(collection, format)?.windowStyle;
      const windowStyle = ftWs ? { ...ftWs } : undefined;
      const sceneBrand = freeSceneBrand(format, alignSlots(collection, format), bg.color, windowStyle);
      return brandLayout({ width: format.width, height: format.height, background: bg, windowStyle, brand: sceneBrand, layers: [] });
    } catch {
      return null;
    }
  }, [collection, template, variant]);
}

/** 배경 원본 크기 캐시 (SVG는 viewBox, 래스터는 natural 크기) */
const bgSizeCache = new Map<string, Promise<{ w: number; h: number } | null>>();

function readBgSize(path: string): Promise<{ w: number; h: number } | null> {
  let pr = bgSizeCache.get(path);
  if (!pr) {
    const url = versionedAssetUrl(path);
    pr = (async () => {
      if (/\.svg(\?|$)/i.test(path)) {
        try {
          const txt = await (await fetch(url)).text();
          const m = /<svg[^>]*\bviewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(txt);
          if (m && +m[1] > 0 && +m[2] > 0) return { w: +m[1], h: +m[2] };
        } catch {
          /* 아래 이미지 크기로 */
        }
      }
      return new Promise<{ w: number; h: number } | null>((resolve) => {
        const im = new Image();
        im.onload = () => resolve(im.naturalWidth > 0 && im.naturalHeight > 0 ? { w: im.naturalWidth, h: im.naturalHeight } : null);
        im.onerror = () => resolve(null);
        im.src = url;
      });
    })();
    bgSizeCache.set(path, pr);
  }
  return pr;
}

/**
 * 배경 cover 박스. Chromium은 viewBox만 있는 SVG를 <image preserveAspectRatio="slice">로 채우지 않으므로
 * 원본 비율로 직접 cover 박스를 계산한다(바깥 svg가 viewBox 밖을 잘라냄). editor drawBackground cover와 동일.
 */
function useCoverBox(path: string | undefined, W: number, H: number) {
  const [size, setSize] = useState<{ path: string; w: number; h: number } | null>(null);
  useEffect(() => {
    if (!path) return;
    let alive = true;
    readBgSize(path).then((sz) => alive && sz && setSize({ path, ...sz }));
    return () => {
      alive = false;
    };
  }, [path]);
  if (!path || !size || size.path !== path) return { x: 0, y: 0, width: W, height: H };
  const k = Math.max(W / size.w, H / size.h);
  const width = size.w * k;
  const height = size.h * k;
  return { x: (W - width) / 2, y: (H - height) / 2, width, height };
}

const anchor = (a: 'center' | 'left') => (a === 'center' ? 'middle' : 'start');

/** render drawBrand와 같은 글꼴/색/기준선(middle)으로 SVG 텍스트 */
function BrandText({ L }: { L: BrandLayout }) {
  return (
    <g aria-hidden="true">
      {L.name && (
        <text x={L.nameX} y={L.nameY} textAnchor={anchor(L.nameAlign)} dominantBaseline="central" style={{ font: L.nameFont }} fill={L.nameColor}>
          {L.name}
        </text>
      )}
      {L.date && (
        <text x={L.dateX} y={L.dateY} textAnchor={anchor(L.dateAlign)} dominantBaseline="central" style={{ font: L.dateFont }} fill={L.dateColor}>
          {L.date}
        </text>
      )}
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
  const cover = useCoverBox(bgPath, W, H);
  const ws = template.windowStyle;
  const brand = useBrandLayout(collection, template, variant);

  type Item = { z: number; key: string; node: JSX.Element };
  const items: Item[] = [];
  if (variant === 'template') {
    template.photoSlots.forEach((sl, i) => {
      const cx = sl.x + sl.w / 2;
      const cy = sl.y + sl.h / 2;
      items.push({
        z: sl.z,
        key: `slot${i}`,
        node: (
          <g transform={sl.rotation ? `rotate(${sl.rotation} ${cx} ${cy})` : undefined}>
            {ws?.kind === 'pixel-diary' ? (
              <PixelFrame ws={ws} H={H} x={sl.x} y={sl.y} w={sl.w} h={sl.h} i={i} fill={SLOT_FILL} />
            ) : (
              <rect x={sl.x} y={sl.y} width={sl.w} height={sl.h} fill={SLOT_FILL} stroke="#514263" strokeOpacity={0.12} strokeWidth={1} vectorEffect="non-scaling-stroke" />
            )}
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
      {bgPath && <image href={versionedAssetUrl(bgPath)} x={cover.x} y={cover.y} width={cover.width} height={cover.height} preserveAspectRatio="none" />}
      {items.map((it) => (
        <g key={it.key}>{it.node}</g>
      ))}
      {brand && <BrandText L={brand} />}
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
