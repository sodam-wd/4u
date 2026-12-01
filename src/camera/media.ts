/**
 * camera DOM/미디어 유틸: 스트림 생명주기, 프레임 캡처, 업로드 디코딩.
 * 방향 정책: 프리뷰는 셀카 미러이고 결과 사진도 동일하게 미러로 저장한다(TECH_SPEC "프리뷰와 결과 방향 일치").
 */
import type { CapturedPhoto } from '../shared/types';
import {
  CAMERA_ERROR_TEXT,
  UPLOAD_LIMITS,
  checkFileMeta,
  checkPixels,
  classifyCameraError,
  fitWithin,
  makePhotoId,
  orientationTransform,
  orientedSize,
  readExifOrientation,
  type CameraErrorKind,
} from './logic';

/** 결과 사진 좌우 반전 여부 (video와 공유한 기준) */
export const MIRROR_OUTPUT = true;

export class CameraError extends Error {
  constructor(public kind: CameraErrorKind, cause?: unknown) {
    super(CAMERA_ERROR_TEXT[kind]);
    this.name = 'CameraError';
    if (cause !== undefined) (this as { cause?: unknown }).cause = cause;
  }
}

export async function openCamera(): Promise<MediaStream> {
  if (typeof window !== 'undefined' && window.isSecureContext === false) throw new CameraError('insecure');
  if (!navigator.mediaDevices?.getUserMedia) throw new CameraError('unsupported');
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
    });
  } catch (e) {
    const kind = classifyCameraError(e);
    if (kind === 'notfound' && (e as { name?: string })?.name === 'OverconstrainedError') {
      // 제약 완화 재시도
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      } catch (e2) {
        throw new CameraError(classifyCameraError(e2), e2);
      }
    }
    throw new CameraError(kind, e);
  }
}

export function stopStream(stream: MediaStream | null | undefined): void {
  stream?.getTracks().forEach((t) => t.stop());
}

function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/jpeg', quality = 0.92): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('이미지 인코딩 실패'))), type, quality);
  });
}

/** 현재 비디오 프레임을 결과 사진으로 캡처(미러 정책 적용) */
export async function captureFrame(
  video: HTMLVideoElement,
  shotIndex: number,
  shutterAt: number | undefined,
): Promise<CapturedPhoto> {
  const w = video.videoWidth;
  const h = video.videoHeight;
  if (!w || !h) throw new Error('카메라 프레임이 아직 준비되지 않았어요');
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas를 사용할 수 없어요');
  if (MIRROR_OUTPUT) ctx.setTransform(-1, 0, 0, 1, w, 0);
  ctx.drawImage(video, 0, 0, w, h);
  const blob = await canvasToBlob(canvas);
  canvas.width = canvas.height = 0;
  return {
    id: makePhotoId('shot'),
    blob,
    url: URL.createObjectURL(blob),
    width: w,
    height: h,
    source: 'camera',
    shotIndex,
    shutterAt,
  };
}

/** 브라우저가 디코딩 시 EXIF 방향을 자동 적용하는지 */
function browserAppliesExif(): boolean {
  try {
    return typeof CSS !== 'undefined' && CSS.supports('image-orientation', 'from-image');
  } catch {
    return false;
  }
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('손상되었거나 지원하지 않는 이미지예요'));
    img.src = url;
  });
}

export type UploadOutcome = { ok: true; photo: CapturedPhoto } | { ok: false; name: string; reason: string };

/**
 * 업로드 파일 1개 → 방향 보정/축소 후 재인코딩한 CapturedPhoto.
 * 재인코딩으로 EXIF가 제거되어 이후 모듈에서 이중 회전이 생기지 않는다. 외부 전송 없음.
 */
export async function decodeUpload(file: File, index: number): Promise<UploadOutcome> {
  const meta = checkFileMeta(file);
  if (!meta.ok) return { ok: false, name: file.name, reason: meta.reason };
  const srcUrl = URL.createObjectURL(file);
  try {
    let source: CanvasImageSource;
    let rawW: number;
    let rawH: number;
    let orientation = 1;
    let bitmap: ImageBitmap | null = null;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      source = bitmap;
      rawW = bitmap.width;
      rawH = bitmap.height;
    } catch {
      const img = await loadImage(srcUrl);
      source = img;
      rawW = img.naturalWidth;
      rawH = img.naturalHeight;
      if (!browserAppliesExif()) orientation = readExifOrientation(await file.slice(0, 256 * 1024).arrayBuffer());
    }
    const px = checkPixels(rawW, rawH);
    if (!px.ok) {
      bitmap?.close();
      return { ok: false, name: file.name, reason: px.reason };
    }
    const oriented = orientedSize(rawW, rawH, orientation);
    const out = fitWithin(oriented.width, oriented.height, UPLOAD_LIMITS.maxOutputEdge);
    const canvas = document.createElement('canvas');
    canvas.width = out.width;
    canvas.height = out.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas를 사용할 수 없어요');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.scale(out.width / oriented.width, out.height / oriented.height);
    const [a, b, c, d, e, f] = orientationTransform(orientation, rawW, rawH);
    ctx.transform(a, b, c, d, e, f);
    ctx.drawImage(source, 0, 0, rawW, rawH);
    bitmap?.close();
    const blob = await canvasToBlob(canvas);
    canvas.width = canvas.height = 0;
    return {
      ok: true,
      photo: {
        id: makePhotoId(`up${index}`),
        blob,
        url: URL.createObjectURL(blob),
        width: out.width,
        height: out.height,
        source: 'upload',
      },
    };
  } catch (e) {
    return { ok: false, name: file.name, reason: e instanceof Error ? e.message : '이미지를 읽을 수 없어요' };
  } finally {
    URL.revokeObjectURL(srcUrl);
  }
}

export function releasePhotos(photos: readonly CapturedPhoto[]): void {
  photos.forEach((p) => {
    try {
      URL.revokeObjectURL(p.url);
    } catch {
      /* noop */
    }
  });
}
