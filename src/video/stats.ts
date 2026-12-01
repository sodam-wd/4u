/**
 * QA 측정용: 마지막 영상 생성 결과(실제 인코딩 Blob을 디코드해 잰 길이 포함).
 * 브라우저 콘솔에서 window.__4uVideoStats 로 확인 가능. 사용자 데이터(영상 자체)는 담지 않는다.
 */
export interface VideoStats {
  kind: 'timelapse' | 'moving-four-cut';
  /** 원본 녹화 길이(ms, recorder 측정) */
  sourceMs: number;
  /** 원본 디코드 길이(ms) */
  sourceDecodedMs: number;
  /** 결과 Blob 실제 재생 길이(ms) */
  outputMs: number;
  speed?: number;
  /** outputMs / sourceDecodedMs (타임랩스 4배속이면 ≈0.25) */
  ratio?: number;
  clipMs?: number;
  loops?: number;
  mime: string;
  width: number;
  height: number;
  bytes: number;
}

const history: VideoStats[] = [];

export function recordStats(s: VideoStats): void {
  history.push(s);
  if (history.length > 10) history.shift();
  try {
    (window as unknown as { __4uVideoStats?: VideoStats[] }).__4uVideoStats = history;
  } catch {
    /* ignore */
  }
  console.info('[video]', s.kind, s);
}

export function getVideoStats(): readonly VideoStats[] {
  return history;
}
