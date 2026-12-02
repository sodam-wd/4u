/** 화면 흐름 상태기계 (Lead 소유). 화면/컴포넌트 구현은 각 담당 모듈. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { loadCatalog } from './shared/catalog';
import {
  FORMATS,
  type CapturedPhoto,
  type Catalog,
  type Collection,
  type FormatId,
  type ModeId,
  type RecordingResult,
  type RecordingSession,
  type Scene,
  type SourceKind,
  type Template,
} from './shared/types';
import { CameraCapture, PhotoSelect, UploadPicker, releasePhotos } from './camera';
import { FreeEditor, composeTemplateScene } from './editor';
import { exportPng, loadSceneMedia } from './render';
import { createRecordingSession, isVideoSupported, makeMovingFourCut, makeTimelapse } from './video';
import {
  ConceptScreen,
  DesktopScreen,
  FatalError,
  FormatScreen,
  ModeScreen,
  PrintScreen,
  SaveScreen,
} from './screens';
import { LoadingPanel, Shell } from './ui';

type Step =
  | 'desktop'
  | 'format'
  | 'mode'
  | 'concept'
  | 'capture'
  | 'upload'
  | 'select'
  | 'edit'
  | 'compose'
  | 'print'
  | 'save';

const TITLES: Record<Step, string> = {
  desktop: '4U.exe',
  format: '4U.exe — 규격 선택',
  mode: '4U.exe — 모드 선택',
  concept: '4U.exe — 콘셉트 선택',
  capture: '4U.exe — 촬영',
  upload: '4U.exe — 사진 업로드',
  select: '4U.exe — 사진 선택',
  edit: '4U.exe — 자유 디자인',
  compose: '4U.exe — 합성 중',
  print: '4U.exe — 인화 중',
  save: '4U.exe — 저장',
};

export default function App() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [fatal, setFatal] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('desktop');
  const [source, setSource] = useState<SourceKind>('camera');
  const [formatId, setFormatId] = useState<FormatId>('classic');
  const [mode, setMode] = useState<ModeId>('template');
  const [collection, setCollection] = useState<Collection | null>(null);
  const [template, setTemplate] = useState<Template | null>(null);
  const [photos, setPhotos] = useState<CapturedPhoto[]>([]);
  const [selected, setSelected] = useState<CapturedPhoto[]>([]);
  const [recordingResult, setRecordingResult] = useState<RecordingResult | null>(null);
  const [scene, setScene] = useState<Scene | null>(null);
  const [png, setPng] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const recordingRef = useRef<RecordingSession | null>(null);

  const loadAll = useCallback(() => {
    setFatal(null);
    loadCatalog()
      .then(setCatalog)
      .catch((e: unknown) => setFatal(e instanceof Error ? e.message : String(e)));
  }, []);

  useEffect(loadAll, [loadAll]);

  /** 세션 종료: 사진/영상/URL 메모리 해제 */
  const resetSession = useCallback(() => {
    recordingRef.current?.dispose();
    recordingRef.current = null;
    setPhotos((prev) => {
      releasePhotos(prev);
      return [];
    });
    setSelected([]);
    setRecordingResult(null);
    setScene(null);
    setPng(null);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return '';
    });
    setCollection(null);
    setTemplate(null);
    setStep('desktop');
  }, []);

  useEffect(() => () => recordingRef.current?.dispose(), []);

  const goCapture = useCallback(() => {
    if (source === 'camera') {
      recordingRef.current?.dispose();
      recordingRef.current = isVideoSupported() ? createRecordingSession() : null;
      setStep('capture');
    } else {
      setStep('upload');
    }
  }, [source]);

  const finishScene = useCallback(async (s: Scene, chosen: CapturedPhoto[]) => {
    setScene(s);
    setStep('compose');
    try {
      const media = await loadSceneMedia(s, chosen);
      const blob = await exportPng(s, media);
      setPng(blob);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(blob);
      });
      setStep('print');
    } catch (e) {
      setFatal(`합성에 실패했습니다: ${e instanceof Error ? e.message : String(e)}`);
    }
  }, []);

  const onSelected = useCallback(
    (chosen: CapturedPhoto[]) => {
      setSelected(chosen);
      if (!collection || !template) return;
      if (mode === 'template') {
        void finishScene(composeTemplateScene(collection, template, chosen), chosen);
      } else {
        setStep('edit');
      }
    },
    [collection, template, mode, finishScene],
  );

  if (fatal) {
    return (
      <Shell title="4U.exe — 오류" onClose={resetSession}>
        <FatalError message={fatal} onRetry={() => (catalog ? (setFatal(null), resetSession()) : loadAll())} />
      </Shell>
    );
  }
  if (!catalog) {
    return (
      <Shell title="4U.exe">
        <LoadingPanel label="불러오는 중…" />
      </Shell>
    );
  }

  const format = FORMATS[formatId];
  const rec = recordingResult;
  const canVideo = source === 'camera' && !!rec && isVideoSupported();

  let body: React.ReactNode = null;
  switch (step) {
    case 'desktop':
      body = (
        <DesktopScreen
          onStart={(s) => {
            setSource(s);
            setStep('mode');
          }}
        />
      );
      break;
    case 'format':
      body = (
        <FormatScreen
          mode={mode}
          onSelect={(f) => {
            setFormatId(f);
            setStep('concept');
          }}
          onBack={() => setStep('mode')}
        />
      );
      break;
    case 'mode':
      body = (
        <ModeScreen
          onSelect={(m) => {
            setMode(m);
            setStep('format');
          }}
          onBack={() => setStep('desktop')}
        />
      );
      break;
    case 'concept':
      body = (
        <ConceptScreen
          catalog={catalog}
          format={format}
          mode={mode}
          onSelect={(c, t) => {
            setCollection(c);
            setTemplate(t);
            goCapture();
          }}
          onBack={() => setStep('format')}
        />
      );
      break;
    case 'capture':
      body = (
        <CameraCapture
          settings={catalog.settings}
          recording={recordingRef.current}
          onComplete={({ photos: shot, recording }) => {
            setPhotos(shot);
            setRecordingResult(recording);
            setStep('select');
          }}
          onFallbackToUpload={() => {
            recordingRef.current?.dispose();
            recordingRef.current = null;
            setSource('upload');
            setStep('upload');
          }}
          onCancel={resetSession}
        />
      );
      break;
    case 'upload':
      body = (
        <UploadPicker
          onComplete={(up) => {
            setPhotos(up);
            setStep('select');
          }}
          onCancel={resetSession}
        />
      );
      break;
    case 'select':
      body = (
        <PhotoSelect
          photos={photos}
          timeLimitSeconds={source === 'camera' ? catalog.settings.selectSeconds : null}
          ordered={mode === 'template'}
          onComplete={onSelected}
          onBack={
            source === 'upload'
              ? () => {
                  setPhotos((prev) => {
                    releasePhotos(prev);
                    return [];
                  });
                  setStep('upload');
                }
              : undefined
          }
        />
      );
      break;
    case 'edit':
      body = collection && (
        <FreeEditor
          collection={collection}
          format={format}
          photos={selected}
          designSeconds={catalog.settings.designSeconds}
          onComplete={(s) => void finishScene(s, selected)}
        />
      );
      break;
    case 'compose':
      body = <LoadingPanel label="네컷을 합성하는 중…" />;
      break;
    case 'print':
      body = <PrintScreen previewUrl={previewUrl} onDone={() => setStep('save')} />;
      break;
    case 'save':
      body = png && (
        <SaveScreen
          png={png}
          previewUrl={previewUrl}
          source={source}
          makeTimelapse={canVideo && rec ? (p) => makeTimelapse(rec, { speed: 4, onProgress: p }) : undefined}
          makeMovingFourCut={
            canVideo && rec && scene ? (p) => makeMovingFourCut(rec, scene, selected, { onProgress: p }) : undefined
          }
          onRestart={resetSession}
        />
      );
      break;
  }

  return (
    <Shell
      title={TITLES[step]}
      onClose={step === 'desktop' ? undefined : resetSession}
      onLaunch={
        step === 'desktop'
          ? (s) => {
              setSource(s);
              setStep('mode');
            }
          : undefined
      }
    >
      {body}
    </Shell>
  );
}
