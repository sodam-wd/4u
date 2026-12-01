import type { CapturedPhoto, MediaMap, PhotoLayer, ProgressFn, RecordingResult, Scene, VideoOutput } from '../shared/types';
import { loadSceneMedia, renderScene } from '../render';
import {
  createCanvasEncoder,
  createHiddenVideo,
  destroyVideo,
  friendlyError,
  loadVideo,
  seekTo,
  startLoop,
  toOutput,
  type CanvasEncoder,
} from './media';
import { even, isConstrainedDevice } from './mime';
import { recordStats } from './stats';

export interface FourCutOptions {
  onProgress?: ProgressFn;
  /** 영상 프레임 미러 여부. 기본 true = camera가 CapturedPhoto를 미러로 저장하므로 동일하게 */
  mirror?: boolean;
  /** 셔터 직전 클립 길이(초). 기본 2.5 (계약: 2~3초) */
  clipSeconds?: number;
  /** 결과 파일 안 반복 횟수. 기본 3 */
  loops?: number;
}

const FPS = 30;
const STALL_MS = 10000;

interface Slot {
  photo: CapturedPhoto;
  video: HTMLVideoElement;
  frame: HTMLCanvasElement;
  fctx: CanvasRenderingContext2D;
  end: number; // 초
  start: number; // 초
}

