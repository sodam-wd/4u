import type { VideoOutput } from '../shared/types';
import { extForMime, pickMime } from './mime';

/** 숨김 video 요소 생성(iOS 디코드를 위해 DOM에 붙이고 muted/playsinline). */
export function createHiddenVideo(url: string): HTMLVideoElement {
  const v = document.createElement('video');
  v.muted = true;
  v.defaultMuted = true;
  v.playsInline = true;
  v.setAttribute('playsinline', '');
  v.setAttribute('muted', '');
  v.preload = 'auto';
  Object.assign(v.style, {
    position: 'fixed',
    left: '0',
    top: '0',
    width: '2px',
    height: '2px',
    opacity: '0',
    pointerEvents: 'none',
    zIndex: '-1',
  } as Partial<CSSStyleDeclaration>);
  v.src = url;
  document.body.appendChild(v);
  return v;
}

export function destroyVideo(v: HTMLVideoElement): void {
  try {
    v.pause();
  } catch {
    /* ignore */
  }
  v.removeAttribute('src');
  try {
    v.load();
  } catch {
    /* ignore */
  }
  v.remove();
}

function once(target: EventTarget, events: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const handlers: Array<[string, () => void]> = [];
    const cleanup = () => {
      clearTimeout(timer);
      for (const [e, h] of handlers) target.removeEventListener(e, h);
    };
    for (const e of events) {
      const h = () => {
        cleanup();
        if (e === 'error') reject(new Error('영상 디코딩 오류'));
        else resolve(e);
      };
      handlers.push([e, h]);
      target.addEventListener(e, h);
    }
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`영상 대기 시간 초과 (${events.join('/')})`));
    }, timeoutMs);
  });
}

/**
 * 메타데이터 로드 + 유한 duration 확보.
 * MediaRecorder WebM은 duration=Infinity인 경우가 많아 끝으로 시킹해 계산시킨다.
 */
export async function loadVideo(v: HTMLVideoElement, fallbackMs?: number): Promise<number> {
  if (v.readyState < 1) await once(v, ['loadedmetadata', 'error'], 15000);
  if (!Number.isFinite(v.duration) || v.duration <= 0) {
    try {
      const p = once(v, ['durationchange', 'seeked', 'error'], 8000);
      v.currentTime = 1e7;
      await p;
      // durationchange 직후 seeked가 늦게 오는 경우 대비
      if (!Number.isFinite(v.duration)) await once(v, ['durationchange', 'seeked'], 4000).catch(() => '');
    } catch {
      /* fallback 사용 */
    }
    if (v.currentTime !== 0) await seekTo(v, 0).catch(() => undefined);
  }
  if (Number.isFinite(v.duration) && v.duration > 0) return v.duration;
  if (fallbackMs && fallbackMs > 0) return fallbackMs / 1000;
  throw new Error('영상 길이를 확인할 수 없습니다');
}

export async function seekTo(v: HTMLVideoElement, t: number): Promise<void> {
  const target = Math.max(0, t);
  if (Math.abs(v.currentTime - target) < 0.001 && v.readyState >= 2) return;
  const p = once(v, ['seeked', 'error'], 8000);
  v.currentTime = target;
  await p;
  if (v.readyState < 2) await once(v, ['canplay', 'loadeddata'], 4000).catch(() => '');
}

/** 실제 인코딩된 Blob의 재생 길이 측정(ms). 실패 시 null */
export async function measureDurationMs(blob: Blob): Promise<number | null> {
  const url = URL.createObjectURL(blob);
  const v = createHiddenVideo(url);
  try {
    const d = await loadVideo(v);
    return Math.round(d * 1000);
  } catch {
    return null;
  } finally {
    destroyVideo(v);
    URL.revokeObjectURL(url);
  }
}

type FrameCb = () => void;

/**
 * 렌더 루프: requestAnimationFrame과 타이머(40ms)를 함께 걸고 먼저 오는 쪽으로 진행한다.
 * CPU 부하/헤드리스/저사양 기기에서 rAF가 굶어도 그리기가 멈추지 않게 한다(백그라운드 탭 포함).
 * 반환 함수로 해제.
 */
export function startLoop(cb: FrameCb): () => void {
  let raf = 0;
  let timer = 0;
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    cb();
    schedule();
  };
  const schedule = () => {
    if (stopped) return;
    if (typeof document === 'undefined' || !document.hidden) raf = requestAnimationFrame(tick);
    timer = window.setTimeout(tick, 40);
  };
  schedule();
  return () => {
    stopped = true;
    cancelAnimationFrame(raf);
    clearTimeout(timer);
  };
}

/** 인코더가 프레임을 하나도 내보내지 못함(CPU 부족 등). 호출자는 다른 MIME/작은 해상도로 재시도할 수 있다 */
export class EmptyEncodingError extends Error {
  constructor() {
    super('인코딩 결과가 비어 있습니다');
    this.name = 'EmptyEncodingError';
  }
}

