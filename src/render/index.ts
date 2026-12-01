/**
 * 공통 Scene 렌더러 (editor 소유). editor 미리보기, PNG export, video(움직이는 네컷)가 함께 사용한다.
 *
 * renderScene은 "현재 ctx 변환 기준 scene 좌표"로 그린다. 호출자가 표시 배율/DPR을
 * ctx.setTransform으로 지정한다. (exportPng는 scene.width×height 캔버스에 1:1)
 * - x,y = 박스 좌상단, rotation = 도(deg) 단위 박스 중심 회전, z 오름차순(동일 z는 배열 순서)
 * - crop = 원본 기준 정규화(0..1). 없으면 박스 비율 cover
 * - MediaMap에 없는 키는 그리지 않는다(누락 장식 숨김). 배경 이미지가 없으면 background.color
 * - media.photos[photoId]에 video 요소를 넣으면 현재 프레임을 그린다(데이터 없으면 생략)
 */
import { loadImage, loadImages } from '../shared/assets';
import type {
  CapturedPhoto,
  CropRect,
  Layer,
  MediaMap,
  PhotoLayer,
  Scene,
  StickerLayer,
  WindowStyle,
} from '../shared/types';

// ───────────── 미디어 크기/준비 ─────────────

export interface Size {
  w: number;
  h: number;
}

/** CanvasImageSource의 원본 픽셀 크기. 알 수 없거나 준비 전이면 0 */
export function sourceSize(src: CanvasImageSource): Size {
  if (typeof HTMLVideoElement !== 'undefined' && src instanceof HTMLVideoElement) {
    return { w: src.videoWidth, h: src.videoHeight };
  }
  if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) {
    return { w: src.naturalWidth, h: src.naturalHeight };
  }
  if (typeof VideoFrame !== 'undefined' && src instanceof VideoFrame) {
    return { w: src.displayWidth, h: src.displayHeight };
  }
  if (typeof SVGImageElement !== 'undefined' && src instanceof SVGImageElement) {
    return { w: src.width.baseVal.value, h: src.height.baseVal.value };
  }
  const any = src as { width?: unknown; height?: unknown };
  return {
    w: typeof any.width === 'number' ? any.width : 0,
    h: typeof any.height === 'number' ? any.height : 0,
  };
}

function isDrawable(src: CanvasImageSource): boolean {
  if (typeof HTMLVideoElement !== 'undefined' && src instanceof HTMLVideoElement) {
    return src.readyState >= 2 && src.videoWidth > 0;
  }
  if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) {
    return src.complete && src.naturalWidth > 0;
  }
  return true;
}

// ───────────── crop ─────────────

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 원본(srcW×srcH)을 박스(boxW×boxH)에 cover로 채우는 정규화 crop */
export function coverCrop(srcW: number, srcH: number, boxW: number, boxH: number): CropRect {
  if (!(srcW > 0 && srcH > 0 && boxW > 0 && boxH > 0)) return { x: 0, y: 0, w: 1, h: 1 };
  const srcA = srcW / srcH;
  const boxA = boxW / boxH;
  if (srcA > boxA) {
    const w = boxA / srcA;
    return { x: (1 - w) / 2, y: 0, w, h: 1 };
  }
  const h = srcA / boxA;
  return { x: 0, y: (1 - h) / 2, w: 1, h };
}

/** crop을 0..1 범위로 보정 */
export function clampCrop(c: CropRect): CropRect {
  const w = clamp(c.w, 0.01, 1);
  const h = clamp(c.h, 0.01, 1);
  return { w, h, x: clamp(c.x, 0, 1 - w), y: clamp(c.y, 0, 1 - h) };
}

// ───────────── Pixel Diary 창 테두리 ─────────────

/** windowStyle 필드 해석 결과(scene 픽셀) */
export interface ResolvedWindowStyle {
  titleBarColor: string;
  borderColor: string;
  shadowColor: string;
  outlineColor: string;
  textColor: string;
  titleBarHeight: number;
  borderWidth: number;
  outlineWidth: number;
  shadowOffset: number;
  labels: string[];
  footerText?: string;
  footerColor: string;
  footerSize: number;
  /** 하단 브랜드 텍스트 기준선의 하단 여백 */
  footerBottom: number;
  /** 별칭 footerX/footerY(텍스트 중앙, middle baseline) 지정 시 */
  footerX?: number;
  footerY?: number;
  titleFontSize?: number;
  showClose: boolean;
}

const str = (v: unknown, d: string) => (typeof v === 'string' && v ? v : d);
const numOr = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);

