/**
 * video 공개 인터페이스 (shared/contracts.ts 계약).
 * - 녹화: camera가 넘긴 스트림을 MediaRecorder로 녹화(오디오 없음, 스트림 생명주기는 camera)
 * - 타임랩스: 실제 재인코딩(파일 길이 = 원본/speed)
 * - 움직이는 네컷: 셔터 직전 클립 4개를 renderScene으로 최종 Scene에 동시 합성
 * - MIME: isTypeSupported 확인, MP4 우선/WebM 대안, 실제 Blob MIME 기준 확장자
 */
import type { CapturedPhoto, ProgressFn, RecordingResult, RecordingSession, Scene, VideoOutput } from '../shared/types';
import { canvasCaptureSupported, pickMime } from './mime';
import { createRecorder } from './recorder';
import { makeTimelapse as encodeTimelapse, type TimelapseOptions } from './timelapse';
import { makeMovingFourCut as encodeFourCut, type FourCutOptions } from './fourcut';

export { getVideoStats, type VideoStats } from './stats';
export { pickMime as getVideoMime } from './mime';

export function isVideoSupported(): boolean {
  try {
    return !!pickMime() && canvasCaptureSupported() && typeof document !== 'undefined';
  } catch {
    return false;
  }
}

export function createRecordingSession(): RecordingSession {
  return createRecorder();
}

export function makeTimelapse(rec: RecordingResult, opts: TimelapseOptions): Promise<VideoOutput> {
  return encodeTimelapse(rec, opts);
}

export function makeMovingFourCut(
  rec: RecordingResult,
  scene: Scene,
  photos: CapturedPhoto[],
  opts: FourCutOptions & { onProgress?: ProgressFn } = {},
): Promise<VideoOutput> {
  return encodeFourCut(rec, scene, photos, opts);
}
