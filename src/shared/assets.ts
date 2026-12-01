/**
 * 정적 에셋 로딩 (Lead 소유). 모든 URL은 import.meta.env.BASE_URL 기준 동적 URL.
 * 빌드 시 존재가 필요한 import 금지 → 보류 PNG를 나중에 같은 경로에 추가하면 코드/JSON 수정 없이 반영.
 */

declare const __BUILD_ID__: string;

/** 배포마다 바뀌는 캐시 버스터(새 PNG 추가 후 재배포 시 갱신) */
const BUILD_ID: string = typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : 'dev';

export function assetUrl(path: string): string {
  const clean = path.replace(/^\.?\/+/, '');
  const base = import.meta.env.BASE_URL || './';
  return `${base.endsWith('/') ? base : base + '/'}${clean}`;
}

/** 이미지(보류 PNG 등)용 URL. 캐시 갱신용 쿼리 포함 */
export function versionedAssetUrl(path: string): string {
  return `${assetUrl(path)}?v=${encodeURIComponent(BUILD_ID)}`;
}

/** 경로 탈출/절대 URL 차단 */
export function isSafeAssetPath(path: string): boolean {
  if (typeof path !== 'string' || path.length === 0) return false;
  if (/^[a-z]+:/i.test(path) || path.startsWith('//') || path.startsWith('/')) return false;
  if (path.includes('\\')) return false;
  return !path.split('/').some((seg) => seg === '..' || seg === '');
}

const cache = new Map<string, Promise<HTMLImageElement | null>>();

/**
 * 이미지 로드. 실패(파일 없음/손상)면 null — 호출자는 장식을 숨기거나 배경 fallback 사용.
 * 콘솔 에러를 내지 않는다.
 */
export function loadImage(path: string): Promise<HTMLImageElement | null> {
  if (!isSafeAssetPath(path)) return Promise.resolve(null);
  const hit = cache.get(path);
  if (hit) return hit;
  const p = new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    // viewBox만 있는 SVG는 일부 브라우저에서 naturalWidth=0 → onload 자체를 성공으로 본다(그리기는 지정 크기)
    img.onload = () => resolve(img.naturalWidth > 0 || /\.svg$/i.test(path) ? img : null);
    img.onerror = () => resolve(null);
    img.src = versionedAssetUrl(path);
  });
  cache.set(path, p);
  return p;
}

/** 여러 경로 로드 → 성공한 것만 담은 맵 */
export async function loadImages(paths: string[]): Promise<Record<string, HTMLImageElement>> {
  const unique = Array.from(new Set(paths));
  const results = await Promise.all(unique.map((p) => loadImage(p)));
  const out: Record<string, HTMLImageElement> = {};
  unique.forEach((p, i) => {
    const img = results[i];
    if (img) out[p] = img;
  });
  return out;
}

/** 테스트용 */
export function clearImageCache(): void {
  cache.clear();
}
