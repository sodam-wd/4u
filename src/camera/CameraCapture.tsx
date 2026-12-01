import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraCaptureProps } from '../shared/contracts';
import type { CapturedPhoto, RecordingResult } from '../shared/types';
import { displaySeconds, dueShots, phaseAt, type CameraErrorKind, type CapturePhase } from './logic';
import { CameraError, captureFrame, openCamera, releasePhotos, stopStream } from './media';
import './camera.css';

type Status =
  | { kind: 'starting' }
  | { kind: 'ready' }
  | { kind: 'preparing-rec' }
  | { kind: 'capturing' }
  | { kind: 'finishing' }
  | { kind: 'error'; error: CameraErrorKind; message: string };

/** 업로드 대안을 제시할 오류(재시도해도 해결 어려움) */
const FALLBACK_KINDS: CameraErrorKind[] = ['insecure', 'unsupported', 'denied', 'notfound'];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function CameraCapture({ settings, recording, onComplete, onFallbackToUpload, onCancel }: CameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'starting' });
  const [phase, setPhase] = useState<CapturePhase | null>(null);
  const [taken, setTaken] = useState(0);
  const [flashKey, setFlashKey] = useState(0);
  const [lastThumb, setLastThumb] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // 세션 가변 상태 (렌더와 무관)
  const run = useRef({
    active: false,
    cancelled: false,
    t0: 0,
    takenCount: 0,
    recOk: false,
    recStopped: false,
    captures: [] as Promise<CapturedPhoto | null>[],
    photos: [] as CapturedPhoto[],
    raf: 0,
    interval: 0 as ReturnType<typeof setInterval> | 0,
  });

  // 최신 콜백 참조
  const cb = useRef({ onComplete, onFallbackToUpload, onCancel, recording });
  cb.current = { onComplete, onFallbackToUpload, onCancel, recording };

  const stopLoop = () => {
    const r = run.current;
    if (r.raf) cancelAnimationFrame(r.raf);
    if (r.interval) clearInterval(r.interval);
    r.raf = 0;
    r.interval = 0;
  };

  /** 녹화 중지(1회). 실패 시 null */
  const stopRecording = async (): Promise<RecordingResult | null> => {
    const r = run.current;
    const rec = cb.current.recording;
    if (!rec || !r.recOk || r.recStopped) return null;
    r.recStopped = true;
    try {
      return await rec.stop();
    } catch {
      return null;
    }
  };

  // ── 카메라 열기 / 해제 ──
  useEffect(() => {
    let cancelled = false;
    run.current.cancelled = false;
    setStatus({ kind: 'starting' });
    openCamera()
      .then(async (stream) => {
        if (cancelled) {
          stopStream(stream);
          return;
        }
        streamRef.current = stream;
        const v = videoRef.current;
        if (v) {
          v.srcObject = stream;
          try {
            await v.play();
          } catch {
            /* autoplay 정책: muted+playsInline이므로 대부분 통과, 실패해도 프레임은 들어옴 */
          }
        }
        if (!cancelled) setStatus({ kind: 'ready' });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        const kind = e instanceof CameraError ? e.kind : 'error';
        setStatus({ kind: 'error', error: kind, message: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  // 언마운트: 루프/녹화/트랙/미전달 사진 정리
  useEffect(
    () => () => {
      const r = run.current;
      r.cancelled = true;
      stopLoop();
      if (r.active) {
        void stopRecording();
        void Promise.all(r.captures).then((ps) => releasePhotos(ps.filter((p): p is CapturedPhoto => !!p)));
      }
      r.active = false;
      stopStream(streamRef.current);
      streamRef.current = null;
      if (videoRef.current) videoRef.current.srcObject = null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const shoot = useCallback(
    (shotIndex: number) => {
      const r = run.current;
      const rec = cb.current.recording;
      const shutterAt = performance.now() - r.t0;
      if (r.recOk && rec) {
        try {
          rec.markShutter(shotIndex, shutterAt);
        } catch {
          /* 녹화 오류는 촬영에 영향 없음 */
        }
      }
      setFlashKey((k) => k + 1);
      const p = (async () => {
        for (let tryNo = 0; tryNo < 5; tryNo++) {
          if (r.cancelled) return null;
          const v = videoRef.current;
          try {
            if (v) return await captureFrame(v, shotIndex, r.recOk ? shutterAt : undefined);
          } catch {
            /* 프레임 미준비 → 재시도 */
          }
          await sleep(120);
        }
        return null;
      })();
      p.then((photo) => {
        if (photo && !r.cancelled) setLastThumb(photo.url);
      });
      r.captures.push(p);
    },
    [],
  );

  const finish = useCallback(async () => {
    const r = run.current;
    stopLoop();
    setStatus({ kind: 'finishing' });
    const shots = (await Promise.all(r.captures)).filter((p): p is CapturedPhoto => !!p);
    const result = await stopRecording();
    if (r.cancelled) {
      releasePhotos(shots);
      return;
    }
    r.active = false;
    stopStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    if (shots.length < 4) {
      releasePhotos(shots);
      setStatus({ kind: 'error', error: 'error', message: '사진을 충분히 찍지 못했어요. 다시 시도해 주세요.' });
      return;
    }
    shots.sort((a, b) => (a.shotIndex ?? 0) - (b.shotIndex ?? 0));
    cb.current.onComplete({ photos: shots, recording: result });
  }, []);

  const tick = useCallback(() => {
    const r = run.current;
    if (!r.active || r.cancelled) return;
    const elapsed = performance.now() - r.t0;
    const due = dueShots(settings, elapsed, r.takenCount);
    for (const i of due) {
      r.takenCount = i + 1; // 동기 갱신 → 중복 촬영 방지
      shoot(i);
    }
    if (due.length) setTaken(r.takenCount);
    setPhase(phaseAt(settings, elapsed));
    if (r.takenCount >= settings.shotCount) {
      r.active = false;
      void finish();
    }
  }, [settings, shoot, finish]);

  const start = useCallback(async () => {
    const r = run.current;
    const stream = streamRef.current;
    if (!stream || r.active) return;
    setStatus({ kind: 'preparing-rec' });
    const rec = cb.current.recording;
    r.recOk = false;
    r.recStopped = false;
    if (rec) {
      try {
        r.recOk = await rec.prepare(stream);
      } catch {
        r.recOk = false;
      }
    }
    if (r.cancelled) return;
    let t0 = performance.now();
    if (r.recOk && rec) {
      try {
        const s = rec.start();
        t0 = Number.isFinite(s) ? s : performance.now();
      } catch {
        r.recOk = false;
      }
    }
    Object.assign(r, { active: true, t0, takenCount: 0, captures: [], photos: [] });
    setTaken(0);
    setStatus({ kind: 'capturing' });
    const loop = () => {
      tick();
      if (r.active) r.raf = requestAnimationFrame(loop);
    };
    r.raf = requestAnimationFrame(loop);
    // 탭 비활성 시 RAF 정지 보완
    r.interval = setInterval(tick, 250);
  }, [tick]);

  const capturing = status.kind === 'capturing';
  const countdown =
    phase && phase.kind !== 'done' ? displaySeconds(phase.remainingMs) : null;

  if (status.kind === 'error') {
    const fallback = FALLBACK_KINDS.includes(status.error);
    return (
      <div className="cam cam--error" role="alert">
        <p className="cam__msg">{status.message}</p>
        <div className="cam__actions">
          {!fallback && (
            <button type="button" className="cam__btn" onClick={() => setAttempt((a) => a + 1)}>
              다시 시도
            </button>
          )}
          <button type="button" className="cam__btn cam__btn--primary" onClick={() => onFallbackToUpload(status.error)}>
            사진 업로드로 진행
          </button>
          <button type="button" className="cam__btn" onClick={onCancel}>
            처음으로
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="cam">
      <div className="cam__stage">
        <video ref={videoRef} className="cam__video" autoPlay muted playsInline aria-label="카메라 미리보기(거울 모드)" />
        {status.kind === 'starting' && <p className="cam__overlay-msg">카메라를 켜는 중…</p>}
        {status.kind === 'preparing-rec' && <p className="cam__overlay-msg">준비 중…</p>}
        {status.kind === 'finishing' && <p className="cam__overlay-msg">사진을 정리하는 중…</p>}
        {capturing && countdown !== null && (
          <div className="cam__countdown" aria-hidden="true" key={`${phase?.kind}-${countdown}`}>
            {countdown}
          </div>
        )}
        {capturing && phase?.kind === 'prepare' && <p className="cam__hint">곧 촬영을 시작해요!</p>}
        {flashKey > 0 && <div className="cam__flash" key={flashKey} aria-hidden="true" />}
        {lastThumb && capturing && <img className="cam__last" src={lastThumb} alt="방금 찍은 사진" />}
      </div>
      <div className="cam__bar">
        <span className="cam__count" aria-live="polite">
          {capturing || status.kind === 'finishing'
            ? `${Math.min(taken, settings.shotCount)} / ${settings.shotCount}`
            : `${settings.shotCount}장을 ${settings.shotSeconds}초 간격으로 촬영해요`}
        </span>
        <span className="cam__sr" aria-live="assertive">
          {capturing && phase?.kind === 'shot' && countdown !== null && countdown <= 3 ? `${countdown}` : ''}
        </span>
        <div className="cam__actions">
          {status.kind === 'ready' && (
            <button type="button" className="cam__btn cam__btn--primary" onClick={() => void start()} autoFocus>
              촬영 시작
            </button>
          )}
          <button type="button" className="cam__btn" onClick={onCancel} disabled={status.kind === 'finishing'}>
            취소
          </button>
        </div>
      </div>
    </div>
  );
}
