/** 공통 UI 조각 (ui 소유) */
import { forwardRef, useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { assetUrl, loadImages, versionedAssetUrl } from '../shared/assets';

export type UiIconName =
  | 'auto-align' | 'back' | 'camera' | 'check' | 'close' | 'crop' | 'delete' | 'download' | 'duplicate' | 'flip'
  | 'layer-back' | 'layer-front' | 'maximize' | 'minimize' | 'mute' | 'next' | 'photos' | 'printer' | 'readme'
  | 'redo' | 'resize' | 'restore' | 'rotate' | 'settings' | 'sound' | 'start' | 'timer' | 'undo' | 'upload' | 'video';

/** 승인 SVG 아이콘(장식용: alt 빈 값). 버튼 라벨은 텍스트/aria-label로 제공 */
export function Icon({ name, size = 22, className }: { name: UiIconName; size?: number; className?: string }) {
  return (
    <img
      className={`ui-icon ${className ?? ''}`}
      src={assetUrl(`assets/svg/ui/${name}.svg`)}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}

type Variant = 'primary' | 'chrome' | 'ghost';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { icon?: UiIconName; variant?: Variant; size?: 'md' | 'lg' };

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { icon, variant = 'chrome', size = 'md', children, className, ...rest },
  ref,
) {
  return (
    <button ref={ref} type="button" className={`btn btn-${variant} btn-${size} ${className ?? ''}`} {...rest}>
      {icon && <Icon name={icon} size={size === 'lg' ? 28 : 20} />}
      {children && <span>{children}</span>}
    </button>
  );
});

/** 다운로드 링크(실제 a[download]) */
export function DownloadLink({ href, filename, children }: { href: string; filename: string; children: ReactNode }) {
  return (
    <a className="btn btn-primary btn-md" href={href} download={filename}>
      <Icon name="download" size={20} />
      <span>{children}</span>
    </a>
  );
}

export function ProgressBar({ value, label }: { value: number; label: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, value)) * 100);
  return (
    <div className="progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
      <div className="progress-fill" style={{ width: `${pct}%` }} />
      <span className="progress-text">{pct}%</span>
    </div>
  );
}

export function LoadingPanel({ label }: { label: string }) {
  return (
    <div className="screen screen-center loading" role="status" aria-live="polite">
      <div className="loading-blocks" aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
      </div>
      <p>{label}</p>
    </div>
  );
}

/** 화면 상단 머리글 (뒤로 + 제목 + 단계 설명) */
export function ScreenHeader({ title, desc, onBack }: { title: string; desc?: string; onBack?: () => void }) {
  return (
    <header className="screen-header">
      {onBack && (
        <Button icon="back" variant="ghost" onClick={onBack} aria-label="이전 단계로">
          이전
        </Button>
      )}
      <div className="screen-header-text">
        <h2>{title}</h2>
        {desc && <p>{desc}</p>}
      </div>
    </header>
  );
}

/**
 * 여러 정적 이미지 로드 → 성공한 경로 집합. 실패(보류 PNG 미존재 등)는 조용히 제외.
 * 새 파일이 같은 경로에 배포되면 코드 수정 없이 표시된다.
 */
export function useLoadedPaths(paths: (string | undefined)[]): Set<string> | null {
  const key = paths.filter(Boolean).join('|');
  const [state, setState] = useState<{ key: string; set: Set<string> } | null>(null);
  useEffect(() => {
    let alive = true;
    const list = key ? key.split('|') : [];
    loadImages(list).then((map) => {
      if (alive) setState({ key, set: new Set(Object.keys(map)) });
    });
    return () => {
      alive = false;
    };
  }, [key]);
  return state && state.key === key ? state.set : null;
}

export { versionedAssetUrl };