/** 사진 종횡비에 맞춰 영상 프레임을 중앙 cover로 그린다(사진과 같은 미러 방향). slot flip은 renderScene이 그 위에 적용. */
function drawFrame(s: Slot, mirror: boolean) {
  const { video: v, frame: c, fctx: ctx } = s;
  const vw = v.videoWidth;
  const vh = v.videoHeight;
  if (!vw || !vh) return;
  const target = c.width / c.height;
  let sw = vw;
  let sh = vh;
  if (vw / vh > target) sw = vh * target;
  else sh = vw / target;
  const sx = (vw - sw) / 2;
  const sy = (vh - sh) / 2;
  ctx.save();
  if (mirror) {
    ctx.translate(c.width, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height);
  ctx.restore();
}

/**
 * 움직이는 네컷: 선택 4장 각각의 셔터 직전 구간을 동시에 각 슬롯에서 재생.
 * 최종 Scene(crop/rotation/flip/z/배경/장식)을 editor의 renderScene으로 그대로 그린다.
 * 클립 길이는 4개 중 최단으로 정규화, loops회 반복 인코딩(루프 경계는 recorder pause로 이음).
 */
export async function makeMovingFourCut(
  rec: RecordingResult,
  scene: Scene,
  photos: CapturedPhoto[],
  opts: FourCutOptions = {},
): Promise<VideoOutput> {
  const onProgress = opts.onProgress ?? (() => {});
  const mirror = opts.mirror ?? true;
  const loops = Math.max(1, Math.min(6, Math.round(opts.loops ?? 3)));
  const wantClip = Math.min(3, Math.max(2, opts.clipSeconds ?? 2.5));
  const constrained = isConstrainedDevice();
  const url = URL.createObjectURL(rec.blob);
  const slots: Slot[] = [];
  let encoder: CanvasEncoder | null = null;
  const loopRef: { stop: (() => void) | null } = { stop: null };

  try {
    onProgress(0);
    const usedIds = new Set(
      scene.layers.filter((l): l is PhotoLayer => l.kind === 'photo').map((l) => l.photoId),
    );
    const targets = photos.filter((p) => usedIds.has(p.id));
    if (targets.length === 0) throw new Error('합성할 사진이 없습니다');

    // 배경/장식/정지 사진은 editor 로더 결과를 재사용
    const baseMedia = await loadSceneMedia(scene, photos);
    onProgress(0.03);

    // 원본 길이(첫 video로 확인)
    let duration = rec.durationMs / 1000;
    const frameCap = constrained ? 640 : 960;
    for (const photo of targets) {
      const offMs =
        photo.shotIndex !== undefined && Number.isFinite(rec.shutterOffsets[photo.shotIndex])
          ? rec.shutterOffsets[photo.shotIndex]
          : photo.shutterAt;
      if (offMs === undefined || !Number.isFinite(offMs)) continue; // 정지 사진으로 대체
      const video = createHiddenVideo(url);
      const d = await loadVideo(video, rec.durationMs);
      if (slots.length === 0) duration = d;
      const pw = photo.width || video.videoWidth || 4;
      const ph = photo.height || video.videoHeight || 3;
      const k = Math.min(1, frameCap / Math.max(pw, ph));
      const frame = document.createElement('canvas');
      frame.width = Math.max(2, Math.round(pw * k));
      frame.height = Math.max(2, Math.round(ph * k));
      const fctx = frame.getContext('2d', { alpha: false });
      if (!fctx) throw new Error('캔버스를 만들 수 없습니다');
      const end = Math.min(Math.max(0, offMs / 1000), duration);
      slots.push({ photo, video, frame, fctx, end, start: 0 });
    }
    if (slots.length === 0) throw new Error('선택한 사진의 영상 구간을 찾을 수 없습니다');

    // 길이 정규화: 4개 모두 같은 길이. 셔터 직전 clip초, 녹화 시작 직후라 모자라면 [0, clip]
    const clip = Math.max(0.3, Math.min(wantClip, duration));
    for (const s of slots) {
      s.end = Math.min(duration, Math.max(clip, s.end));
      s.start = Math.max(0, s.end - clip);
    }

    // 출력 캔버스(장면 비율 유지, 해상도 상한)
    const outCap = constrained ? 960 : 1440;
    const scale = Math.min(1, outCap / Math.max(scene.width, scene.height));
    const canvas = document.createElement('canvas');
    canvas.width = even(scene.width * scale);
    canvas.height = even(scene.height * scale);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('캔버스를 만들 수 없습니다');
    const sx = canvas.width / scene.width;
    const sy = canvas.height / scene.height;

    const media: MediaMap = {
      background: baseMedia.background,
      assets: baseMedia.assets,
      photos: { ...baseMedia.photos },
    };
    for (const s of slots) media.photos[s.photo.id] = s.frame;

    let sceneTime = 0;
    const render = () => {
      for (const s of slots) drawFrame(s, mirror);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = scene.background?.color || '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(sx, 0, 0, sy, 0, 0);
      renderScene(ctx, scene, media, sceneTime);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    };

    const bps = Math.round(canvas.width * canvas.height * FPS * 0.15);
    encoder = createCanvasEncoder(canvas, FPS, Math.min(10_000_000, Math.max(3_000_000, bps)));
    const enc = encoder;

    for (let loop = 0; loop < loops; loop++) {
      await Promise.all(slots.map((s) => seekTo(s.video, s.start)));
      sceneTime = loop * clip;
      render();
      if (loop === 0) enc.start();
      else enc.resume();

      await new Promise<void>((resolve, reject) => {
        let lastSum = -1;
        let lastChange = performance.now();
        let settled = false;
        const finish = (err?: Error) => {
          if (settled) return;
          settled = true;
          loopRef.stop?.();
          loopRef.stop = null;
          for (const s of slots) s.video.pause();
          if (err) reject(err);
          else resolve();
        };
        loopRef.stop = startLoop(() => {
          let doneCount = 0;
          let sum = 0;
          let minPos = clip;
          for (const s of slots) {
            const pos = s.video.currentTime - s.start;
            if (pos >= clip - 0.01 || s.video.ended) {
              if (!s.video.paused) s.video.pause();
              doneCount++;
            }
            sum += s.video.currentTime;
            minPos = Math.min(minPos, Math.max(0, pos));
          }
          sceneTime = loop * clip + minPos;
          render();
          onProgress(0.05 + 0.9 * Math.min(1, (loop + minPos / clip) / loops));
          const now = performance.now();
          if (sum !== lastSum) {
            lastSum = sum;
            lastChange = now;
          } else if (doneCount < slots.length && now - lastChange > STALL_MS) {
            finish(new Error('영상 처리가 멈췄습니다. 화면을 켜 둔 채로 다시 시도해 주세요.'));
            return;
          }
          if (doneCount >= slots.length) finish();
        });
        Promise.all(slots.map((s) => s.video.play())).catch((e) =>
          finish(e instanceof Error ? e : new Error('영상 재생을 시작할 수 없습니다')),
        );
      });
      try {
        enc.pause();
      } catch {
        /* pause 미지원: 이어서 녹화 */
      }
    }

    const { blob, mime, wallMs } = await enc.finish();
    encoder = null;
    const out = await toOutput(blob, mime, wallMs);
    recordStats({
      kind: 'moving-four-cut',
      sourceMs: Math.round(rec.durationMs),
      sourceDecodedMs: Math.round(duration * 1000),
      outputMs: out.durationMs,
      clipMs: Math.round(clip * 1000),
      loops,
      mime: out.mime,
      width: canvas.width,
      height: canvas.height,
      bytes: out.blob.size,
    });
    onProgress(1);
    return out;
  } catch (err) {
    throw friendlyError(err);
  } finally {
    loopRef.stop?.();
    encoder?.abort();
    for (const s of slots) destroyVideo(s.video);
    URL.revokeObjectURL(url);
  }
}
