/**
 * Shell (ui 소유): 라벤더 Y2K 바탕화면 + 프로그램 아이콘 + 작업표시줄 + 열린 4U.exe 창.
 * 모든 단계를 감싼다. 모바일(<768px)은 창 최대화.
 * 최소화해도 children은 언마운트하지 않는다(카메라/편집 상태 유지).
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { ShellProps } from '../shared/contracts';
import { formatBrandDate, type SourceKind } from '../shared/types';
import { assetUrl } from '../shared/assets';
import { Icon } from './components';

/** 문서 기준 절대 URL (Pages 하위 경로 포함) */
function absAssetUrl(path: string): string {
  return new URL(assetUrl(path), document.baseURI).href;
}

function useClock(): { date: string; time: string } {
  const fmt = () => {
    const d = new Date();
    return { date: formatBrandDate(d), time: d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' }) };
  };
  const [now, setNow] = useState(fmt);
  useEffect(() => {
    const id = window.setInterval(() => setNow(fmt()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

/** 도움말 아이콘 (인라인 SVG, 승인 SVG 파일은 수정하지 않음) */
export function HelpIcon({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <svg className={`help-icon ${className ?? ''}`} width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <circle cx="16" cy="16" r="13.5" fill="#dfe4f5" stroke="#514263" strokeWidth="2.5" />
      <path d="M7.5 12.5a9.5 9.5 0 0 1 17 0" fill="none" stroke="#ffffff" strokeWidth="2.2" strokeLinecap="round" opacity="0.9" />
      <path
        d="M11.6 12.4c0-2.6 2-4.3 4.5-4.3s4.4 1.6 4.4 3.9c0 1.9-1.1 2.8-2.4 3.6-1.1.7-1.6 1.2-1.6 2.5v.6"
        fill="none"
        stroke="#514263"
        strokeWidth="2.8"
        strokeLinecap="round"
      />
      <circle cx="16.5" cy="22.9" r="1.9" fill="#514263" />
    </svg>
  );
}

function DesktopIcon({ icon, label, onOpen }: { icon: string | JSX.Element; label: string; onOpen: () => void }) {
  return (
    <li>
      <button type="button" className="desk-icon" onClick={onOpen}>
        {typeof icon === 'string' ? (
          <img src={assetUrl(`assets/svg/desktop/${icon}.svg`)} alt="" aria-hidden="true" width={52} height={52} draggable={false} />
        ) : (
          icon
        )}
        <span>{label}</span>
      </button>
    </li>
  );
}

const HELP_STEPS: { title: string; body: string }[] = [
  { title: 'Pick a mode', body: 'Template places your 4 photos into a ready-made frame. Free Design gives you 3 minutes to arrange photos and stickers yourself.' },
  { title: 'Pick a format', body: 'Template: Classic, Wide or 2×2. Free Design: Narrow (600×1800) or Wide (1200×1800).' },
  { title: 'Pick a concept', body: 'Choose a concept frame, then press the start button (or double-click the card).' },
  { title: 'Shoot or upload', body: 'Camera takes 8 shots automatically with a countdown. Upload lets you choose 4 or more photos from your device.' },
  { title: 'Select 4 photos', body: 'In Template mode, the order you tap is the order in the frame. In Free Design, order does not matter.' },
  { title: 'Design & print', body: 'Template mode prints right away. Free Design opens the editor and prints when time runs out or you press Done.' },
  { title: 'Save', body: 'Download the PNG at full resolution. Camera sessions can also save a timelapse and a moving four-cut on supported browsers.' },
];

const HELP_FAQ: { q: string; a: string }[] = [
  {
    q: 'Are my photos uploaded anywhere?',
    a: 'No. Photos and videos are processed only in this browser\u2019s memory. Nothing is sent to or stored on a server, and everything is gone when you close the page.',
  },
  {
    q: 'The camera does not work.',
    a: 'Camera access requires an HTTPS address and your permission. If the camera is blocked or unavailable, use Upload instead.',
  },
  {
    q: 'I can\u2019t save a video.',
    a: 'Video export depends on browser support. Try the latest Chrome or Edge. Uploaded photos can be saved as a PNG only.',
  },
];

function Help({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <section className="win help-win" role="dialog" aria-modal="false" aria-labelledby="help-title" lang="en">
      <div className="win-titlebar">
        <HelpIcon size={18} />
        <h2 id="help-title" className="win-title">Help</h2>
        <div className="win-controls">
          <button ref={closeRef} type="button" className="win-btn" onClick={onClose} aria-label="Close help">
            <Icon name="close" size={18} />
          </button>
        </div>
      </div>
      <div className="win-body help-body">
        <header className="help-hero">
          <HelpIcon size={44} />
          <div>
            <p className="help-kicker">4U.exe Help</p>
            <h3>How to make your four-cut</h3>
          </div>
        </header>
        <ol className="help-steps">
          {HELP_STEPS.map((st) => (
            <li key={st.title}>
              <b>{st.title}</b>
              <span>{st.body}</span>
            </li>
          ))}
        </ol>
        <h3 className="help-subtitle">FAQ</h3>
        <div className="help-faq">
          {HELP_FAQ.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
        <div className="help-actions">
          <button type="button" className="btn btn-primary btn-md" onClick={onClose}>
            <span>Got it</span>
          </button>
        </div>
      </div>
    </section>
  );
}

/** onLaunch: 시작 단계에서만 App이 전달(바탕화면 촬영/업로드 아이콘). 없으면 아이콘은 창 복원 */
type Props = ShellProps & { onLaunch?(source: SourceKind): void };

export function Shell({ title, onClose, onLaunch, children }: Props) {
  const [minimized, setMinimized] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [help, setHelp] = useState(false);
  const [startOpen, setStartOpen] = useState(false);
  const clock = useClock();
  const closeHelp = useCallback(() => setHelp(false), []);
  const winRef = useRef<HTMLElement>(null);
  const startRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.title = title;
  }, [title]);

  useEffect(() => {
    if (!startOpen) return;
    const onDown = (e: PointerEvent) => {
      if (startRef.current && !startRef.current.contains(e.target as Node)) setStartOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setStartOpen(false);
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [startOpen]);

  const openApp = () => {
    setMinimized(false);
    setStartOpen(false);
    requestAnimationFrame(() => winRef.current?.focus());
  };
  const launch = (source: SourceKind) => {
    openApp();
    onLaunch?.(source);
  };
  const openHelp = () => {
    setHelp(true);
    setStartOpen(false);
  };
  const handleClose = () => {
    if (!onClose) return;
    if (window.confirm('처음 화면으로 돌아갈까요? 진행 중인 사진은 삭제됩니다.')) onClose();
  };

  const style = {
    // CSS 변수의 상대 url()은 사용하는 스타일시트(static/*.css) 기준으로 해석되므로 절대 URL로 넣는다
    '--wallpaper': `url("${absAssetUrl('assets/svg/desktop/wallpaper.svg')}")`,
    '--cursor': `url("${absAssetUrl('assets/svg/desktop/cursor.svg')}") 5 3, auto`,
  } as CSSProperties;

  return (
    <div className={`desk ${minimized ? 'is-minimized' : ''} ${maximized && !minimized ? 'is-maximized' : ''}`} style={style}>
      <ul className="desk-icons" aria-label="바탕화면">
        <DesktopIcon icon="camera" label="Camera" onOpen={() => launch('camera')} />
        <DesktopIcon icon="photos" label="Photos" onOpen={() => launch('upload')} />
        <DesktopIcon icon={<HelpIcon size={52} className="desk-help-icon" />} label="Help" onOpen={openHelp} />
      </ul>

      <main
        ref={winRef}
        tabIndex={-1}
        className={`win app-win ${maximized ? 'is-max' : ''}`}
        hidden={minimized}
        aria-labelledby="app-win-title"
      >
        <div className="win-titlebar" onDoubleClick={() => setMaximized((m) => !m)}>
          <img src={assetUrl('assets/svg/branding/favicon.svg')} alt="" aria-hidden="true" width={18} height={18} />
          <h1 id="app-win-title" className="win-title">{title}</h1>
          <div className="win-controls">
            <button type="button" className="win-btn" onClick={() => setMinimized(true)} aria-label="창 최소화">
              <Icon name="minimize" size={18} />
            </button>
            <button
              type="button"
              className="win-btn win-btn-max"
              onClick={() => setMaximized((m) => !m)}
              aria-label={maximized ? '창 원래 크기로' : '창 최대화'}
            >
              <Icon name={maximized ? 'restore' : 'maximize'} size={18} />
            </button>
            {onClose && (
              <button type="button" className="win-btn win-btn-close" onClick={handleClose} aria-label="닫고 처음으로">
                <Icon name="close" size={18} />
              </button>
            )}
          </div>
        </div>
        <div className="win-body app-body">{children}</div>
      </main>

      {help && <Help onClose={closeHelp} />}

      <footer className="taskbar">
        <div className="start-wrap" ref={startRef}>
          <button
            type="button"
            className="task-start"
            aria-haspopup="menu"
            aria-expanded={startOpen}
            onClick={() => setStartOpen((o) => !o)}
          >
            <img src={assetUrl('assets/svg/desktop/start.svg')} alt="" aria-hidden="true" width={24} height={24} />
            <span>시작</span>
          </button>
          {startOpen && (
            <div className="start-menu" role="menu">
              <button type="button" role="menuitem" onClick={openApp}>
                <img src={assetUrl('assets/svg/desktop/camera.svg')} alt="" aria-hidden="true" width={24} height={24} />
                4U.exe
              </button>
              <button type="button" role="menuitem" onClick={openHelp}>
                <HelpIcon size={24} />
                Help
              </button>
            </div>
          )}
        </div>
        <button
          type="button"
          className={`task-item ${minimized ? '' : 'is-active'}`}
          aria-pressed={!minimized}
          onClick={() => (minimized ? openApp() : setMinimized(true))}
        >
          <img src={assetUrl('assets/svg/branding/favicon.svg')} alt="" aria-hidden="true" width={18} height={18} />
          <span>4U.exe</span>
        </button>
        <span className="task-clock" aria-label={`현재 ${clock.date} ${clock.time}`}>
          <span className="task-clock-date">{clock.date}</span>
          <span className="task-clock-time">{clock.time}</span>
        </span>
      </footer>
    </div>
  );
}
