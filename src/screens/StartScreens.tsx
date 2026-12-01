/** 시작 / 규격 / 모드 / 오류 화면 (ui 소유) */
import type { DesktopScreenProps, FatalErrorProps, FormatScreenProps, ModeScreenProps } from '../shared/contracts';
import { FORMAT_ORDER, FORMATS, type FormatId } from '../shared/types';
import { assetUrl } from '../shared/assets';
import { Button, Icon, ScreenHeader } from '../ui';

export function DesktopScreen({ onStart }: DesktopScreenProps) {
  const cameraReady = typeof window !== 'undefined' && window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;
  return (
    <div className="screen screen-center desktop-screen">
      <img className="brand-logo" src={assetUrl('assets/svg/branding/logo.svg')} alt="4U.exe — Four Moments For You" width={320} height={120} />
      <p className="lead-text">찍고, 고르고, 꾸미는 우리만의 네컷.</p>
      <div className="cta-row">
        <Button variant="primary" size="lg" icon="camera" onClick={() => onStart('camera')}>
          촬영하기
        </Button>
        <Button variant="chrome" size="lg" icon="upload" onClick={() => onStart('upload')}>
          사진 업로드
        </Button>
      </div>
      {!cameraReady && (
        <p className="note" role="note">
          이 환경에서는 카메라를 쓸 수 없을 수 있어요(HTTPS 필요). 촬영이 안 되면 사진 업로드로 진행할 수 있어요.
        </p>
      )}
      <p className="fine-print">사진은 서버로 전송되지 않고, 이 브라우저 안에서만 처리돼요.</p>
    </div>
  );
}

/** 규격 미니 도식 */
function FormatGlyph({ id }: { id: FormatId }) {
  const f = FORMATS[id];
  const W = f.width / 10;
  const H = f.height / 10;
  const cells =
    id === 'grid'
      ? [0, 1, 2, 3].map((i) => ({ x: 8 + (i % 2) * 54, y: 10 + Math.floor(i / 2) * 78, w: 48, h: 72 }))
      : [0, 1, 2, 3].map((i) => ({ x: 6, y: 8 + i * 40, w: W - 12, h: 34 }));
  return (
    <svg className="format-glyph" viewBox={`0 0 ${W} ${H}`} aria-hidden="true">
      <rect width={W} height={H} rx={4} fill="#fffaf2" stroke="#76668f" strokeWidth={2} />
      {cells.map((c, i) => (
        <rect key={i} x={c.x} y={c.y} width={c.w} height={c.h} rx={2} fill={['#efb8d7', '#b2d5c6', '#bcb2e0', '#f5e5a1'][i]} />
      ))}
    </svg>
  );
}

const FORMAT_DESC: Record<FormatId, string> = {
  classic: '세로로 긴 클래식 네컷',
  wide: '넓은 가로 사진 네 장',
  grid: '2×2 바둑판 배치',
};

export function FormatScreen({ onSelect, onBack }: FormatScreenProps) {
  return (
    <div className="screen">
      <ScreenHeader title="규격 선택" desc="인화할 네컷 모양을 골라 주세요." onBack={onBack} />
      <div className="choice-grid choice-3">
        {FORMAT_ORDER.map((id) => {
          const f = FORMATS[id];
          return (
            <button key={id} type="button" className="choice-card" onClick={() => onSelect(id)}>
              <FormatGlyph id={id} />
              <span className="choice-title">{f.label}</span>
              <span className="choice-desc">{FORMAT_DESC[id]}</span>
              <span className="choice-meta">
                {f.width}×{f.height}px
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function ModeScreen({ onSelect, onBack }: ModeScreenProps) {
  return (
    <div className="screen">
      <ScreenHeader title="모드 선택" desc="정해진 프레임으로 바로 완성하거나, 3분 동안 직접 꾸며 보세요." onBack={onBack} />
      <div className="choice-grid choice-2">
        <button type="button" className="choice-card" onClick={() => onSelect('template')}>
          <Icon name="photos" size={56} className="choice-icon" />
          <span className="choice-title">템플릿</span>
          <span className="choice-desc">콘셉트 프레임에 사진 4장이 자동으로 배치돼요. 꾸미기 없이 바로 인화합니다.</span>
        </button>
        <button type="button" className="choice-card" onClick={() => onSelect('free')}>
          <Icon name="timer" size={56} className="choice-icon" />
          <span className="choice-title">자유 디자인</span>
          <span className="choice-desc">빈 콘셉트 배경에서 사진과 장식을 직접 배치해요. 제한 시간은 03:00입니다.</span>
        </button>
      </div>
    </div>
  );
}

export function FatalError({ message, onRetry }: FatalErrorProps) {
  return (
    <div className="screen screen-center" role="alert">
      <div className="error-box">
        <Icon name="close" size={40} />
        <h2>문제가 생겼어요</h2>
        <p className="error-msg">{message}</p>
        <Button variant="primary" icon="redo" onClick={onRetry}>
          다시 시도
        </Button>
      </div>
    </div>
  );
}
