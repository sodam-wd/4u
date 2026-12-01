/**
 * Shell (ui 소유): 라벤더 Y2K 바탕화면 + 프로그램 아이콘 + 작업표시줄 + 열린 4U.exe 창.
 * 모든 단계를 감싼다. 모바일(<768px)은 창 최대화.
 * 최소화해도 children은 언마운트하지 않는다(카메라/편집 상태 유지).
 */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import type { ShellProps } from '../shared/contracts';
import type { SourceKind } from '../shared/types';
import { assetUrl } from '../shared/assets';
import { Icon } from './components';

/** 문서 기준 절대 URL (Pages 하위 경로 포함) */
function absAssetUrl(path: string): string {
  return new URL(assetUrl(path), document.baseURI).href;
}

function useClock(): string {
  const fmt = () => new Date().toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' });
  const [now, setNow] = useState(fmt);
  useEffect(() => {
    const id = window.setInterval(() => setNow(fmt()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

function DesktopIcon({ icon, label, onOpen }: { icon: string; label: string; onOpen: () => void }) {
  return (
    <li>
      <button type="button" className="desk-icon" onClick={onOpen}>
        <img src={assetUrl(`assets/svg/desktop/${icon}.svg`)} alt="" aria-hidden="true" width={52} height={52} draggable={false} />
        <span>{label}</span>
      </button>
    </li>
  );
}

function Readme({ onClose }: { onClose: () => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <section className="win readme-win" role="dialog" aria-modal="false" aria-labelledby="readme-title">
      <div className="win-titlebar">
        <img src={assetUrl('assets/svg/desktop/readme.svg')} alt="" aria-hidden="true" width={18} height={18} />
        <h2 id="readme-title" className="win-title">README.txt</h2>
        <div className="win-controls">
          <button ref={closeRef} type="button" className="win-btn" onClick={onClose} aria-label="README 닫기">
            <Icon name="close" size={18} />
          </button>
        </div>
      </div>
      <div className="win-body readme-body">
        <p><b>4U.exe — Four Moments For You</b></p>
        <ol>
          <li>촬영하기 또는 사진 업로드를 고릅니다.</li>
          <li>규격(Classic / Wide / 2×2)과 모드(템플릿 / 자유 디자인)를 정합니다.</li>
          <li>콘셉트를 고르고 8장을 자동 촬영하거나 사진 4장 이상을 업로드합니다.</li>
          <li>4장을 순서대로 고르면 네컷이 완성되고, 자유 디자인은 3분 동안 직접 꾸밉니다.</li>
          <li>인화가 끝나면 PNG를 저장합니다. 촬영본은 지원 브라우저에서 타임랩스와 움직이는 네컷도 저장할 수 있습니다.</li>
        </ol>
        <p>사진과 영상은 이 기기의 브라우저 메모리에서만 처리됩니다. 서버로 전송하거나 저장하지 않으며, 창을 닫으면 사라집니다.</p>
        <p>카메라는 HTTPS 주소에서만 동작합니다. 카메라를 쓸 수 없으면 사진 업로드를 이용해 주세요.</p>
      </div>
    </section>
  );
}

/** onLaunch: 시작 단계에서만 App이 전달(바탕화면 촬영/업로드 아이콘). 없으면 아이콘은 창 복원 */
type Props = ShellProps & { onLaunch?(source: SourceKind): void };

export function Shell({ title, onClose, onLaunch, children }: Props) {
  const [minimized, setMinimized] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [readme, setReadme] = useState(false);
  const [startOpen, setStartOpen] = useState(false);
  const clock = useClock();
  const closeReadme = useCallback(() => setReadme(false), []);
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
  const openReadme = () => {
    setReadme(true);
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
    <div className={`desk ${minimized ? 'is-minimized' : ''}`} style={style}>
      <ul className="desk-icons" aria-label="바탕화면">
        <DesktopIcon icon="camera" label="Camera" onOpen={() => launch('camera')} />
        <DesktopIcon icon="photos" label="Photos" onOpen={() => launch('upload')} />
        <DesktopIcon icon="readme" label="README.txt" onOpen={openReadme} />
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

      {readme && <Readme onClose={closeReadme} />}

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
              <button type="button" role="menuitem" onClick={openReadme}>
                <img src={assetUrl('assets/svg/desktop/readme.svg')} alt="" aria-hidden="true" width={24} height={24} />
                README.txt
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
        <span className="task-clock" aria-label={`현재 시각 ${clock}`}>{clock}</span>
      </footer>
    </div>
  );
}