/**
 * 필드 의미 (catalog windowStyle, 모두 선택):
 *  titleBarColor 코랄 타이틀바, borderColor 크림 창 테두리, shadowColor 픽셀 그림자,
 *  outlineColor 창 외곽선, textColor 타이틀 글자, labels[i] i번째 사진 창 라벨(PhotoLayer.label 우선),
 *  footerText 하단 브랜드, footerColor, footerSize(px), footerBottom(하단 여백 px),
 *  titleBarHeight, borderWidth, outlineWidth, shadowOffset (scene px; 기본값은 height 1800 기준 비례)
 *  별칭: titleTextColor(=textColor), titleFontSize, showClose(false면 'x' 숨김), footerFontSize(=footerSize),
 *  footerX/footerY(텍스트 중앙 middle baseline; 지정 시 footerBottom 대신 사용)
 * 사진 슬롯(x,y,w,h)은 "사진 영역"이다. 창 프레임은 슬롯 바깥으로
 *  위: outline+titleBarHeight+borderWidth, 좌/우/아래: outline+borderWidth (+그림자 shadowOffset 우하단)
 * 만큼 확장되어 그려지므로 catalog 슬롯은 그 여백을 확보해야 한다.
 */
export function resolveWindowStyle(ws: WindowStyle, scene: Scene): ResolvedWindowStyle {
  const s = scene.height / 1800;
  return {
    titleBarColor: str(ws.titleBarColor, '#eba09b'),
    borderColor: str(ws.borderColor, '#fbf1dc'),
    shadowColor: str(ws.shadowColor, '#5f8178'),
    outlineColor: str(ws.outlineColor, '#4e6d66'),
    textColor: str(ws.textColor, str(ws.titleTextColor, '#3e3434')),
    titleBarHeight: numOr(ws.titleBarHeight, Math.round(32 * s)),
    borderWidth: numOr(ws.borderWidth, Math.round(7 * s)),
    outlineWidth: numOr(ws.outlineWidth, Math.max(2, Math.round(3 * s))),
    shadowOffset: numOr(ws.shadowOffset, Math.round(9 * s)),
    labels: Array.isArray(ws.labels) ? ws.labels.filter((l): l is string => typeof l === 'string') : [],
    footerText: typeof ws.footerText === 'string' ? ws.footerText : undefined,
    footerColor: str(ws.footerColor, '#557a70'),
    footerSize: numOr(ws.footerSize, numOr(ws.footerFontSize, Math.round(40 * s))),
    footerBottom: numOr(ws.footerBottom, Math.round(52 * s)),
    footerX: typeof ws.footerX === 'number' ? ws.footerX : undefined,
    footerY: typeof ws.footerY === 'number' ? ws.footerY : undefined,
    titleFontSize: typeof ws.titleFontSize === 'number' && ws.titleFontSize > 0 ? ws.titleFontSize : undefined,
    showClose: ws.showClose !== false,
  };
}

/** 사진 영역 기준 창 프레임 바깥 여백 (편집 히트 테스트/레이아웃용) */
export function windowFrameInsets(r: ResolvedWindowStyle) {
  const side = r.outlineWidth + r.borderWidth;
  return { top: side + r.titleBarHeight, left: side, right: side + r.shadowOffset, bottom: side + r.shadowOffset };
}

/** ctx 원점 = 사진 중심(회전 적용 후), 반전은 적용하지 않은 상태에서 호출 */
function drawWindowFrame(ctx: CanvasRenderingContext2D, w: number, h: number, r: ResolvedWindowStyle, label: string) {
  const b = r.borderWidth;
  const o = r.outlineWidth;
  const T = r.titleBarHeight;
  const left = -w / 2 - b - o;
  const top = -h / 2 - b - T - o;
  const fw = w + 2 * (b + o);
  const fh = h + 2 * (b + o) + T;
  // 픽셀 그림자
  if (r.shadowOffset > 0) {
    ctx.fillStyle = r.shadowColor;
    ctx.fillRect(left + r.shadowOffset, top + r.shadowOffset, fw, fh);
  }
  // 외곽선 + 크림 테두리
  ctx.fillStyle = r.outlineColor;
  ctx.fillRect(left, top, fw, fh);
  ctx.fillStyle = r.borderColor;
  ctx.fillRect(left + o, top + o, fw - 2 * o, fh - 2 * o);
  // 타이틀바
  if (T > 0) {
    ctx.fillStyle = r.titleBarColor;
    ctx.fillRect(left + o, top + o, fw - 2 * o, T);
    const fs = r.titleFontSize ?? Math.max(8, Math.round(T * 0.5));
    ctx.fillStyle = r.textColor;
    ctx.font = `bold ${fs}px "Courier New", ui-monospace, monospace`;
    ctx.textBaseline = 'middle';
    const cy = top + o + T / 2;
    const pad = Math.max(6, Math.round(T * 0.35));
    ctx.textAlign = 'left';
    ctx.fillText(label, left + o + pad, cy, Math.max(10, fw - 2 * o - pad * 3 - fs));
    if (r.showClose) {
      ctx.textAlign = 'right';
      ctx.fillText('x', left + fw - o - pad, cy);
    }
  }
  // 사진 영역 안쪽 얇은 외곽선
  ctx.fillStyle = r.outlineColor;
  const il = Math.max(1, Math.round(o / 2));
  ctx.fillRect(-w / 2 - il, -h / 2 - il, w + 2 * il, h + 2 * il);
}

