/** 고정 합성 / 자동 정렬 / 기하 유틸 (editor 소유) */
import {
  brandColors,
  brandLayout,
  coverCrop,
  placeBrand,
  registerBackgroundFallback,
  resolveWindowStyle,
  rotatedBounds,
  windowFrameInsets,
  type BrandLayout,
  type Rect,
} from '../render';
import { BRAND_NAME, formatBrandDate } from '../shared/types';
import type {
  CapturedPhoto,
  Collection,
  CropRect,
  FormatSpec,
  Layer,
  PhotoLayer,
  PhotoSlot,
  Scene,
  SceneBackground,
  SceneBrand,
  StickerLayer,
  Template,
  WindowStyle,
} from '../shared/types';

/** 오늘 날짜 브랜드 */
export function defaultBrand(date: Date = new Date()): SceneBrand {
  return { name: BRAND_NAME, date: formatBrandDate(date) };
}

/** 컬렉션 배경 → Scene 배경. primary 실패 시 fallbackSvg, 이미지 모두 실패 시 fallbackColor */
export function collectionBackground(collection: Collection): SceneBackground {
  const bg = collection.background ?? {};
  const color = bg.fallbackColor || '#ffffff';
  if (bg.primary && bg.fallbackSvg) registerBackgroundFallback(bg.primary, bg.fallbackSvg);
  const image = bg.primary || bg.fallbackSvg;
  return image ? { color, image } : { color };
}

export function photoLayerId(photoId: string): string {
  return `photo-${photoId}`;
}

function photoFromSlot(photo: CapturedPhoto, slot: PhotoSlot, label?: string): PhotoLayer {
  const layer: PhotoLayer = {
    id: photoLayerId(photo.id),
    kind: 'photo',
    photoId: photo.id,
    x: slot.x,
    y: slot.y,
    w: slot.w,
    h: slot.h,
    rotation: slot.rotation || 0,
    flip: !!slot.flip,
    z: slot.z,
  };
  if (slot.crop) layer.crop = { ...slot.crop };
  if (label) layer.label = label;
  return layer;
}

/** 템플릿 모드: 고정 사진 슬롯 + 고정 장식 (편집 없음) */
export function composeTemplateScene(collection: Collection, template: Template, photos: CapturedPhoto[]): Scene {
  const labels = template.windowStyle?.labels;
  const layers: Layer[] = [];
  template.photoSlots.slice(0, 4).forEach((slot, i) => {
    const photo = photos[i];
    if (photo) layers.push(photoFromSlot(photo, slot, labels?.[i]));
  });
  const stickers = new Map(collection.stickers.map((s) => [s.id, s]));
  template.decorations.forEach((d, i) => {
    const st = stickers.get(d.assetId);
    if (!st) return; // 교차 콘셉트/미등록 장식 금지
    const layer: StickerLayer = {
      id: `deco-${i}-${d.assetId}`,
      kind: 'sticker',
      assetId: d.assetId,
      path: st.path,
      x: d.x,
      y: d.y,
      w: d.w,
      h: d.h,
      rotation: d.rotation || 0,
      flip: false,
      z: d.z,
    };
    layers.push(layer);
  });
  const scene: Scene = {
    width: template.width,
    height: template.height,
    background: collectionBackground(collection),
    layers,
  };
  if (template.windowStyle) scene.windowStyle = { ...template.windowStyle };
  scene.brand = defaultBrand();
  return scene;
}

/**
 * 템플릿 미리보기(ui TemplatePreview)용 브랜드 배치. composeTemplateScene + renderScene 결과와 동일한 자리.
 * 사진 슬롯 4개 + 컬렉션에 등록된 장식(로드 여부 무관)을 장애물로 계산한다.
 */
export function templateBrandLayout(collection: Collection, template: Template, brand: SceneBrand = defaultBrand()): BrandLayout | null {
  const dummy = [0, 1, 2, 3].map((i) => ({ id: `__brand${i}`, width: 1, height: 1 }) as CapturedPhoto);
  const scene = composeTemplateScene(collection, template, dummy);
  scene.brand = brand;
  return brandLayout(scene);
}

/** 해당 규격의 컬렉션 템플릿(자동 정렬/창 스타일 기준) */
export function formatTemplate(collection: Collection, format: FormatSpec): Template | undefined {
  return (
    collection.templates.find((x) => x.layoutId === format.id && x.photoSlots.length === 4) ??
    collection.templates.find((x) => x.width === format.width && x.height === format.height)
  );
}