/** canvas → MediaRecorder 인코더. pause/resume 지원. */
export interface CanvasEncoder {
  /** 녹화 시작. recorder의 start 이벤트(최대 2초)까지 기다린다 */
  start(): Promise<void>;
  readonly mime: string;
  pause(): void;
  resume(): void;
  finish(): Promise<{ blob: Blob; mime: string; wallMs: number }>;
  abort(): void;
}

export function createCanvasEncoder(
  canvas: HTMLCanvasElement,
  fps: number,
  bitsPerSecond: number,
  mimeOverride?: string | null,
): CanvasEncoder {
  const mime = mimeOverride || pickMime();
  if (!mime) throw new Error('이 브라우저는 영상 저장을 지원하지 않습니다');
  const stream = canvas.captureStream(fps);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: bitsPerSecond });
  const chunks: Blob[] = [];
  let wallMs = 0;
  let segStart = 0;
  let running = false;
  let failed: Error | null = null;
  let onChunk: (() => void) | null = null;
  rec.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) {
      chunks.push(e.data);
      onChunk?.();
    }
  };
  rec.onerror = (e) => {
    failed = new Error('영상 인코딩 오류: ' + String((e as { error?: unknown }).error ?? ''));
  };
  const stopTracks = () => stream.getTracks().forEach((t) => t.stop());
  return {
    mime,
    start() {
      return new Promise<void>((resolve) => {
        const t = window.setTimeout(resolve, 2000);
        rec.onstart = () => {
          clearTimeout(t);
          resolve();
        };
        rec.start(1000);
        segStart = performance.now();
        running = true;
      });
    },
    pause() {
      if (!running) return;
      if (rec.state === 'recording') rec.pause();
      wallMs += performance.now() - segStart;
      running = false;
    },
    resume() {
      if (running) return;
      if (rec.state === 'paused') rec.resume();
      segStart = performance.now();
      running = true;
    },
    finish() {
      if (running) {
        wallMs += performance.now() - segStart;
        running = false;
      }
      // 아직 받은 데이터가 없으면(짧은 인코딩 + CPU 부족) stop 전에 flush를 요청하고 최대 3초 기다린다
      const waitFirstChunk = (): Promise<void> =>
        chunks.length > 0 || rec.state === 'inactive'
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              const t = window.setTimeout(() => {
                onChunk = null;
                resolve();
              }, 3000);
              onChunk = () => {
                clearTimeout(t);
                onChunk = null;
                resolve();
              };
              try {
                rec.requestData(); // paused 상태에서도 허용(재개하면 정지 화면이 길이에 더해지므로 재개하지 않음)
              } catch {
                clearTimeout(t);
                onChunk = null;
                resolve();
              }
            });
      return waitFirstChunk().then(
        () =>
          new Promise((resolve, reject) => {
            // 정상 경로는 onstop(마지막 dataavailable 이후 발생). CPU 부하로 늦어질 수 있으므로
            // 8초 경과 시 requestData로 flush를 재촉하고, onstop이 끝내 오지 않을 때만 30초에 강제 종료한다.
            let settled = false;
            const timers: number[] = [];
            const done = () => {
              if (settled) return;
              settled = true;
              timers.forEach((t) => clearTimeout(t));
              stopTracks();
              if (failed) return reject(failed);
              const type = rec.mimeType || chunks[0]?.type || mime;
              const blob = new Blob(chunks, { type });
              if (blob.size === 0) return reject(new EmptyEncodingError());
              resolve({ blob, mime: type, wallMs });
            };
            // stop 직후 onstop보다 늦게 도착하는 dataavailable은 없지만(스펙), 구현 차이를 대비해 한 틱 양보
            rec.onstop = () => setTimeout(done, 0);
            try {
              if (rec.state !== 'inactive') rec.stop();
              else done();
            } catch {
              done();
            }
            timers.push(
              window.setTimeout(() => {
                if (settled) return;
                try {
                  if (rec.state !== 'inactive') rec.requestData();
                } catch {
                  /* ignore */
                }
              }, 8000),
              window.setTimeout(done, 30000),
            );
          }),
      );
    },
    abort() {
      running = false;
      onChunk = null;
      rec.ondataavailable = null;
      rec.onstop = null;
      try {
        if (rec.state !== 'inactive') rec.stop();
      } catch {
        /* ignore */
      }
      stopTracks();
    },
  };
}

export async function toOutput(blob: Blob, mime: string, wallMs: number): Promise<VideoOutput> {
  const measured = await measureDurationMs(blob);
  const durationMs = measured ?? Math.round(wallMs);
  const baseMime = mime.split(';')[0] || 'video/webm';
  const typed = blob.type === baseMime ? blob : new Blob([blob], { type: baseMime });
  return { blob: typed, mime: baseMime, ext: extForMime(baseMime), durationMs };
}

/** 사용자에게 보여줄 오류 메시지 정규화 */
export function friendlyError(err: unknown): Error {
  if (err instanceof DOMException && (err.name === 'QuotaExceededError' || err.name === 'NotReadableError')) {
    return new Error('기기 메모리가 부족해 영상을 만들 수 없습니다. 다른 앱을 닫고 다시 시도해 주세요. (PNG는 그대로 저장할 수 있어요)');
  }
  if (err instanceof Error) return err;
  return new Error('영상 생성에 실패했습니다');
}
