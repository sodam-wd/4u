/**
 * 4U.exe 공통 계약 (Lead 소유). 변경은 Lead와 협의 후에만.
 * 좌표 규칙: 모든 x,y,w,h는 캔버스 픽셀, x/y는 박스 좌상단, rotation은 도(deg) 단위로 박스 중심 기준 회전.
 * z 오름차순으로 그린다(작을수록 뒤).
 */

// ───────────── 규격 / 모드 ─────────────
export type FormatId = 'classic' | 'wide' | 'grid';

export interface FormatSpec {
  id: FormatId;
  label: string;
  width: number;
  height: number;
}

/** D11 제안 기본값 */
export const FORMATS: Record<FormatId, FormatSpec> = {
  classic: { id: 'classic', label: 'Classic', width: 600, height: 1800 },
  wide: { id: 'wide', label: 'Wide', width: 1200, height: 1800 },
  grid: { id: 'grid', label: '2×2', width: 1200, height: 1800 },
};

export const FORMAT_ORDER: FormatId[] = ['classic', 'wide', 'grid'];

/** template = 고정 배치(편집 화면 생략), free = 180초 자유 디자인 */
export type ModeId = 'template' | 'free';

/** 사진 출처. upload는 영상 없음 */
export type SourceKind = 'camera' | 'upload';

// ───────────── 카탈로그 (public/content/catalog.json) ─────────────
export interface CatalogBackground {
  /** 우선 사용 이미지(보류 PNG일 수 있음). 로드 실패 시 fallbackSvg → fallbackColor */
  primary?: string;
  fallbackSvg?: string;
  fallbackColor?: string;
}

export interface CatalogSticker {
  id: string;
  /** public 기준 상대경로. 예: assets/svg/stickers/pixel-diary/heart.svg */
  path: string;
  /** true면 파일이 없을 수 있음(로드 실패 시 숨김) */
  optional: boolean;
}

/** 정규화 crop (0..1, 원본 이미지 기준) */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PhotoSlot {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  crop?: CropRect;
  flip?: boolean;
  z: number;
}

export interface Decoration {
  assetId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  z: number;
}

/** Pixel Diary처럼 코드로 그리는 창 테두리 스타일 */
export interface WindowStyle {
  kind: 'pixel-diary';
  titleBarColor?: string;
  borderColor?: string;
  shadowColor?: string;
  /** 각 사진 창 타이틀 라벨. 예: PIC_01.JPG */
  labels?: string[];
  /** 하단 브랜드 텍스트. 예: 4U.exe */
  footerText?: string;
  [extra: string]: unknown;
}

export interface Template {
  id: string;
  layoutId: FormatId;
  width: number;
  height: number;
  /** 정확히 4개 */
  photoSlots: PhotoSlot[];
  decorations: Decoration[];
  windowStyle?: WindowStyle;
}

export interface Collection {
  id: string;
  name: string;
  background: CatalogBackground;
  stickers: CatalogSticker[];
  templates: Template[];
}

export interface Settings {
  prepareSeconds: number;
  shotSeconds: number;
  shotCount: number;
  selectSeconds: number;
  designSeconds: number;
}

export interface Catalog {
  version: 1;
  collections: Collection[];
  characters: unknown[];
  collaborations: unknown[];
  settings: Settings;
}

/** D12 제안 기본값 */
export const DEFAULT_SETTINGS: Settings = {
  prepareSeconds: 5,
  shotSeconds: 10,
  shotCount: 8,
  selectSeconds: 60,
  designSeconds: 180,
};

// ───────────── 사진 ─────────────
export interface CapturedPhoto {
  id: string;
  /**
   * 결과 이미지. camera 촬영분은 프리뷰와 같은 좌우 미러 상태로 저장(TECH_SPEC: 프리뷰 미러와 결과 방향 일치).
   * 녹화 원본(RecordingResult.blob)은 비미러이며 video가 출력 시 mirror=true로 반전해 사진과 맞춘다.
   * upload는 EXIF 방향을 반영해 정규화한 원본 방향.
   */
  blob: Blob;
  /** URL.createObjectURL(blob). 해제는 App이 세션 종료 시 releasePhotos로 수행 */
  url: string;
  width: number;
  height: number;
  source: SourceKind;
  /** camera 전용: 0-based 촬영 순번 */
  shotIndex?: number;
  /** camera 전용: 녹화 시작(t0) 기준 셔터 시각(ms) */
  shutterAt?: number;
}

