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
import { isSafeAssetPath, loadImage, loadImages, versionedAssetUrl } from '../shared/assets';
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
  /** 좁은 창 타이틀 최소 글자 크기(높이 1800 기준 8px) */
  minTitleFontSize: number;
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
    minTitleFontSize: Math.max(4, Math.round(8 * s)),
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
    // 좁은 창: 글자를 가로로 찌그러뜨리지 않고 글자 크기를 줄여 맞춤(최소 8px@1800), 그래도 넘치면 말줄임
    let fs = r.titleFontSize ?? Math.max(8, Math.round(T * 0.5));
    const minFs = Math.min(fs, r.minTitleFontSize);
    const setFont = () => (ctx.font = `bold ${fs}px "Courier New", ui-monospace, monospace`);
    ctx.fillStyle = r.textColor;
    ctx.textBaseline = 'middle';
    const cy = top + o + T / 2;
    const pad = Math.max(6, Math.round(T * 0.35));
    const avail = () => fw - 2 * o - pad * 2 - (r.showClose ? pad + ctx.measureText('x').width : 0);
    setFont();
    while (fs > minFs && ctx.measureText(label).width > avail()) {
      fs -= 1;
      setFont();
    }
    let text = label;
    if (ctx.measureText(text).width > avail()) {
      let n = label.length;
      while (n > 0 && ctx.measureText(label.slice(0, n) + '…').width > avail()) n -= 1;
      text = n > 0 ? label.slice(0, n) + '…' : '';
    }
    ctx.textAlign = 'left';
    if (text) ctx.fillText(text, left + o + pad, cy);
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

// ───────────── 프레임 브랜딩 (Scene.brand) ─────────────

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * 브랜드 배치 결과(scene px). TemplatePreview(SVG)도 이 값을 그대로 쓴다.
 * - kind 'stack': 이름(위) + 날짜(아래) 2줄, 가운데 정렬
 * - kind 'inline': "이름  날짜" 한 줄, 왼쪽 정렬 두 조각(블록 전체는 가운데)
 * - kind 'footer': Pixel Diary. windowStyle.footerText(빈 문자열이면 brand.name)를 기존 footer 자리/스타일로,
 *   날짜는 그 아래 작은 줄
 * 텍스트 y는 모두 textBaseline 'middle'(SVG dominant-baseline="central") 기준. x는 textAlign 기준.
 */
export interface BrandLayout {
  kind: 'stack' | 'inline' | 'footer';
  name: string;
  date: string;
  nameX: number;
  nameY: number;
  nameAlign: 'center' | 'left';
  nameSize: number;
  /** canvas font 문자열 */
  nameFont: string;
  nameColor: string;
  dateX: number;
  dateY: number;
  dateAlign: 'center' | 'left';
  dateSize: number;
  dateFont: string;
  dateColor: string;
  /** 충돌 판정에 쓴 블록 경계(여백 제외) */
  box: Rect;
}

export const BRAND_NAME_FONT = 'Arial, "Helvetica Neue", sans-serif';
export const BRAND_DATE_FONT = '"Courier New", ui-monospace, monospace';
/** 글자 폭 추정 계수(측정 없이 결정적으로 배치 → canvas/SVG 동일 결과) */
const NAME_CH = 0.64;
const DATE_CH = 0.6;

