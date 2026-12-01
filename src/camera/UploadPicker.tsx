import { useEffect, useRef, useState } from 'react';
import type { UploadPickerProps } from '../shared/contracts';
import type { CapturedPhoto } from '../shared/types';
import { UPLOAD_LIMITS, countMessage } from './logic';
import { decodeUpload, releasePhotos } from './media';
import './camera.css';

interface Failure {
  name: string;
  reason: string;
}

export function UploadPicker({ onComplete, onCancel }: UploadPickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [photos, setPhotos] = useState<CapturedPhoto[]>([]);
  const [failures, setFailures] = useState<Failure[]>([]);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const photosRef = useRef<CapturedPhoto[]>([]);
  const handedOff = useRef(false);
  const alive = useRef(true);
  photosRef.current = photos;

  // 언마운트 시 넘기지 않은 사진 해제
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (!handedOff.current) releasePhotos(photosRef.current);
    };
  }, []);

  const addFiles = async (list: FileList | File[] | null) => {
    const files = list ? Array.from(list) : [];
    if (!files.length || busy) return;
    setBusy(true);
    const room = UPLOAD_LIMITS.maxCount - photosRef.current.length;
    const accepted = files.slice(0, Math.max(0, room));
    const fails: Failure[] = files
      .slice(accepted.length)
      .map((f) => ({ name: f.name, reason: `최대 ${UPLOAD_LIMITS.maxCount}장까지 올릴 수 있어요` }));
    const ok: CapturedPhoto[] = [];
    // 메모리 보호: 순차 디코딩
    for (let i = 0; i < accepted.length; i++) {
      const r = await decodeUpload(accepted[i], photosRef.current.length + i);
      if (r.ok) ok.push(r.photo);
      else fails.push({ name: r.name, reason: r.reason });
    }
    if (!alive.current) {
      releasePhotos(ok);
      return;
    }
    setPhotos((prev) => [...prev, ...ok]);
    setFailures(fails);
    setBusy(false);
    if (inputRef.current) inputRef.current.value = '';
  };

  const remove = (id: string) => {
    setPhotos((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target) releasePhotos([target]);
      return prev.filter((p) => p.id !== id);
    });
  };

  const msg = countMessage(photos.length);
  const canNext = !busy && msg === null;

  return (
    <div className="up">
      <div
        className={`up__drop${dragOver ? ' is-over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          void addFiles(e.dataTransfer.files);
        }}
      >
        <p className="up__lead">
          사진을 {UPLOAD_LIMITS.minCount}장 이상 골라 주세요. 다음 단계에서 네 장과 순서를 정해요.
        </p>
        <p className="up__sub">
          JPG·PNG·WEBP 등, 장당 최대 {Math.round(UPLOAD_LIMITS.maxBytes / 1024 / 1024)}MB. 사진은 이 기기에서만 처리되고 어디에도 전송되지 않아요.
        </p>
        <label className="cam__btn cam__btn--primary up__pick">
          {busy ? '불러오는 중…' : '사진 고르기'}
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            multiple
            disabled={busy}
            className="up__input"
            onChange={(e) => void addFiles(e.currentTarget.files)}
          />
        </label>
      </div>

      {failures.length > 0 && (
        <ul className="up__errors" role="alert">
          {failures.map((f, i) => (
            <li key={`${f.name}-${i}`}>
              <strong>{f.name}</strong>: {f.reason}
            </li>
          ))}
        </ul>
      )}

      {photos.length > 0 && (
        <ul className="up__grid" aria-label="올린 사진">
          {photos.map((p, i) => (
            <li key={p.id} className="up__item">
              <img src={p.url} alt={`올린 사진 ${i + 1}`} />
              <button type="button" className="up__remove" onClick={() => remove(p.id)} aria-label={`사진 ${i + 1} 삭제`}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="cam__bar">
        <span className="cam__count" aria-live="polite">
          {msg ?? `${photos.length}장 준비됨`}
        </span>
        <div className="cam__actions">
          <button type="button" className="cam__btn" onClick={onCancel}>
            취소
          </button>
          <button
            type="button"
            className="cam__btn cam__btn--primary"
            disabled={!canNext}
            onClick={() => {
              handedOff.current = true;
              onComplete(photos);
            }}
          >
            다음
          </button>
        </div>
      </div>
    </div>
  );
}
