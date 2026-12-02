/** 콘셉트/템플릿 선택 (ui 소유). 16개 컬렉션, 현재 규격의 템플릿 미리보기. */
import { useState, type CSSProperties } from 'react';
import type { ConceptScreenProps } from '../shared/contracts';
import type { Collection } from '../shared/types';
import { Button, ScreenHeader, TemplatePreview, templateFor, useAvailableStickerCount } from '../ui';

function StickerInfo({ collection }: { collection: Collection }) {
  const count = useAvailableStickerCount(collection);
  if (collection.stickers.length === 0) return <span>단색 배경과 사진만 사용해요.</span>;
  if (count === null) return <span>장식을 확인하는 중…</span>;
  if (count === 0) return <span>사용할 수 있는 장식이 아직 없어요. 배경과 사진으로 꾸며요.</span>;
  return <span>장식 {count}종을 쓸 수 있어요.</span>;
}

export function ConceptScreen({ catalog, format, mode, onSelect, onBack }: ConceptScreenProps) {
  const usable = catalog.collections.filter((c) => c.templates.length > 0);
  const [selectedId, setSelectedId] = useState<string>(usable[0]?.id ?? '');
  const concepts = usable.filter((c) => !c.id.startsWith('basic-'));
  const basics = usable.filter((c) => c.id.startsWith('basic-'));
  const selected = usable.find((c) => c.id === selectedId) ?? usable[0];
  const variant = mode === 'template' ? 'template' : 'background';
  // 자유 디자인은 규격을 좁은/넓은으로 부른다(FormatScreen과 동일)
  const formatLabel = mode === 'free' ? (format.id === 'classic' ? '좁은' : format.id === 'wide' ? '넓은' : format.label) : format.label;
  const arStyle = { '--ar': String(format.width / format.height) } as CSSProperties;

  const card = (c: Collection) => (
    <li key={c.id}>
      <button
        type="button"
        className={`concept-card ${c.id === selected?.id ? 'is-selected' : ''}`}
        aria-pressed={c.id === selected?.id}
        onClick={() => setSelectedId(c.id)}
        onDoubleClick={() => onSelect(c, templateFor(c, format.id))}
      >
        <span className="concept-thumb" style={arStyle}>
          <TemplatePreview collection={c} template={templateFor(c, format.id)} variant={variant} />
        </span>
        <span className="concept-name">{c.name}</span>
      </button>
    </li>
  );

  return (
    <div className="screen concept-screen">
      <ScreenHeader
        title="콘셉트 선택"
        desc={`${formatLabel} · ${mode === 'template' ? '템플릿' : '자유 디자인'} — 마음에 드는 콘셉트를 골라 주세요.`}
        onBack={onBack}
      />
      <div className="concept-layout">
        <div className="concept-lists">
          <h3 className="list-title">콘셉트</h3>
          <ul className="concept-grid">{concepts.map(card)}</ul>
          {basics.length > 0 && (
            <>
              <h3 className="list-title">Basic</h3>
              <ul className="concept-grid concept-grid-basic">{basics.map(card)}</ul>
            </>
          )}
        </div>
        {selected && (
          <aside className="concept-detail" aria-live="polite">
            <div className="concept-big" style={arStyle}>
              <TemplatePreview collection={selected} template={templateFor(selected, format.id)} variant={variant} />
            </div>
            <div className="concept-detail-text">
              <h3>{selected.name}</h3>
              <p>
                {mode === 'template' ? '사진 4장이 이 프레임에 자동으로 배치돼요.' : '빈 배경에서 시작해 사진과 장식을 직접 배치해요.'}
              </p>
              {mode === 'free' && (
                <p className="choice-meta">
                  <StickerInfo collection={selected} />
                </p>
              )}
              <Button variant="primary" size="lg" icon="next" onClick={() => onSelect(selected, templateFor(selected, format.id))}>
                이 콘셉트로 시작
              </Button>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
