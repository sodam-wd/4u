/** 인화 / 저장 화면 (ui 소유) */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import type { PrintScreenProps, SaveScreenProps } from '../shared/contracts';
import type { ProgressFn, VideoOutput } from '../shared/types';
import { Button, DownloadLink, Icon, ProgressBar, ScreenHeader } from '../ui';

const reducedMotion = () => typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const PRINT_MS = 3600;

export function PrintScreen({ previewUrl, onDone }: PrintScreenProps) {
  const [ready, setReady] = useState(reducedMotion);
  /** 사진 가로/세로 비율 (용지 폭 결정) */
  const [ratio, setRatio] = useState<number | null>(null);
  // 안전장치: animationend가 오지 않아도 완료 처리 (이미지 로드 후 시작)
  useEffect(() => {
    if (ready || ratio === null) return;
    const id = window.setTimeout(() => setReady(true), PRINT_MS + 800);
    return () => window.clearTimeout(id);
  }, [ready, ratio]);
  useEffect(() => {
    if (ready) return;
    const id = window.setTimeout(() => setReady(true), PRINT_MS + 4000);
    return () => window.clearTimeout(id);
  }, [ready]);

  // 세로로 긴 사진(1:3)은 좁게, 2:3은 넓게
  const trackStyle = { width: `calc(var(--pw) * ${ratio !== null && ratio < 0.5 ? 0.34 : 0.56})` } as CSSProperties;

  // 완료되면 저장 버튼으로 포커스 이동 (키보드 사용자)
  const goRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (ready) goRef.current?.focus();
  }, [ready]);

  // 인화 중에는 바탕화면/창/작업표시줄 전체를 덮는 전체 화면 오버레이 (body로 포털)
  return createPortal(
    <div className={`print-screen print-overlay ${ready ? 'is-done' : ''}`} role="dialog" aria-modal="true" aria-label="인화">
      <div className="print-stage" aria-hidden="true">
        <div className="printer3d">
          <div className="printer-top" />
          <div className="printer-body3d">
            <span className="printer-brand">4U PRINT</span>
            <div className="printer-panel">
              <span className="printer-screen" />
              <span className="printer-led" />
              <span className="printer-btn" />
            </div>
            <span className="printer-mouth" />
          </div>
          <div className="printer-feet">
            <span />
            <span />
          </div>
        </div>
        <div className="paper-track" style={trackStyle}>
          <img
            className="print-paper"
            src={previewUrl}
            alt=""
            onLoad={(e) => {
              const im = e.currentTarget;
              if (im.naturalWidth && im.naturalHeight) setRatio(im.naturalWidth / im.naturalHeight);
            }}
            onAnimationEnd={() => window.setTimeout(() => setReady(true), 400)}
            style={{ animationDuration: `${PRINT_MS}ms`, animationName: ratio === null ? 'none' : undefined }}
            draggable={false}
          />
        </div>
        {ready && (
          <div className="print-reveal">
            <img src={previewUrl} alt="" draggable={false} />
          </div>
        )}
      </div>
      <div className="print-footer">
        <p className="lead-text" role="status" aria-live="polite">
          {ready ? '인화가 끝났어요!' : '인화하는 중…'}
        </p>
        <Button ref={goRef} variant="primary" size="lg" icon="next" onClick={onDone} disabled={!ready}>
          저장하러 가기
        </Button>
      </div>
    </div>,
    document.body,
  );
}

type Job =
  | { status: 'idle' }
  | { status: 'running'; progress: number }
  | { status: 'done'; out: VideoOutput; url: string }
  | { status: 'error'; message: string };

