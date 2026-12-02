/** MIME 선택: MP4(H.264) 우선, WebM 대안. 오디오 없음. */
const CANDIDATES = [
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4;codecs=avc1',
  'video/mp4',
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm',
];

let cached: string | null | undefined;

/** 지원되는 첫 MIME. MediaRecorder 미지원이면 null */
export function pickMime(): string | null {
  if (cached !== undefined) return cached;
  cached = null;
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') return cached;
  const fn = MediaRecorder.isTypeSupported;
  if (typeof fn !== 'function') return cached;
  for (const m of CANDIDATES) {
    try {
      if (MediaRecorder.isTypeSupported(m)) {
        cached = m;
        break;
      }
    } catch {
      /* 다음 후보 */
    }
  }
  return cached;
}

/** 인코딩 재시도용 대안 MIME: 다른 컨테이너(MP4↔WebM) 중 지원되는 첫 후보. 없으면 null */
export function alternateMime(current: string): string | null {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') return null;
  const wantMp4 = !/mp4/i.test(current);
  for (const m of CANDIDATES) {
    if (/mp4/i.test(m) !== wantMp4) continue;
    try {
      if (MediaRecorder.isTypeSupported(m)) return m;
    } catch {
      /* 다음 후보 */
    }
  }
  return null;
}

/** 실제 Blob MIME 기준 확장자 */
export function extForMime(mime: string): 'mp4' | 'webm' {
  return /mp4/i.test(mime) ? 'mp4' : 'webm';
}

export function canvasCaptureSupported(): boolean {
  return (
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof (HTMLCanvasElement.prototype as { captureStream?: unknown }).captureStream === 'function'
  );
}

/** 모바일/태블릿 추정: 인코딩 해상도 상한을 낮춘다 */
export function isConstrainedDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const touch = (navigator.maxTouchPoints ?? 0) > 0;
  const small = typeof screen !== 'undefined' && Math.min(screen.width, screen.height) < 900;
  const mem = (navigator as { deviceMemory?: number }).deviceMemory;
  return (touch && small) || (typeof mem === 'number' && mem <= 4);
}

/** H.264 호환을 위해 짝수로 */
export function even(n: number): number {
  return Math.max(2, Math.round(n / 2) * 2);
}