/**
 * 자유 모드 브랜드: 자동 정렬 슬롯(창 프레임 포함)만 장애물로 한 번 계산해 위치를 고정한다
 * (사용자가 사진을 옮겨도 브랜드가 따라 움직이지 않음). Pixel Diary는 footer 통합이라 위치 불필요.
 */
export function freeSceneBrand(
  format: FormatSpec,
  slots: PhotoSlot[],
  bgColor: string,
  windowStyle?: WindowStyle,
  date: Date = new Date(),
): SceneBrand {
  const brand = defaultBrand(date);
  if (windowStyle?.kind === 'pixel-diary' && typeof windowStyle.footerText === 'string') return brand;
  const probe: Scene = { width: format.width, height: format.height, background: { color: bgColor }, layers: [] };
  let obstacles: Rect[] = slots.map((s) => rotatedBounds(s.x, s.y, s.w, s.h, s.rotation || 0));
  if (windowStyle?.kind === 'pixel-diary') {
    const ins = windowFrameInsets(resolveWindowStyle(windowStyle, probe));
    obstacles = slots.map((s) => rotatedBounds(s.x - ins.left, s.y - ins.top, s.w + ins.left + ins.right, s.h + ins.top + ins.bottom, s.rotation || 0));
  }
  const L = placeBrand(format.width, format.height, brand.name, brand.date, obstacles, brandColors(bgColor));
  if (L.kind !== 'stack') return brand; // 고정 자리는 stack만 저장 가능 → 렌더 시 자동 탐색
  return { ...brand, x: L.box.x + L.box.w / 2, y: L.box.y + L.box.h / 2, size: L.nameSize };
}

/** 규격 기본 슬롯 생성(해당 규격 템플릿이 없을 때) */
export function defaultSlots(format: FormatSpec): PhotoSlot[] {
  const { width: W, height: H } = format;
  if (format.id === 'classic') {
    const m = Math.round(W * 0.07);
    const gap = Math.round(H * 0.017);
    const footer = Math.round(H * 0.08);
    const h = Math.floor((H - m - footer - gap * 3) / 4);
    return [0, 1, 2, 3].map((i) => ({ x: m, y: m + i * (h + gap), w: W - 2 * m, h, rotation: 0, z: 1 }));
  }
  if (format.id === 'wide') {
    const m = Math.round(W * 0.06);
    const gap = Math.round(H * 0.02);
    const footer = Math.round(H * 0.08);
    const h = Math.floor((H - m - footer - gap * 3) / 4);
    return [0, 1, 2, 3].map((i) => ({ x: m, y: m + i * (h + gap), w: W - 2 * m, h, rotation: 0, z: 1 }));
  }
  const m = Math.round(W * 0.06);
  const gap = Math.round(W * 0.04);
  const footer = Math.round(H * 0.1);
  const w = Math.floor((W - 2 * m - gap) / 2);
  const h = Math.floor((H - m - footer - gap) / 2);
  return [0, 1, 2, 3].map((i) => ({
    x: m + (i % 2) * (w + gap),
    y: m + Math.floor(i / 2) * (h + gap),
    w,
    h,
    rotation: 0,
    z: 1,
  }));
}

/** 자동 정렬 슬롯: 같은 컬렉션의 같은 규격 템플릿 슬롯 → 없으면 기본 슬롯. 크기는 format 기준 스케일 */
export function alignSlots(collection: Collection, format: FormatSpec): PhotoSlot[] {
  const t = formatTemplate(collection, format);
  if (!t) return defaultSlots(format);
  const sx = format.width / t.width;
  const sy = format.height / t.height;
  return t.photoSlots.map((s) => ({
    x: s.x * sx,
    y: s.y * sy,
    w: s.w * sx,
    h: s.h * sy,
    rotation: s.rotation || 0,
    z: s.z,
  }));
}

/** 자유 편집용 사진 레이어(명시적 cover crop) — 슬롯을 꽉 채움 */
export function makeFreePhotoLayer(
  photo: CapturedPhoto,
  slot: PhotoSlot,
  z: number,
  srcSize: { w: number; h: number } | null,
): PhotoLayer {
  const sw = srcSize?.w || photo.width;
  const sh = srcSize?.h || photo.height;
  const crop: CropRect = coverCrop(sw, sh, slot.w, slot.h);
  return {
    id: photoLayerId(photo.id),
    kind: 'photo',
    photoId: photo.id,
    x: slot.x,
    y: slot.y,
    w: slot.w,
    h: slot.h,
    rotation: slot.rotation || 0,
    flip: false,
    z,
    crop,
  };
}

export const FULL_CROP: CropRect = { x: 0, y: 0, w: 1, h: 1 };