function drawFooter(ctx: CanvasRenderingContext2D, scene: Scene, r: ResolvedWindowStyle) {
  if (!r.footerText) return;
  ctx.save();
  ctx.fillStyle = r.footerColor;
  ctx.font = `${r.footerSize}px "Courier New", ui-monospace, monospace`;
  ctx.textAlign = 'center';
  if (r.footerY !== undefined) {
    ctx.textBaseline = 'middle';
    ctx.fillText(r.footerText, r.footerX ?? scene.width / 2, r.footerY);
  } else {
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(r.footerText, r.footerX ?? scene.width / 2, scene.height - r.footerBottom);
  }
  ctx.restore();
}

// ───────────── renderScene ─────────────

/** z 오름차순 안정 정렬 */
export function sortLayers(layers: Layer[]): Layer[] {
  return layers
    .map((l, i) => ({ l, i }))
    .sort((a, b) => a.l.z - b.l.z || a.i - b.i)
    .map((e) => e.l);
}

/** PhotoLayer의 창 라벨: layer.label → windowStyle.labels[사진 순번] → PIC_0n.JPG */
export function photoLabel(scene: Scene, layer: PhotoLayer, r?: ResolvedWindowStyle): string {
  if (layer.label) return layer.label;
  const idx = scene.layers.filter((l) => l.kind === 'photo').indexOf(layer);
  const n = idx < 0 ? 0 : idx;
  return r?.labels[n] ?? `PIC_${String(n + 1).padStart(2, '0')}.JPG`;
}

function drawBackground(ctx: CanvasRenderingContext2D, scene: Scene, media: MediaMap) {
  ctx.fillStyle = scene.background.color || '#ffffff';
  ctx.fillRect(0, 0, scene.width, scene.height);
  const bg = media.background;
  if (!bg || !isDrawable(bg)) return;
  const { w, h } = sourceSize(bg);
  try {
    if (w > 0 && h > 0) {
      const c = coverCrop(w, h, scene.width, scene.height);
      ctx.drawImage(bg, c.x * w, c.y * h, c.w * w, c.h * h, 0, 0, scene.width, scene.height);
    } else {
      ctx.drawImage(bg, 0, 0, scene.width, scene.height);
    }
  } catch {
    /* 손상 이미지: 색 배경 유지 */
  }
}

function drawPhoto(
  ctx: CanvasRenderingContext2D,
  scene: Scene,
  layer: PhotoLayer,
  src: CanvasImageSource | undefined,
  ws: ResolvedWindowStyle | null,
) {
  const ready = !!src && isDrawable(src);
  // 창 테두리는 사진이 아직 없더라도(영상 프레임 준비 전) 그려 레이아웃을 유지하지만,
  // 매핑 자체가 없으면(누락) 아무것도 그리지 않는다.
  if (!src) return;
  ctx.save();
  ctx.translate(layer.x + layer.w / 2, layer.y + layer.h / 2);
  ctx.rotate((layer.rotation * Math.PI) / 180);
  if (ws) drawWindowFrame(ctx, layer.w, layer.h, ws, photoLabel(scene, layer, ws));
  if (ready) {
    const { w, h } = sourceSize(src);
    if (w > 0 && h > 0) {
      const c = clampCrop(layer.crop ?? coverCrop(w, h, layer.w, layer.h));
      if (layer.flip) ctx.scale(-1, 1);
      try {
        ctx.drawImage(src, c.x * w, c.y * h, c.w * w, c.h * h, -layer.w / 2, -layer.h / 2, layer.w, layer.h);
      } catch {
        /* 프레임 디코딩 실패 등: 생략 */
      }
    }
  }
  ctx.restore();
}

