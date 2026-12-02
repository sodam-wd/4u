import type { RecordingResult, RecordingSession } from '../shared/types';
import { pickMime } from './mime';

/**
 * 촬영 전체 스트림 녹화. 스트림 자체는 camera 소유(여기서 트랙을 멈추지 않는다).
 * 셔터 오프셋과 길이는 t0(start 반환값) 기준. (onstart 이벤트는 MP4 muxer에서 첫 데이터 이후 늦게
 * 올 수 있어 기준으로 쓰지 않는다. 실측: 디코드 길이 ≈ stop - t0)
 */
export function createRecorder(): RecordingSession {
  let recorder: MediaRecorder | null = null;
  let chunks: Blob[] = [];
  let mime = '';
  let width = 0;
  let height = 0;
  let t0 = 0;
  let shutters: number[] = [];
  let stopping: Promise<RecordingResult | null> | null = null;
  let disposed = false;

  const prepare = async (stream: MediaStream): Promise<boolean> => {
    try {
      if (disposed) return false;
      const track = stream.getVideoTracks()[0];
      const chosen = pickMime();
      if (!track || !chosen) return false;
      const s = track.getSettings();
      width = s.width ?? 0;
      height = s.height ?? 0;
      // 오디오 없음: 비디오 트랙만 녹화
      const videoOnly = new MediaStream([track]);
      const pixels = Math.max(1, width * height) || 1280 * 720;
      const bps = Math.min(5_000_000, Math.max(1_500_000, Math.round(pixels * 2.5)));
      recorder = new MediaRecorder(videoOnly, { mimeType: chosen, videoBitsPerSecond: bps });
      mime = recorder.mimeType || chosen;
      chunks = [];
      shutters = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      return true;
    } catch (err) {
      console.warn('[video] prepare 실패', err);
      recorder = null;
      return false;
    }
  };

  const start = (): number => {
    t0 = performance.now();
    if (recorder && recorder.state === 'inactive' && !disposed) {
      try {
        recorder.start(1000);
      } catch (err) {
        console.warn('[video] start 실패', err);
        recorder = null;
      }
    }
    return t0;
  };

  const markShutter = (shotIndex: number, tMs: number) => {
    if (shotIndex >= 0 && Number.isFinite(tMs)) shutters[shotIndex] = tMs;
  };

  const stop = (): Promise<RecordingResult | null> => {
    if (stopping) return stopping;
    const rec = recorder;
    if (!rec || rec.state === 'inactive') return Promise.resolve(null);
    const stopCalledAt = performance.now();
    stopping = new Promise<RecordingResult | null>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        const type = mime || chunks[0]?.type || 'video/webm';
        const blob = new Blob(chunks, { type });
        chunks = [];
        recorder = null;
        if (blob.size === 0) return resolve(null);
        const durationMs = Math.max(0, stopCalledAt - t0);
        resolve({
          blob,
          mime: type,
          durationMs,
          shutterOffsets: Array.from(shutters, (v) => (v === undefined ? NaN : Math.max(0, v))),
          width,
          height,
        });
      };
      rec.onstop = finish;
      rec.onerror = () => finish();
      try {
        rec.stop();
      } catch {
        finish();
      }
      // 안전장치: CPU 부하로 onstop이 늦으면 5초에 requestData로 flush 재촉, 20초에 강제 종료
      setTimeout(() => {
        if (done) return;
        try {
          if (rec.state !== 'inactive') rec.requestData();
        } catch {
          /* ignore */
        }
      }, 5000);
      setTimeout(finish, 20000);
    });
    return stopping;
  };

  const dispose = () => {
    disposed = true;
    const rec = recorder;
    recorder = null;
    chunks = [];
    if (rec && rec.state !== 'inactive') {
      rec.ondataavailable = null;
      rec.onstop = null;
      try {
        rec.stop();
      } catch {
        /* ignore */
      }
    }
  };

  return { prepare, start, markShutter, stop, dispose };
}