/** 블록 중심(cx, cy)과 이름 크기 S로 stack/inline 레이아웃 생성 */
function makeBrandBlock(
  kind: 'stack' | 'inline',
  name: string,
  date: string,
  cx: number,
  cy: number,
  S: number,
  colors: { name: string; date: string },
): BrandLayout {
  const nameSize = Math.round(S);
  const nameW = nameSize * NAME_CH * name.length;
  const base = {
    name,
    date,
    nameSize,
    nameFont: `italic 900 ${nameSize}px ${BRAND_NAME_FONT}`,
    nameColor: colors.name,
    dateColor: colors.date,
  };
  if (kind === 'stack') {
    const dateSize = Math.max(8, Math.round(S * 0.42));
    const gap = Math.round(S * 0.14);
    const h = nameSize + gap + dateSize;
    const w = Math.max(nameW, dateSize * DATE_CH * date.length);
    const top = cy - h / 2;
    return {
      ...base,
      kind,
      nameX: cx,
      nameY: top + nameSize / 2,
      nameAlign: 'center',
      dateX: cx,
      dateY: top + nameSize + gap + dateSize / 2,
      dateAlign: 'center',
      dateSize,
      dateFont: `bold ${dateSize}px ${BRAND_DATE_FONT}`,
      box: { x: cx - w / 2, y: top, w, h },
    };
  }
  const dateSize = Math.max(8, Math.round(S * 0.56));
  const gap = Math.round(S * 0.45);
  const dateW = dateSize * DATE_CH * date.length;
  const w = nameW + gap + dateW;
  const left = cx - w / 2;
  return {
    ...base,
    kind,
    nameX: left,
    nameY: cy,
    nameAlign: 'left',
    dateX: left + nameW + gap,
    dateY: cy + Math.round(S * 0.06),
    dateAlign: 'left',
    dateSize,
    dateFont: `bold ${dateSize}px ${BRAND_DATE_FONT}`,
    box: { x: left, y: cy - nameSize / 2, w, h: nameSize },
  };
}

function hexLuminance(hex: string): number | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const v = m[1].length === 3 ? m[1].split('').map((c) => c + c).join('') : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** 배경색(scene.background.color) 밝기에 따른 브랜드 색 */
export function brandColors(bgColor: string): { name: string; date: string } {
  const l = hexLuminance(bgColor || '#ffffff');
  if (l !== null && l < 0.45) return { name: '#f4eefa', date: '#d8cfe4' };
  return { name: '#4b3f5e', date: '#5f5373' };
}

/** 회전된 박스의 축 정렬 경계 */
export function rotatedBounds(x: number, y: number, w: number, h: number, rotation: number): Rect {
  const a = (rotation * Math.PI) / 180;
  const c = Math.abs(Math.cos(a));
  const s = Math.abs(Math.sin(a));
  const bw = w * c + h * s;
  const bh = w * s + h * c;
  return { x: x + w / 2 - bw / 2, y: y + h / 2 - bh / 2, w: bw, h: bh };
}

const intersects = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** scene 레이어(사진=창 프레임 포함, 장식)의 축 정렬 경계 */
export function layerObstacles(scene: Scene): Rect[] {
  const ws = scene.windowStyle?.kind === 'pixel-diary' ? resolveWindowStyle(scene.windowStyle, scene) : null;
  const ins = ws ? windowFrameInsets(ws) : null;
  return scene.layers.map((l) => {
    if (l.kind === 'photo' && ins) {
      // 프레임은 비대칭 → 보수적으로 중심 대칭 확장 후 회전 경계
      const ex = Math.max(ins.left, ins.right);
      const ey = Math.max(ins.top, ins.bottom);
      return rotatedBounds(l.x - ex, l.y - ey, l.w + 2 * ex, l.h + 2 * ey, l.rotation);
    }
    return rotatedBounds(l.x, l.y, l.w, l.h, l.rotation);
  });
}

/** 기본 이름 크기(scene 높이 1800 기준 44px) */
export const brandBaseSize = (height: number) => Math.round(44 * (height / 1800));

/**
 * 장애물과 겹치지 않는 하단 브랜드 자리 탐색.
 * 후보 우선순위: stack 1.0 → stack 0.85 → inline 0.8 → stack 0.72 → inline 0.7/0.6/0.5 (× brandBaseSize).
 * 각 후보는 가로 중앙, 하단 여백(높이 1.8%)에서 위로 2px씩 하단 30% 구간을 스캔,
 * 블록 경계 + 여백(max(4, 0.15·S))이 어떤 장애물과도 겹치지 않는 첫 자리.
 * 모두 실패하면 하단 중앙 inline 0.5(겹침 허용).
 */