/** crop 영역의 실제 종횡비(원본 픽셀 기준) */
export function croppedAspect(srcW: number, srcH: number, crop: CropRect = FULL_CROP): number {
  const w = srcW * crop.w;
  const h = srcH * crop.h;
  return w > 0 && h > 0 ? w / h : 1;
}

/** 박스 안에 종횡비 aspect를 유지해 contain으로 들어가는 중앙 사각형 */
export function containRect(box: { x: number; y: number; w: number; h: number }, aspect: number) {
  let w = box.w;
  let h = w / aspect;
  if (h > box.h) {
    h = box.h;
    w = h * aspect;
  }
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

/**
 * 자유 디자인 사진 레이어: 원본 비율 그대로(자르지 않음) 슬롯 안에 contain 배치.
 * crop을 주면 그 영역의 비율로 배치(자동 정렬 시 사용자 자르기 유지).
 */
export function fitPhotoLayer(
  photo: CapturedPhoto,
  slot: PhotoSlot,
  z: number,
  srcSize: { w: number; h: number } | null,
  crop: CropRect = FULL_CROP,
  extra: Partial<PhotoLayer> = {},
): PhotoLayer {
  const sw = srcSize?.w || photo.width || 1;
  const sh = srcSize?.h || photo.height || 1;
  const r = containRect(slot, croppedAspect(sw, sh, crop));
  return {
    id: photoLayerId(photo.id),
    kind: 'photo',
    photoId: photo.id,
    flip: false,
    ...extra,
    x: r.x,
    y: r.y,
    w: r.w,
    h: r.h,
    rotation: slot.rotation || 0,
    z,
    crop: { ...crop },
  };
}

/** Pixel Diary 창 라벨: 사용 중이 아닌 가장 작은 PIC_0n.JPG */
export function nextPhotoLabel(layers: Layer[], labels?: string[]): string {
  const used = new Set(layers.filter((l): l is PhotoLayer => l.kind === 'photo').map((l) => l.label));
  for (let i = 0; i < 16; i++) {
    const lab = labels?.[i] ?? `PIC_${String(i + 1).padStart(2, '0')}.JPG`;
    if (!used.has(lab)) return lab;
  }
  return `PIC_${String(used.size + 1).padStart(2, '0')}.JPG`;
}

/** 아직 사진 중심이 들어 있지 않은 첫 슬롯 인덱스(없으면 배치 수 기준 순환) */
export function freeSlotIndex(slots: PhotoSlot[], layers: Layer[]): number {
  const photos = layers.filter((l) => l.kind === 'photo');
  const centers = photos.map((l) => ({ x: l.x + l.w / 2, y: l.y + l.h / 2 }));
  const idx = slots.findIndex((s) => !centers.some((c) => c.x >= s.x && c.x <= s.x + s.w && c.y >= s.y && c.y <= s.y + s.h));
  return idx >= 0 ? idx : photos.length % Math.max(1, slots.length);
}

// ───────────── 기하 ─────────────

export interface Pt {
  x: number;
  y: number;
}

export function layerCenter(l: Layer): Pt {
  return { x: l.x + l.w / 2, y: l.y + l.h / 2 };
}

/** scene 좌표 → 레이어 로컬(중심 원점, 회전 제거) */
export function toLocal(p: Pt, l: Layer): Pt {
  const c = layerCenter(l);
  const a = (-l.rotation * Math.PI) / 180;
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: dx * Math.cos(a) - dy * Math.sin(a), y: dx * Math.sin(a) + dy * Math.cos(a) };
}

/** 레이어 로컬 → scene */
export function toScene(p: Pt, l: Layer): Pt {
  const c = layerCenter(l);
  const a = (l.rotation * Math.PI) / 180;
  return { x: c.x + p.x * Math.cos(a) - p.y * Math.sin(a), y: c.y + p.x * Math.sin(a) + p.y * Math.cos(a) };
}

export function hitTest(layers: Layer[], p: Pt, pad = 0): Layer | null {
  const sorted = layers
    .map((l, i) => ({ l, i }))
    .sort((a, b) => b.l.z - a.l.z || b.i - a.i)
    .map((e) => e.l);
  for (const l of sorted) {
    const q = toLocal(p, l);
    if (Math.abs(q.x) <= l.w / 2 + pad && Math.abs(q.y) <= l.h / 2 + pad) return l;
  }
  return null;
}

export const normRot = (deg: number) => {
  let r = deg % 360;
  if (r > 180) r -= 360;
  if (r <= -180) r += 360;
  return r;
};
