/**
 * camera 순수 함수 (DOM 비의존, QA 단위 테스트 대상).
 */
import type { CapturedPhoto, Settings } from '../shared/types';

// ───────── 촬영 일정 (deadline 기반) ─────────
export type CapturePhase =
  | { kind: 'prepare'; remainingMs: number }
  | { kind: 'shot'; shotIndex: number; remainingMs: number }
  | { kind: 'done' };

/** 셔터 i(0-based)의 deadline: t0 기준 ms. 준비 후 각 shotSeconds마다 1장 */
export function shutterDeadline(settings: Settings, shotIndex: number): number {
  return (settings.prepareSeconds + settings.shotSeconds * (shotIndex + 1)) * 1000;
}

/** 전체 촬영 길이(ms) */
export function totalCaptureMs(settings: Settings): number {
  return shutterDeadline(settings, settings.shotCount - 1);
}

/** 경과 시간(elapsedMs, t0 기준)에 해당하는 단계 */
export function phaseAt(settings: Settings, elapsedMs: number): CapturePhase {
  const prepMs = settings.prepareSeconds * 1000;
  if (elapsedMs < prepMs) return { kind: 'prepare', remainingMs: prepMs - elapsedMs };
  for (let i = 0; i < settings.shotCount; i++) {
    const dl = shutterDeadline(settings, i);
    if (elapsedMs < dl) return { kind: 'shot', shotIndex: i, remainingMs: dl - elapsedMs };
  }
  return { kind: 'done' };
}

/**
 * 아직 촬영하지 않았고 deadline이 지난 셔터 번호들.
 * takenCount = 이미 찍은 장수. 탭이 숨겨져 RAF가 멈췄다 돌아오면 밀린 셔터가 여러 개일 수 있음.
 * 같은 번호는 두 번 반환되지 않으므로 호출자가 takenCount를 갱신하면 중복 촬영이 없다.
 */
export function dueShots(settings: Settings, elapsedMs: number, takenCount: number): number[] {
  const due: number[] = [];
  for (let i = takenCount; i < settings.shotCount; i++) {
    if (elapsedMs >= shutterDeadline(settings, i)) due.push(i);
    else break;
  }
  return due;
}

/** 남은 ms → 표시용 초(올림, 최소 0) */
export function displaySeconds(remainingMs: number): number {
  return Math.max(0, Math.ceil(remainingMs / 1000));
}

// ───────── 4장 선택 ─────────
export const SELECT_COUNT = 4;

/** id 토글: 선택돼 있으면 제거(뒤 순번 당김), 아니면 4장 미만일 때 끝에 추가 */
export function toggleSelection(selected: readonly string[], id: string, max = SELECT_COUNT): string[] {
  const idx = selected.indexOf(id);
  if (idx >= 0) return selected.filter((s) => s !== id);
  if (selected.length >= max) return [...selected];
  return [...selected, id];
}

/** 시간 종료: 현재 선택 유지 + 촬영 순서(shotIndex, 없으면 배열 순서)대로 미선택 사진으로 채움 */
export function autoFillSelection(
  photos: readonly CapturedPhoto[],
  selected: readonly string[],
  max = SELECT_COUNT,
): string[] {
  const valid = selected.filter((id, i) => selected.indexOf(id) === i && photos.some((p) => p.id === id));
  const result = valid.slice(0, max);
  const ordered = photos
    .map((p, i) => ({ p, i }))
    .sort((a, b) => (a.p.shotIndex ?? a.i) - (b.p.shotIndex ?? b.i) || a.i - b.i);
  for (const { p } of ordered) {
    if (result.length >= max) break;
    if (!result.includes(p.id)) result.push(p.id);
  }
  return result;
}

/** id 목록 → 사진 목록(순서 유지) */
export function resolveSelection(photos: readonly CapturedPhoto[], ids: readonly string[]): CapturedPhoto[] {
  return ids.map((id) => photos.find((p) => p.id === id)).filter((p): p is CapturedPhoto => !!p);
}

/** 완료/타임아웃 원자 처리용 1회성 가드 */
export function createOnce<A extends unknown[]>(fn: (...args: A) => void): (...args: A) => boolean {
  let fired = false;
  return (...args: A) => {
    if (fired) return false;
    fired = true;
    fn(...args);
    return true;
  };
}

// ───────── 업로드 검증 ─────────
export const UPLOAD_LIMITS = {
  minCount: 4,
  maxCount: 20,
  maxBytes: 20 * 1024 * 1024,
  maxPixels: 50_000_000,
  /** 결과 저장 시 긴 변 최대(px). 메모리 보호 */
  maxOutputEdge: 2400,
} as const;

const ACCEPT_MIME = /^image\/(jpeg|png|webp|gif|bmp|avif|heic|heif)$/i;
const ACCEPT_EXT = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;

export interface FileLike {
  name: string;
  type: string;
  size: number;
}

export type FileCheck = { ok: true } | { ok: false; reason: string };