export function placeBrand(
  width: number,
  height: number,
  name: string,
  date: string,
  obstacles: Rect[],
  colors: { name: string; date: string },
): BrandLayout {
  const S0 = brandBaseSize(height);
  const margin = Math.round(height * 0.018);
  const cx = width / 2;
  const cands: ['stack' | 'inline', number][] = [
    ['stack', 1],
    ['stack', 0.85],
    ['inline', 0.8],
    ['stack', 0.72],
    ['inline', 0.7],
    ['inline', 0.6],
    ['inline', 0.5],
  ];
  const minY = height * 0.7;
  for (const [kind, k] of cands) {
    const S = S0 * k;
    const pad = Math.max(4, Math.round(S * 0.15));
    const probe = makeBrandBlock(kind, name, date, cx, 0, S, colors);
    const bw = probe.box.w;
    const bh = probe.box.h;
    if (bw + 2 * pad > width) continue;
    for (let cy = Math.round(height - margin - bh / 2); cy - bh / 2 >= minY; cy -= 2) {
      const r = { x: cx - bw / 2 - pad, y: cy - bh / 2 - pad, w: bw + 2 * pad, h: bh + 2 * pad };
      if (!obstacles.some((o) => intersects(r, o))) return makeBrandBlock(kind, name, date, cx, cy, S, colors);
    }
  }
  const S = S0 * 0.5;
  return makeBrandBlock('inline', name, date, cx, Math.round(height - margin - S / 2), S, colors);
}

/** Pixel Diary: 기존 footer(이름) + 아래 날짜 */
function footerBrand(scene: Scene, r: ResolvedWindowStyle, name: string, date: string): BrandLayout {
  const fs = r.footerSize;
  const dateSize = Math.max(8, Math.round(fs * 0.5));
  const cx = r.footerX ?? scene.width / 2;
  // 이름 중앙선: footerY(middle) 또는 기존 alphabetic 기준선(H - footerBottom)에서 0.35em 위
  const nameY = r.footerY ?? scene.height - r.footerBottom - Math.round(fs * 0.35);
  const dateY = nameY + Math.round(fs * 0.5 + dateSize * 0.85);
  const w = Math.max(fs * DATE_CH * name.length, dateSize * DATE_CH * date.length);
  return {
    kind: 'footer',
    name,
    date,
    nameX: cx,
    nameY,
    nameAlign: 'center',
    nameSize: fs,
    nameFont: `${fs}px ${BRAND_DATE_FONT}`,
    nameColor: r.footerColor,
    dateX: cx,
    dateY,
    dateAlign: 'center',
    dateSize,
    dateFont: `bold ${dateSize}px ${BRAND_DATE_FONT}`,
    dateColor: r.footerColor,
    box: { x: cx - w / 2, y: nameY - fs / 2, w, h: dateY + dateSize / 2 - (nameY - fs / 2) },
  };
}

/**
 * Scene의 브랜드 배치. brand가 없으면 null.
 * - Pixel Diary(windowStyle.footerText 있음): footer 통합(이름=footerText, 날짜는 아래)
 * - brand.x/y(+size)가 있으면 그 중심에 stack — FreeEditor가 자동 정렬 슬롯 기준으로 고정한 자리
 * - 그 외: 현재 레이어(사진 창 프레임 포함 + 장식)와 겹치지 않는 하단 자리 자동 탐색(placeBrand)
 */
