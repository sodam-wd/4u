/** 카탈로그 로드/검증 (Lead 소유). 내용(catalog.json)은 ui 소유. */
import { assetUrl, isSafeAssetPath } from './assets';
import { DEFAULT_SETTINGS, type Catalog, type Collection, type Template } from './types';

export class CatalogError extends Error {}

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** 검증 오류 목록 반환(빈 배열이면 유효) */
export function validateCatalog(data: unknown): string[] {
  const errors: string[] = [];
  const c = data as Catalog;
  if (!c || typeof c !== 'object') return ['catalog: object 아님'];
  if (c.version !== 1) errors.push('version은 1이어야 함');
  if (!Array.isArray(c.collections) || c.collections.length === 0) errors.push('collections 비어 있음');
  const collectionIds = new Set<string>();
  const templateIds = new Set<string>();
  for (const col of c.collections ?? []) {
    if (!col.id || collectionIds.has(col.id)) errors.push(`collection id 중복/누락: ${col.id}`);
    collectionIds.add(col.id);
    const bg = col.background ?? {};
    for (const p of [bg.primary, bg.fallbackSvg]) {
      if (p !== undefined && !isSafeAssetPath(p)) errors.push(`${col.id}: 배경 경로 불안전 ${p}`);
    }
    if (!bg.primary && !bg.fallbackSvg && !bg.fallbackColor) errors.push(`${col.id}: 배경 없음`);
    const stickerIds = new Set<string>();
    for (const s of col.stickers ?? []) {
      if (!s.id || stickerIds.has(s.id)) errors.push(`${col.id}: sticker id 중복/누락 ${s.id}`);
      stickerIds.add(s.id);
      if (!isSafeAssetPath(s.path)) errors.push(`${col.id}: sticker 경로 불안전 ${s.path}`);
    }
    if (!Array.isArray(col.templates) || col.templates.length === 0) errors.push(`${col.id}: templates 없음`);
    for (const t of col.templates ?? []) {
      if (!t.id || templateIds.has(t.id)) errors.push(`template id 중복/누락: ${t.id}`);
      templateIds.add(t.id);
      if (!num(t.width) || !num(t.height)) errors.push(`${t.id}: 크기 오류`);
      if (!Array.isArray(t.photoSlots) || t.photoSlots.length !== 4) errors.push(`${t.id}: photoSlots는 정확히 4개`);
      for (const s of t.photoSlots ?? []) {
        if (![s.x, s.y, s.w, s.h, s.rotation, s.z].every(num)) errors.push(`${t.id}: slot 좌표 오류`);
      }
      for (const d of t.decorations ?? []) {
        if (!stickerIds.has(d.assetId)) errors.push(`${t.id}: 장식 ${d.assetId}가 같은 collection sticker에 없음`);
        if (![d.x, d.y, d.w, d.h, d.rotation, d.z].every(num)) errors.push(`${t.id}: 장식 좌표 오류`);
      }
    }
  }
  const s = c.settings;
  if (!s || ![s.prepareSeconds, s.shotSeconds, s.shotCount, s.selectSeconds, s.designSeconds].every(num)) {
    errors.push('settings 오류');
  }
  return errors;
}

export async function loadCatalog(): Promise<Catalog> {
  const res = await fetch(assetUrl('content/catalog.json'), { cache: 'no-cache' });
  if (!res.ok) throw new CatalogError(`catalog.json 로드 실패 (${res.status})`);
  const data = (await res.json()) as Catalog;
  const errors = validateCatalog(data);
  if (errors.length) throw new CatalogError(`catalog.json 검증 실패: ${errors.slice(0, 5).join('; ')}`);
  return { ...data, settings: { ...DEFAULT_SETTINGS, ...data.settings } };
}

export function findCollection(catalog: Catalog, id: string): Collection | undefined {
  return catalog.collections.find((c) => c.id === id);
}

export function findTemplate(collection: Collection, id: string): Template | undefined {
  return collection.templates.find((t) => t.id === id);
}
