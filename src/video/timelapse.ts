import type { ProgressFn, RecordingResult, VideoOutput } from '../shared/types';
import {
  createCanvasEncoder,
  createHiddenVideo,
  destroyVideo,
  EmptyEncodingError,
  friendlyError,
  loadVideo,
  seekTo,
  startLoop,
  toOutput,
  type CanvasEncoder,
} from './media';
import { alternateMime, even, isConstrainedDevice, pickMime } from './mime';
import { recordStats } from './stats';

export interface TimelapseOptions {
  speed: number;
  onProgress?: ProgressFn;
  /** 결과 미러 여부. 기본 true = camera 정책(프리뷰/사진 모두 selfie 미러)과 동일 */
  mirror?: boolean;
}

const FPS = 30;
const STALL_MS = 12000;

/**
 * 전체 녹화본을 speed배로 "실제 재인코딩"한다.
 * 원본을 playbackRate=speed로 디코드하며 canvas에 그리고, canvas.captureStream을 MediaRecorder로
 * 인코딩한다 → 결과 파일 자체의 길이가 원본/speed가 된다(재생 속도 메타 변경 아님).
 */
export async function makeTimelapse(rec: RecordingResult, opts: TimelapseOptions): Promise<VideoOutput> {
  const baseCap = isConstrainedDevice() ? 720 : 1280;
  const first = pickMime();
  try {
    return await encodeTimelapse(rec, opts, first, baseCap);
  } catch (err) {
    // CPU 부족으로 인코더가 프레임을 못 낸 경우 1회 자동 재시도: 다른 컨테이너 + 낮은 해상도
    if (!(err instanceof EmptyEncodingError)) throw err;
    console.warn('[video] timelapse empty encoding, retrying with fallback');
    return encodeTimelapse(rec, opts, (first && alternateMime(first)) || first, Math.round(baseCap * 0.5));
  }
}

async function encodeTimelapse(
  rec: RecordingResult,
  opts: TimelapseOptions,
  mimeChoice: string | null,
  cap: number,
): Promise<VideoOutput> {
  const speed = Math.min(16, Math.max(1, opts.speed || 4));
  const onProgress = opts.onProgress ?? (() => {});
  const mirror = opts.mirror ?? true;
  const url = URL.createObjectURL(rec.blob);
  const v = createHiddenVideo(url);
  let encoder: CanvasEncoder | null = null;
  const loopRef: { stop: (() => void) | null } = { stop: null };
  try {
    onProgress(0);
    const duration = await loadVideo(v, rec.durationMs);
    await seekTo(v, 0);
    const vw = v.videoWidth || rec.width || 1280;
    const vh = v.videoHeight || rec.height || 720;
    const scale = Math.min(1, cap / Math.max(vw, vh));
    const canvas = document.createElement('canvas');
    canvas.width = even(vw * scale);
    canvas.height = even(vh * scale);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('캔버스를 만들 수 없습니다');
    const draw = () => {
      ctx.save();
      if (mirror) {
        ctx.translate(canvas.width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(v, 0, 0, canvas.width, canvas.height);
      ctx.restore();
    };
    draw();

    const bps = Math.round(canvas.width * canvas.height * FPS * 0.12);
    encoder = createCanvasEncoder(canvas, FPS, Math.min(8_000_000, Math.max(2_000_000, bps)), mimeChoice);

    v.playbackRate = speed;
    v.defaultPlaybackRate = speed;
    await encoder.start();
    draw();

    await new Promise<void>((resolve, reject) => {
      let lastT = -1;
      let lastChange = performance.now();
      const onEnded = () => finish();
      const onError = () => fail(new Error('영상 디코딩 오류'));
      const finish = () => {
        cleanup();
        draw();
        resolve();
      };
      const fail = (e: Error) => {
        cleanup();
        reject(e);
      };
      const cleanup = () => {
        loopRef.stop?.();
        loopRef.stop = null;
        v.removeEventListener('ended', onEnded);
        v.removeEventListener('error', onError);
      };
      v.addEventListener('ended', onEnded);
      v.addEventListener('error', onError);
      loopRef.stop = startLoop(() => {
        draw();
        const t = v.currentTime;
        onProgress(Math.min(0.97, t / duration));
        const now = performance.now();
        if (t !== lastT) {
          lastT = t;
          lastChange = now;
        } else if (!v.paused && now - lastChange > STALL_MS) {
          fail(new Error('영상 처리가 멈췄습니다. 화면을 켜 둔 채로 다시 시도해 주세요.'));
        }
        if (t >= duration - 0.02 && v.paused) finish();
      });
      v.play().catch((e) => fail(e instanceof Error ? e : new Error('영상 재생을 시작할 수 없습니다')));
    });

    const { blob, mime, wallMs } = await encoder.finish();
    encoder = null;
    const out = await toOutput(blob, mime, wallMs);
    recordStats({
      kind: 'timelapse',
      sourceMs: Math.round(rec.durationMs || duration * 1000),
      sourceDecodedMs: Math.round(duration * 1000),
      outputMs: out.durationMs,
      speed,
      ratio: out.durationMs / Math.max(1, duration * 1000),
      mime: out.mime,
      width: canvas.width,
      height: canvas.height,
      bytes: out.blob.size,
    });
    onProgress(1);
    return out;
  } catch (err) {
    if (err instanceof EmptyEncodingError) throw err;
    throw friendlyError(err);
  } finally {
    loopRef.stop?.();
    encoder?.abort();
    destroyVideo(v);
    URL.revokeObjectURL(url);
  }
}