function drawSticker(ctx: CanvasRenderingContext2D, layer: StickerLayer, src: CanvasImageSource | undefined) {
  if (!src || !isDrawable(src)) return;
  ctx.save();
  ctx.translate(layer.x + layer.w / 2, layer.y + layer.h / 2);
  ctx.rotate((layer.rotation * Math.PI) / 180);
  if (layer.flip) ctx.scale(-1, 1);
  try {
    ctx.drawImage(src, -layer.w / 2, -layer.h / 2, layer.w, layer.h);
  } catch {
    /* 손상 이미지: 숨김 */
  }
  ctx.restore();
}

/**
 * Scene을 ctx에 그린다. ctx의 현재 변환이 scene 좌표계여야 한다.
 * @param _time 예약(움직이는 네컷 등). 현재 프레임은 media.photos의 video 요소 상태를 그대로 사용.
 */
export function renderScene(ctx: CanvasRenderingContext2D, scene: Scene, media: MediaMap, _time?: number): void {
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  drawBackground(ctx, scene, media);
  const ws = scene.windowStyle?.kind === 'pixel-diary' ? resolveWindowStyle(scene.windowStyle, scene) : null;
  if (ws) drawFooter(ctx, scene, ws);
  for (const layer of sortLayers(scene.layers)) {
    if (layer.kind === 'photo') drawPhoto(ctx, scene, layer, media.photos[layer.photoId], ws);
    else drawSticker(ctx, layer, media.assets[layer.path]);
  }
  ctx.restore();
}

// ───────────── 미디어 로드 ─────────────

/** 배경 이미지 대체 경로(primary 실패 시 fallbackSvg). editor compose 단계에서 등록 */
const backgroundFallbacks = new Map<string, string>();

export function registerBackgroundFallback(primary: string, fallback: string): void {
  if (primary && fallback && primary !== fallback) backgroundFallbacks.set(primary, fallback);
}

/** 배경 이미지 로드: image → 등록된 fallback 순. 모두 실패하면 undefined(색 배경) */
export async function loadBackground(image?: string): Promise<HTMLImageElement | undefined> {
  const seen = new Set<string>();
  let path = image;
  while (path && !seen.has(path)) {
    seen.add(path);
    const img = await loadImage(path);
    if (img) return img;
    path = backgroundFallbacks.get(path);
  }
  return undefined;
}

const photoCache = new WeakMap<CapturedPhoto, Promise<HTMLImageElement | null>>();

/** 사용자 사진 로드(object URL). EXIF 방향은 브라우저 기본(image-orientation: from-image)으로 적용 */
export function loadPhoto(photo: CapturedPhoto): Promise<HTMLImageElement | null> {
  const hit = photoCache.get(photo);
  if (hit) return hit;
  const p = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img.naturalWidth > 0 ? img : null);
    img.onerror = () => resolve(null);
    img.src = photo.url;
  });
  photoCache.set(photo, p);
  return p;
}

/** Scene에 필요한 배경/사진/스티커 로드. 실패한 항목은 맵에서 빠진다 */
export async function loadSceneMedia(scene: Scene, photos: CapturedPhoto[]): Promise<MediaMap> {
  const needed = new Set(scene.layers.filter((l): l is PhotoLayer => l.kind === 'photo').map((l) => l.photoId));
  const stickerPaths = scene.layers.filter((l): l is StickerLayer => l.kind === 'sticker').map((l) => l.path);
  const [background, assets, loaded] = await Promise.all([
    loadBackground(scene.background.image),
    loadImages(stickerPaths),
    Promise.all(photos.filter((p) => needed.has(p.id)).map(async (p) => [p.id, await loadPhoto(p)] as const)),
  ]);
  const photoMap: Record<string, CanvasImageSource> = {};
  for (const [id, img] of loaded) if (img) photoMap[id] = img;
  return { background, photos: photoMap, assets };
}

// ───────────── PNG ─────────────

/** scene.width×height 원본 해상도 PNG */
export function exportPng(scene: Scene, media: MediaMap): Promise<Blob> {
  return new Promise((resolve, reject) => {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(scene.width);
    canvas.height = Math.round(scene.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      reject(new Error('Canvas 2D를 사용할 수 없습니다'));
      return;
    }
    renderScene(ctx, scene, media);
    canvas.toBlob((blob) => {
      canvas.width = 0;
      canvas.height = 0;
      if (blob && blob.size > 0) resolve(blob);
      else reject(new Error('PNG 생성에 실패했습니다'));
    }, 'image/png');
  });
}