function stamp(): string {
  const d = new Date();
  const p = (v: number) => String(v).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function useVideoJob(make: ((p: ProgressFn) => Promise<VideoOutput>) | undefined) {
  const [job, setJob] = useState<Job>({ status: 'idle' });
  const alive = useRef(true);
  const urlRef = useRef<string | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);
  const run = useCallback(async () => {
    if (!make) return;
    setJob({ status: 'running', progress: 0 });
    try {
      const out = await make((r) => alive.current && setJob({ status: 'running', progress: r }));
      if (!alive.current) return;
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
      const url = URL.createObjectURL(out.blob);
      urlRef.current = url;
      setJob({ status: 'done', out, url });
    } catch (e) {
      if (alive.current) setJob({ status: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }, [make]);
  return { job, run };
}

function VideoRow({
  label,
  desc,
  fileBase,
  job,
  run,
  busy,
}: {
  label: string;
  desc: string;
  fileBase: string;
  job: Job;
  run: () => void;
  busy: boolean;
}) {
  return (
    <div className="save-row">
      <div className="save-row-text">
        <span className="save-row-title">
          <Icon name="video" size={20} /> {label}
        </span>
        <span className="choice-desc">{desc}</span>
      </div>
      <div className="save-row-action">
        {job.status === 'idle' && (
          <Button icon="video" onClick={run} disabled={busy}>
            만들기
          </Button>
        )}
        {job.status === 'running' && <ProgressBar value={job.progress} label={`${label} 만드는 중`} />}
        {job.status === 'done' && (
          <DownloadLink href={job.url} filename={`${fileBase}.${job.out.ext}`}>
            {job.out.ext.toUpperCase()} 저장 ({Math.max(1, Math.round(job.out.durationMs / 1000))}초)
          </DownloadLink>
        )}
        {job.status === 'error' && (
          <div className="save-error" role="alert">
            <span>만들지 못했어요: {job.message}</span>
            <Button icon="redo" onClick={run} disabled={busy}>
              다시 시도
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

export function SaveScreen({ previewUrl, source, makeTimelapse, makeMovingFourCut, onRestart }: SaveScreenProps) {
  const [id] = useState(stamp);
  const tl = useVideoJob(makeTimelapse);
  const mv = useVideoJob(makeMovingFourCut);
  const busy = tl.job.status === 'running' || mv.job.status === 'running';
  const hasVideo = !!makeTimelapse || !!makeMovingFourCut;

  const restart = () => {
    if (busy) return;
    if (window.confirm('처음으로 돌아갈까요? 저장하지 않은 사진과 영상은 사라집니다.')) onRestart();
  };

  return (
    <div className="screen save-screen">
      <ScreenHeader title="저장하기" desc="저장하지 않고 닫으면 사진이 사라져요." />
      <div className="save-layout">
        <div className="save-preview">
          <img src={previewUrl} alt="완성된 네컷 사진" />
        </div>
        <div className="save-actions">
          <div className="save-row">
            <div className="save-row-text">
              <span className="save-row-title">
                <Icon name="photos" size={20} /> 네컷 사진
              </span>
              <span className="choice-desc">원본 해상도 PNG</span>
            </div>
            <div className="save-row-action">
              <DownloadLink href={previewUrl} filename={`4U_${id}.png`}>
                PNG 저장
              </DownloadLink>
            </div>
          </div>

          {makeTimelapse && (
            <VideoRow label="타임랩스" desc="촬영 전체를 4배속으로" fileBase={`4U_timelapse_${id}`} job={tl.job} run={tl.run} busy={busy} />
          )}
          {makeMovingFourCut && (
            <VideoRow label="움직이는 네컷" desc="셔터 직전 순간이 움직이는 네컷" fileBase={`4U_moving_${id}`} job={mv.job} run={mv.run} busy={busy} />
          )}

          {!hasVideo && source === 'camera' && (
            <p className="note" role="note">
              이 브라우저나 기기에서는 영상 저장을 지원하지 않아요. 최신 Chrome·Edge에서 촬영하면 영상도 저장할 수 있어요.
            </p>
          )}
          {source === 'upload' && (
            <p className="note" role="note">
              업로드한 사진은 영상 없이 네컷 사진만 저장할 수 있어요.
            </p>
          )}
          {busy && <p className="fine-print">영상을 만드는 동안 이 화면을 유지해 주세요.</p>}

          <Button variant="ghost" icon="back" onClick={restart} disabled={busy}>
            처음으로
          </Button>
        </div>
      </div>
    </div>
  );
}
