/**
 * 모듈 간 공개 인터페이스 (Lead 소유). App은 아래 계약만 사용한다.
 * 각 담당자는 자기 폴더의 index.ts(x)에서 아래 이름/시그니처를 그대로 export 해야 한다.
 */
import type {
  CapturedPhoto,
  Catalog,
  Collection,
  FormatId,
  FormatSpec,
  MediaMap,
  ModeId,
  ProgressFn,
  RecordingResult,
  RecordingSession,
  Scene,
  Settings,
  SourceKind,
  Template,
  VideoOutput,
} from './types';

// ───────── camera (src/camera/index.ts) ─────────
export interface CameraCaptureProps {
  settings: Settings;
  /** video가 만든 세션. null이면 녹화 없이 촬영 */
  recording: RecordingSession | null;
  onComplete(result: { photos: CapturedPhoto[]; recording: RecordingResult | null }): void;
  /** 권한 거부/카메라 없음/비HTTPS → 업로드 대안 */
  onFallbackToUpload(reason: string): void;
  onCancel(): void;
}
export interface UploadPickerProps {
  /** 4장 이상 */
  onComplete(photos: CapturedPhoto[]): void;
  onCancel(): void;
}
export interface PhotoSelectProps {
  photos: CapturedPhoto[];
  /** camera 촬영분이면 selectSeconds 타이머 적용, upload면 null(무제한) */
  timeLimitSeconds: number | null;
  /** true(기본, 템플릿 모드)=선택 순번 표시·순서대로 배치. false(자유 디자인)=순번 없이 체크만, 순서 무의미 */
  ordered?: boolean;
  /** 정확히 4장 (ordered면 선택 순서대로) */
  onComplete(selected: CapturedPhoto[]): void;
  onBack?(): void;
}
// export function CameraCapture(p: CameraCaptureProps): JSX.Element
// export function UploadPicker(p: UploadPickerProps): JSX.Element
// export function PhotoSelect(p: PhotoSelectProps): JSX.Element
// export function releasePhotos(photos: CapturedPhoto[]): void   // object URL 해제

// ───────── editor/render (src/editor/index.ts, src/render/index.ts) ─────────
export interface FreeEditorProps {
  collection: Collection;
  format: FormatSpec;
  /** 선택한 4장(순서 무관). 사진은 원본 비율로 배치하고 자르기/자유 조정 가능 */
  photos: CapturedPhoto[];
  designSeconds: number;
  /** 타이머 종료 또는 완료 클릭(원자 처리) 시 단 한 번 호출 */
  onComplete(scene: Scene): void;
}
// render:
// export function renderScene(ctx: CanvasRenderingContext2D, scene: Scene, media: MediaMap, time?: number): void
// export function loadSceneMedia(scene: Scene, photos: CapturedPhoto[]): Promise<MediaMap>
// export function exportPng(scene: Scene, media: MediaMap): Promise<Blob>      // scene.width×height 원본 해상도
// editor:
// export function composeTemplateScene(collection: Collection, template: Template, photos: CapturedPhoto[]): Scene
// export function FreeEditor(p: FreeEditorProps): JSX.Element

// ───────── video (src/video/index.ts) ─────────
// export function isVideoSupported(): boolean
// export function createRecordingSession(): RecordingSession
// export function makeTimelapse(rec: RecordingResult, opts: { speed: number; onProgress?: ProgressFn }): Promise<VideoOutput>
// export function makeMovingFourCut(rec: RecordingResult, scene: Scene, photos: CapturedPhoto[], opts: { onProgress?: ProgressFn }): Promise<VideoOutput>

// ───────── ui (src/screens/index.ts, src/ui/index.ts) ─────────
export interface ShellProps {
  /** 현재 단계 제목(창 타이틀바) */
  title: string;
  onClose?(): void;
  /** 바탕화면 아이콘(Camera/Photos)으로 시작. 시작 단계에서만 전달 */
  onLaunch?(source: SourceKind): void;
  children: React.ReactNode;
}
export interface DesktopScreenProps {
  onStart(source: SourceKind): void;
}
export interface FormatScreenProps {
  /** 모드 선택 이후에 표시. template=Classic/Wide/2×2 3종, free=좁은(classic 600×1800)/넓은(wide 1200×1800) 2종 */
  mode: ModeId;
  onSelect(format: FormatId): void;
  onBack(): void;
}
export interface ModeScreenProps {
  onSelect(mode: ModeId): void;
  onBack(): void;
}
export interface ConceptScreenProps {
  catalog: Catalog;
  format: FormatSpec;
  mode: ModeId;
  /** template 모드면 template 필수, free 모드면 template은 해당 규격 기본(자동 정렬용) */
  onSelect(collection: Collection, template: Template): void;
  onBack(): void;
}
export interface PrintScreenProps {
  /** 합성 PNG 미리보기 URL */
  previewUrl: string;
  onDone(): void;
}
export interface SaveScreenProps {
  png: Blob;
  previewUrl: string;
  source: SourceKind;
  /** camera 촬영 + 녹화 성공 + 브라우저 지원 시에만 제공. 없으면 영상 버튼 숨김 */
  makeTimelapse?: (onProgress: ProgressFn) => Promise<VideoOutput>;
  makeMovingFourCut?: (onProgress: ProgressFn) => Promise<VideoOutput>;
  onRestart(): void;
}
export interface FatalErrorProps {
  message: string;
  onRetry(): void;
}
// screens: DesktopScreen, FormatScreen, ModeScreen, ConceptScreen, PrintScreen, SaveScreen, FatalError
// ui: Shell (라벤더 바탕화면+아이콘+작업표시줄+열린 4U.exe 창 프레임; 모든 단계를 감쌈. DesktopScreen은 시작 단계의 창 내용=촬영/업로드 CTA), LoadingPanel

export type { MediaMap, ProgressFn, Template };
