/** 고정 합성 / 자동 정렬 / 기하 유틸 (editor 소유) */
import { coverCrop, registerBackgroundFallback } from '../render';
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
  StickerLayer,
  Template,
} from '../shared/types';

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
  return scene;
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
  const t =
    collection.templates.find((x) => x.layoutId === format.id && x.photoSlots.length === 4) ??
    collection.templates.find((x) => x.width === format.width && x.height === format.height);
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

/** 자유 편집용 사진 레이어(명시적 cover crop) */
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
