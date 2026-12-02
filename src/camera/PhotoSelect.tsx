import { useEffect, useRef, useState } from 'react';
import type { PhotoSelectProps } from '../shared/contracts';
import { SELECT_COUNT, autoFillSelection, displaySeconds, resolveSelection, toggleSelection } from './logic';
import './camera.css';

export function PhotoSelect({ photos, timeLimitSeconds, ordered = true, onComplete, onBack }: PhotoSelectProps) {
  const [selected, setSelected] = useState<string[]>([]);
  const [remainingMs, setRemainingMs] = useState<number | null>(
    timeLimitSeconds == null ? null : timeLimitSeconds * 1000,
  );
  const selectedRef = useRef<string[]>(selected);
  selectedRef.current = selected;
  const done = useRef(false);
  const cb = useRef({ onComplete, photos, ordered });
  cb.current = { onComplete, photos, ordered };

  /** 완료/타임아웃 원자 처리: 단 한 번만 onComplete */
  const complete = (ids: string[]) => {
    if (done.current) return;
    const { photos: all, ordered: keepOrder } = cb.current;
    const resolved = resolveSelection(all, ids);
    /** 자유 디자인(순서 무의미): 화면(촬영) 순서로 정렬해 결정적 결과 */
    const chosen = keepOrder ? resolved : [...resolved].sort((a, b) => all.indexOf(a) - all.indexOf(b));
    if (chosen.length !== SELECT_COUNT) return;
    done.current = true;
    cb.current.onComplete(chosen);
  };
  const completeRef = useRef(complete);
  completeRef.current = complete;

  useEffect(() => {
    if (timeLimitSeconds == null) return;
    const deadline = performance.now() + timeLimitSeconds * 1000;
    const tick = () => {
      const left = deadline - performance.now();
      setRemainingMs(Math.max(0, left));
      if (left <= 0) {
        clearInterval(id);
        completeRef.current(autoFillSelection(cb.current.photos, selectedRef.current));
      }
    };
    const id = setInterval(tick, 200);
    return () => clearInterval(id);
  }, [timeLimitSeconds]);

  const toggle = (id: string) => {
    if (done.current) return;
    setSelected((prev) => toggleSelection(prev, id));
  };

  const secs = remainingMs == null ? null : displaySeconds(remainingMs);
  const full = selected.length === SELECT_COUNT;

  return (
    <div className="sel">
      <div className="sel__head">
        <p className="sel__lead">
          {ordered
            ? `마음에 드는 사진 ${SELECT_COUNT}장을 순서대로 눌러 주세요. 다시 누르면 선택이 풀려요.`
            : `마음에 드는 사진 ${SELECT_COUNT}장을 골라 주세요. 다시 누르면 선택이 풀려요.`}
        </p>
        {secs != null && (
          <span className={`sel__timer${secs <= 10 ? ' is-low' : ''}`} role="timer" aria-label={`남은 시간 ${secs}초`}>
            {secs}s
          </span>
        )}
      </div>
      {secs != null && (
        <p className="sel__sub">
          {ordered
            ? '시간이 끝나면 남은 자리는 촬영 순서대로 자동으로 채워져요.'
            : `시간이 끝나면 ${SELECT_COUNT}장이 되도록 자동으로 채워져요.`}
        </p>
      )}

      <ul className="sel__grid">
        {photos.map((p, i) => {
          const order = selected.indexOf(p.id);
          const on = order >= 0;
          const disabled = !on && full;
          return (
            <li key={p.id}>
              <button
                type="button"
                className={`sel__item${on ? ' is-on' : ''}`}
                aria-pressed={on}
                aria-label={`사진 ${i + 1}${on ? (ordered ? `, ${order + 1}번째 선택됨` : ', 선택됨') : ''}`}
                disabled={disabled}
                onClick={() => toggle(p.id)}
              >
                <img src={p.url} alt="" draggable={false} />
                {on &&
                  (ordered ? (
                    <span className="sel__badge">{order + 1}</span>
                  ) : (
                    <span className="sel__badge sel__badge--check" aria-hidden="true">
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 12.5l4.5 4.5L19 7.5" />
                      </svg>
                    </span>
                  ))}
              </button>
            </li>
          );
        })}
      </ul>

      <div className="cam__bar">
        <span className="cam__count" aria-live="polite">
          {selected.length} / {SELECT_COUNT}
        </span>
        <div className="cam__actions">
          {onBack && (
            <button type="button" className="cam__btn" onClick={onBack}>
              뒤로
            </button>
          )}
          <button type="button" className="cam__btn" onClick={() => setSelected([])} disabled={!selected.length}>
            다시 고르기
          </button>
          <button
            type="button"
            className="cam__btn cam__btn--primary"
            disabled={!full}
            onClick={() => complete(selectedRef.current)}
          >
            완료
          </button>
        </div>
      </div>
    </div>
  );
}
