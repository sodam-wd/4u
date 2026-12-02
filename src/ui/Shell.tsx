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

/** Help 아이콘: public/assets/svg/desktop/help.svg (다른 바탕화면 아이콘과 같은 스타일) */
export function HelpIcon({ size = 24, className }: { size?: number; className?: string }) {
  return (
    <img
      className={`help-icon ${className ?? ''}`}
      src={assetUrl('assets/svg/desktop/help.svg')}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      draggable={false}
    />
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
  { title: '모드 고르기', body: '템플릿은 정해진 프레임에 사진 4장을 바로 배치합니다. 자유 디자인은 3분 동안 사진과 스티커를 직접 꾸밉니다.' },
  { title: '규격 고르기', body: '템플릿: Classic, Wide, 2×2 중 선택. 자유 디자인: 좁은 규격(600×1800) 또는 넓은 규격(1200×1800).' },
  { title: '콘셉트 고르기', body: '원하는 콘셉트 프레임을 고르고 시작 버튼을 누르세요(카드를 더블클릭해도 됩니다).' },
  { title: '촬영 또는 업로드', body: '카메라는 카운트다운과 함께 자동으로 8장을 찍습니다. 업로드는 기기에서 사진을 4장 이상 고를 수 있습니다.' },
  { title: '사진 4장 고르기', body: '템플릿 모드에서는 누른 순서대로 프레임에 들어갑니다. 자유 디자인에서는 순서가 없습니다.' },
  { title: '꾸미기와 인화', body: '템플릿 모드는 바로 인화합니다. 자유 디자인은 편집 화면이 열리고, 시간이 끝나거나 완료를 누르면 인화합니다.' },
  { title: '저장하기', body: 'PNG를 원본 해상도로 저장합니다. 카메라로 찍었다면 지원 브라우저에서 타임랩스와 움직이는 네컷도 저장할 수 있습니다.' },
];

const HELP_FAQ: { q: string; a: string }[] = [
  {
    q: '사진이 어딘가에 업로드되나요?',
    a: '아니요. 사진과 영상은 이 브라우저 메모리에서만 처리됩니다. 서버로 전송하거나 저장하지 않으며, 페이지를 닫으면 모두 사라집니다.',
  },
  {
    q: '카메라가 작동하지 않아요.',
    a: '카메라는 HTTPS 주소와 사용 권한이 필요합니다. 카메라가 차단되었거나 없으면 업로드를 이용하세요.',
  },
  {
    q: '영상을 저장할 수 없어요.',
    a: '영상 저장은 브라우저 지원 여부에 따라 다릅니다. 최신 Chrome이나 Edge를 사용해 보세요. 업로드한 사진은 PNG로만 저장됩니다.',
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
    <section className="win help-win" role="dialog" aria-modal="false" aria-labelledby="help-title" lang="ko">
      <div className="win-titlebar">
        <HelpIcon size={18} />
        <h2 id="help-title" className="win-title">Help</h2>
        <div className="win-controls">
          <button ref={closeRef} type="button" className="win-btn" onClick={onClose} aria-label="도움말 닫기">
            <Icon name="close" size={18} />
          </button>
        </div>
      </div>
      <div className="win-body help-body">
        <header className="help-hero">
          <HelpIcon size={44} />
          <div>
            <p className="help-kicker">4U.exe 도움말</p>
            <h3>네컷 만드는 방법</h3>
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
        <h3 className="help-subtitle">자주 묻는 질문</h3>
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
            <span>확인</span>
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
        <DesktopIcon icon="help" label="Help" onOpen={openHelp} />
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