export function brandLayout(scene: Scene): BrandLayout | null {
  const b = scene.brand;
  if (!b || !(b.name || b.date)) return null;
  const name = b.name ?? '';
  const date = b.date ?? '';
  const ws = scene.windowStyle?.kind === 'pixel-diary' ? resolveWindowStyle(scene.windowStyle, scene) : null;
  if (ws && ws.footerText !== undefined) return footerBrand(scene, ws, ws.footerText || name, date);
  const colors = brandColors(scene.background.color);
  if (typeof b.x === 'number' && typeof b.y === 'number') {
    const S = typeof b.size === 'number' && b.size > 0 ? b.size : brandBaseSize(scene.height);
    return makeBrandBlock('stack', name, date, b.x, b.y, S, colors);
  }
  return placeBrand(scene.width, scene.height, name, date, layerObstacles(scene), colors);
}

function drawBrand(ctx: CanvasRenderingContext2D, L: BrandLayout) {
  ctx.save();
  ctx.textBaseline = 'middle';
  if (L.name) {
    ctx.font = L.nameFont;
    ctx.fillStyle = L.nameColor;
    ctx.textAlign = L.nameAlign;
    ctx.fillText(L.name, L.nameX, L.nameY);
  }
  if (L.date) {
    ctx.font = L.dateFont;
    ctx.fillStyle = L.dateColor;
    ctx.textAlign = L.dateAlign;
    ctx.fillText(L.date, L.dateX, L.dateY);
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

function isSvgImage(src: CanvasImageSource): src is HTMLImageElement {
  return typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement && /\.svg(\?|#|$)/i.test(src.src);
}

/**
 * src를 (0,0,W,H)에 cover로 그린다.
 * SVG <img>는 source rect(9인자 drawImage) 좌표가 브라우저마다 달라(viewBox만 있는 SVG는 Chrome에서
 * natural 100×150 등) 일부만 확대되어 그려지므로, 목적지 사각형만 지정해 넘치게 그린다(클립).
 */
function drawCover(ctx: CanvasRenderingContext2D, src: CanvasImageSource, W: number, H: number, aspect?: number) {
  const { w, h } = sourceSize(src);
  if (isSvgImage(src) || !(w > 0 && h > 0)) {
    const a = aspect && aspect > 0 ? aspect : w > 0 && h > 0 ? w / h : W / H;
    const k = Math.max(W / a, H); // 높이 기준 cover 크기
    const dh = k;
    const dw = k * a;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, W, H);
    ctx.clip();
    ctx.drawImage(src, (W - dw) / 2, (H - dh) / 2, dw, dh);
    ctx.restore();
    return;
  }
  const c = coverCrop(w, h, W, H);
  ctx.drawImage(src, c.x * w, c.y * h, c.w * w, c.h * h, 0, 0, W, H);
}

function drawBackground(ctx: CanvasRenderingContext2D, scene: Scene, media: MediaMap) {
  ctx.fillStyle = scene.background.color || '#ffffff';
  ctx.fillRect(0, 0, scene.width, scene.height);
  const bg = media.background;
  if (!bg || !isDrawable(bg)) return;
  try {
    drawCover(ctx, bg, scene.width, scene.height);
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
  const brand = brandLayout(scene);
  // Pixel Diary footer는 brand가 있으면 brand(footer 통합)가 대신 그린다
  if (ws && !(brand && brand.kind === 'footer')) drawFooter(ctx, scene, ws);
  for (const layer of sortLayers(scene.layers)) {
    if (layer.kind === 'photo') drawPhoto(ctx, scene, layer, media.photos[layer.photoId], ws);
    else drawSticker(ctx, layer, media.assets[layer.path]);
  }
  // 브랜딩은 프레임 요소로 맨 위에 그린다(템플릿=충돌 없는 자리, 자유 모드=고정 자리)
  if (brand) drawBrand(ctx, brand);
  ctx.restore();
}

// ───────────── 미디어 로드 ─────────────

/** 배경 이미지 대체 경로(primary 실패 시 fallbackSvg). editor compose 단계에서 등록 */
const backgroundFallbacks = new Map<string, string>();

export function registerBackgroundFallback(primary: string, fallback: string): void {
  if (primary && fallback && primary !== fallback) backgroundFallbacks.set(primary, fallback);
}

/** SVG 루트의 viewBox 종횡비(w/h). 없으면 width/height 속성, 그것도 없으면 null */
export function svgAspect(text: string): number | null {
  const root = /<svg\b[^>]*>/i.exec(text)?.[0];
  if (!root) return null;
  const vb = /\bviewBox\s*=\s*["']\s*([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)[\s,]+([-\d.eE]+)\s*["']/i.exec(root);
  if (vb) {
    const w = Number(vb[3]);
    const h = Number(vb[4]);
    if (w > 0 && h > 0) return w / h;
  }
  const w = Number(/\bwidth\s*=\s*["']\s*([\d.]+)(px)?\s*["']/i.exec(root)?.[1]);
  const h = Number(/\bheight\s*=\s*["']\s*([\d.]+)(px)?\s*["']/i.exec(root)?.[1]);
  return w > 0 && h > 0 ? w / h : null;
}

/** 루트 <svg>에 명시 width/height를 넣는다(기존 값 교체). viewBox만 있는 SVG의 고유 크기를 확정 */
export function withSvgSize(text: string, w: number, h: number): string {
  return text.replace(/<svg\b[^>]*>/i, (tag) => {
    const clean = tag.replace(/\s(width|height)\s*=\s*("[^"]*"|'[^']*')/gi, '');
    return clean.replace(/^<svg\b/i, `<svg width="${Math.round(w)}" height="${Math.round(h)}"`);
  });
}

function loadUrl(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

const rasterCache = new Map<string, Promise<HTMLCanvasElement | null>>();

/**
 * SVG 배경을 W×H 캔버스로 래스터화(cover). viewBox만 있는 SVG도 명시 크기로 그려
 * 상하/좌우가 끝까지 채워진다. SVG 원본 파일은 수정하지 않는다.
 */
export function rasterizeSvgBackground(path: string, W: number, H: number): Promise<HTMLCanvasElement | null> {
  const key = `${path}@${W}x${H}`;
  const hit = rasterCache.get(key);
  if (hit) return hit;
  const p = (async () => {
    if (!isSafeAssetPath(path) || !(W > 0 && H > 0) || typeof document === 'undefined') return null;
    let text: string;
    try {
      const res = await fetch(versionedAssetUrl(path));
      if (!res.ok) return null;
      text = await res.text();
    } catch {
      return null;
    }
    if (!/<svg\b/i.test(text)) return null; // SPA fallback HTML 등
    const a = svgAspect(text) ?? W / H;
    const dh = Math.max(W / a, H);
    const dw = dh * a;
    const url = URL.createObjectURL(new Blob([withSvgSize(text, dw, dh)], { type: 'image/svg+xml' }));
    try {
      const img = await loadUrl(url);
      if (!img) return null;
      const c = document.createElement('canvas');
      c.width = Math.round(W);
      c.height = Math.round(H);
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
      return c;
    } catch {
      return null;
    } finally {
      URL.revokeObjectURL(url);
    }
  })();
  rasterCache.set(key, p);
  p.then((c) => {
    if (!c) rasterCache.delete(key);
  });
  return p;
}

/**
 * 배경 이미지 로드: image → 등록된 fallback 순. 모두 실패하면 undefined(색 배경).
 * size를 주면 SVG는 그 크기로 래스터화한 캔버스를 돌려준다(권장: scene.width×height).
 */
export async function loadBackground(image?: string, size?: Size): Promise<CanvasImageSource | undefined> {
  const seen = new Set<string>();
  let path = image;
  while (path && !seen.has(path)) {
    seen.add(path);
    if (size && /\.svg$/i.test(path)) {
      const raster = await rasterizeSvgBackground(path, size.w, size.h);
      if (raster) return raster;
    }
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
    loadBackground(scene.background.image, { w: scene.width, h: scene.height }),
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