// ───────────── 녹화 handshake (camera ↔ video) ─────────────
/**
 * 순서: camera가 스트림 ready → await prepare(stream) → t0 = start() → 준비 카운트다운 →
 * 셔터마다 markShutter(shotIndex, performance.now() - t0) → 8컷 후 await stop() → camera가 스트림 해제.
 * video 실패(prepare=false, stop=null)여도 촬영은 계속한다(사진 우선).
 * 스트림 생명주기는 camera, recorder/URL/RAF 해제는 video.
 */
export interface RecordingSession {
  prepare(stream: MediaStream): Promise<boolean>;
  /** 녹화 시작. performance.now() 기준 t0 반환 */
  start(): number;
  markShutter(shotIndex: number, tMs: number): void;
  stop(): Promise<RecordingResult | null>;
  dispose(): void;
}

export interface RecordingResult {
  blob: Blob;
  mime: string;
  durationMs: number;
  /** shotIndex → 녹화 시작 기준 셔터 시각(ms) */
  shutterOffsets: number[];
  width: number;
  height: number;
}

export interface VideoOutput {
  blob: Blob;
  mime: string;
  /** 실제 Blob MIME 기준 확장자: 'mp4' | 'webm' */
  ext: string;
  durationMs: number;
}

export type ProgressFn = (ratio: number) => void;

// ───────────── Scene (editor/render 소유 구현, 타입은 공통) ─────────────
export interface SceneBackground {
  color: string;
  /** 배경 이미지 asset 경로(public 상대). 로드 실패 시 color만 */
  image?: string;
}

interface LayerBase {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  flip: boolean;
  z: number;
}

export interface PhotoLayer extends LayerBase {
  kind: 'photo';
  photoId: string;
  /** 정규화 crop. 없으면 슬롯 비율에 맞춘 cover crop */
  crop?: CropRect;
  /** Pixel Diary 창 라벨 등 (선택) */
  label?: string;
}

export interface StickerLayer extends LayerBase {
  kind: 'sticker';
  assetId: string;
  /** public 상대경로 */
  path: string;
}

export type Layer = PhotoLayer | StickerLayer;

/** 프레임 브랜딩(로고/이름 + 날짜). renderScene이 그리며, 위치/스타일은 editor/render 소유 */
export interface SceneBrand {
  /** 예: '4U.exe' */
  name: string;
  /** 표시용 날짜 문자열. 예: '2026.12.01' */
  date: string;
  /** 선택: 브랜드 블록 중심 좌표(scene px)와 이름 글자 크기. 없으면 renderScene이 기본 규칙으로 계산 */
  x?: number;
  y?: number;
  size?: number;
}

export interface Scene {
  width: number;
  height: number;
  background: SceneBackground;
  windowStyle?: WindowStyle;
  /** 없으면 브랜딩 생략 */
  brand?: SceneBrand;
  layers: Layer[];
}

/** 브랜드 날짜 표기 YYYY.MM.DD (로컬 시간) */
export function formatBrandDate(d: Date = new Date()): string {
  const p = (v: number) => String(v).padStart(2, '0');
  return `${d.getFullYear()}.${p(d.getMonth() + 1)}.${p(d.getDate())}`;
}

export const BRAND_NAME = '4U.exe';

/**
 * renderScene 입력 미디어. 없는 키는 그리지 않는다(누락 장식 숨김).
 * photos: photoId → 이미지 또는 (움직이는 네컷) 현재 프레임의 video 요소
 * assets: 스티커 path → 로드된 이미지
 */
export interface MediaMap {
  background?: CanvasImageSource;
  photos: Record<string, CanvasImageSource>;
  assets: Record<string, CanvasImageSource>;
}