export function checkFileMeta(f: FileLike, limits = UPLOAD_LIMITS): FileCheck {
  if (!(ACCEPT_MIME.test(f.type) || (!f.type && ACCEPT_EXT.test(f.name)))) {
    return { ok: false, reason: '이미지 파일이 아닙니다' };
  }
  if (f.size <= 0) return { ok: false, reason: '빈 파일입니다' };
  if (f.size > limits.maxBytes) {
    return { ok: false, reason: `파일이 너무 큽니다 (최대 ${Math.round(limits.maxBytes / 1024 / 1024)}MB)` };
  }
  return { ok: true };
}

export function checkPixels(width: number, height: number, limits = UPLOAD_LIMITS): FileCheck {
  if (!(width > 0 && height > 0)) return { ok: false, reason: '이미지를 읽을 수 없습니다' };
  if (width * height > limits.maxPixels) {
    return { ok: false, reason: `해상도가 너무 큽니다 (최대 ${Math.round(limits.maxPixels / 1e6)}MP)` };
  }
  return { ok: true };
}

/** 장수 검사: 부족/초과 시 안내 문구, 정상 시 null */
export function countMessage(count: number, limits = UPLOAD_LIMITS): string | null {
  if (count < limits.minCount) return `사진을 ${limits.minCount}장 이상 골라 주세요 (현재 ${count}장)`;
  if (count > limits.maxCount) return `사진은 최대 ${limits.maxCount}장까지 올릴 수 있어요`;
  return null;
}

/** 긴 변이 maxEdge를 넘으면 비율 유지 축소 크기 */
export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= maxEdge) return { width, height };
  const s = maxEdge / long;
  return { width: Math.max(1, Math.round(width * s)), height: Math.max(1, Math.round(height * s)) };
}

// ───────── EXIF orientation (JPEG) ─────────
/** JPEG APP1 EXIF의 Orientation(1~8). 없거나 JPEG 아니면 1 */
export function readExifOrientation(buf: ArrayBuffer): number {
  const v = new DataView(buf);
  if (v.byteLength < 4 || v.getUint16(0) !== 0xffd8) return 1;
  let off = 2;
  while (off + 4 <= v.byteLength) {
    const marker = v.getUint16(off);
    if ((marker & 0xff00) !== 0xff00) return 1;
    const len = v.getUint16(off + 2);
    if (marker === 0xffe1 && off + 10 <= v.byteLength && v.getUint32(off + 4) === 0x45786966) {
      const tiff = off + 10;
      if (tiff + 8 > v.byteLength) return 1;
      const le = v.getUint16(tiff) === 0x4949;
      const ifd = tiff + v.getUint32(tiff + 4, le);
      if (ifd + 2 > v.byteLength) return 1;
      const n = v.getUint16(ifd, le);
      for (let i = 0; i < n; i++) {
        const e = ifd + 2 + i * 12;
        if (e + 10 > v.byteLength) return 1;
        if (v.getUint16(e, le) === 0x0112) {
          const o = v.getUint16(e + 8, le);
          return o >= 1 && o <= 8 ? o : 1;
        }
      }
      return 1;
    }
    if (marker === 0xffda || len < 2) return 1;
    off += 2 + len;
  }
  return 1;
}

/** orientation 적용 후 출력 크기 (5~8은 가로/세로 교환) */
export function orientedSize(width: number, height: number, orientation: number): { width: number; height: number } {
  return orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height };
}

/**
 * 원본(w×h, 회전 전) 이미지를 orientation에 맞게 그리기 위한 canvas transform [a,b,c,d,e,f].
 * 출력 캔버스 크기는 orientedSize(w,h,o).
 */
export function orientationTransform(
  o: number,
  w: number,
  h: number,
): [number, number, number, number, number, number] {
  switch (o) {
    case 2: return [-1, 0, 0, 1, w, 0];
    case 3: return [-1, 0, 0, -1, w, h];
    case 4: return [1, 0, 0, -1, 0, h];
    case 5: return [0, 1, 1, 0, 0, 0];
    case 6: return [0, 1, -1, 0, h, 0];
    case 7: return [0, -1, -1, 0, h, w];
    case 8: return [0, -1, 1, 0, 0, w];
    default: return [1, 0, 0, 1, 0, 0];
  }
}

// ───────── 카메라 오류 분류 ─────────
export type CameraErrorKind = 'insecure' | 'unsupported' | 'denied' | 'notfound' | 'busy' | 'error';

export function classifyCameraError(err: unknown): CameraErrorKind {
  const name = (err as { name?: string } | null)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') return 'denied';
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError' || name === 'OverconstrainedError') return 'notfound';
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') return 'busy';
  return 'error';
}

export const CAMERA_ERROR_TEXT: Record<CameraErrorKind, string> = {
  insecure: '카메라는 HTTPS 또는 localhost에서만 사용할 수 있어요.',
  unsupported: '이 브라우저는 카메라를 지원하지 않아요.',
  denied: '카메라 권한이 거부되었어요. 브라우저 설정에서 허용하거나 사진을 업로드해 주세요.',
  notfound: '사용할 수 있는 카메라가 없어요.',
  busy: '다른 앱이 카메라를 사용 중이에요. 종료 후 다시 시도해 주세요.',
  error: '카메라를 시작하지 못했어요.',
};

let seq = 0;
export function makePhotoId(prefix: string): string {
  seq += 1;
  return `${prefix}-${Date.now().toString(36)}-${seq}`;
}
