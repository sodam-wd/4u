/** 180초 자유 디자인 (editor 소유) */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FreeEditorProps } from '../shared/contracts';
import type { CapturedPhoto, Layer, MediaMap, PhotoLayer, Scene, StickerLayer } from '../shared/types';
import { assetUrl, loadImage, versionedAssetUrl } from '../shared/assets';
import { coverCrop, loadBackground, loadPhoto, renderScene, sourceSize } from '../render';
import {
  FULL_CROP,
  alignSlots,
  collectionBackground,
  fitPhotoLayer,
  formatTemplate,
  freeSceneBrand,
  freeSlotIndex,
  hitTest,
  layerCenter,
  nextPhotoLabel,
  normRot,
  photoLayerId,
  toLocal,
  toScene,
  type Pt,
} from './compose';
import './editor.css';

interface TraySticker {
  id: string;
  path: string;
  aspect: number;
}

type Drag =
  | { kind: 'move'; id: string; start: Pt; orig: Layer }
  | { kind: 'resize'; id: string; orig: Layer; startDist: number }
  | { kind: 'rotate'; id: string; orig: Layer; startAngle: number }
  | { kind: 'crop'; id: string; orig: PhotoLayer; start: Pt }
  | { kind: 'cropEdge'; id: string; orig: PhotoLayer; start: Pt; hx: -1 | 0 | 1; hy: -1 | 0 | 1 }
  | { kind: 'pinch'; id: string; orig: Layer; d0: number; a0: number; m0: Pt; ids: [number, number] };

const HISTORY_MAX = 100;
const HANDLE_PX = 22; // 터치 대응 핸들 히트 반경(CSS px)
const ROT_OFFSET_PX = 34;
const MIN_SIDE = 24;

const icon = (name: string) => assetUrl(`assets/svg/ui/${name}.svg`);

function fmt(sec: number) {
  const s = Math.max(0, sec);
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const angleDeg = (a: Pt, b: Pt) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;

function snapRotation(r: number) {
  const n = normRot(r);
  for (const t of [-180, -90, 0, 90, 180]) if (Math.abs(n - t) < 4) return t === -180 ? 180 : t;
  return Math.round(n * 10) / 10;
}

function scaleLayer<L extends Layer>(l: L, k: number, maxSide: number): L {
  const minK = MIN_SIDE / Math.min(l.w, l.h);
  const maxK = maxSide / Math.max(l.w, l.h);
  const kk = Math.min(maxK, Math.max(minK, k));
  const c = layerCenter(l);
  const w = l.w * kk;
  const h = l.h * kk;
  return { ...l, w, h, x: c.x - w / 2, y: c.y - h / 2 };
}

const clamp01 = (v: number, max: number) => Math.min(Math.max(0, max), Math.max(0, v));

/** 장면 좌표 이동량 → 레이어 로컬(회전 제거) 이동량 */
function toLocalDelta(l: Layer, a: Pt, b: Pt): Pt {
  const r = (-l.rotation * Math.PI) / 180;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return { x: dx * Math.cos(r) - dy * Math.sin(r), y: dx * Math.sin(r) + dy * Math.cos(r) };
}

/**
 * 자르기 핸들 드래그: 화면 배율(원본 px당 scene px)을 유지한 채 crop과 박스를 함께 바꾼다.
 * 반대쪽 변은 제자리에 고정, 사진은 찌그러지지 않는다. hx/hy = 잡은 변(-1 왼/위, 1 오른/아래, 0 없음).
 */
export function cropByEdge(
  o: PhotoLayer,
  c: { x: number; y: number; w: number; h: number },
  s: { w: number; h: number },
  dl: Pt,
  hx: -1 | 0 | 1,
  hy: -1 | 0 | 1,
): PhotoLayer {
  const kx = o.w / (c.w * s.w);
  const ky = o.h / (c.h * s.h);
  let { x: cx, y: cy, w: cw, h: ch } = c;
  if (hx !== 0) {
    const minW = Math.min(cw, MIN_SIDE / (kx * s.w));
    let g = (hx * dl.x) / (kx * s.w); // 바깥쪽(+)으로 늘어나는 정규화 폭
    const side = o.flip ? -hx : hx; // 원본 기준 어느 변인지
    const maxG = side > 0 ? 1 - cx - cw : cx;
    g = Math.min(maxG, Math.max(minW - cw, g));
    if (side < 0) cx -= g;
    cw += g;
  }
  if (hy !== 0) {
    const minH = Math.min(ch, MIN_SIDE / (ky * s.h));
    let g = (hy * dl.y) / (ky * s.h);
    const maxG = hy > 0 ? 1 - cy - ch : cy;
    g = Math.min(maxG, Math.max(minH - ch, g));
    if (hy < 0) cy -= g;
    ch += g;
  }
  const w = cw * s.w * kx;
  const h = ch * s.h * ky;
  const ctr = toScene({ x: (hx * (w - o.w)) / 2, y: (hy * (h - o.h)) / 2 }, o);
  return { ...o, crop: { x: cx, y: cy, w: cw, h: ch }, w, h, x: ctr.x - w / 2, y: ctr.y - h / 2 };
}

export function FreeEditor({ collection, format, photos, designSeconds, onComplete }: FreeEditorProps) {
  const W = format.width;
  const H = format.height;
  const background = useMemo(() => collectionBackground(collection), [collection]);
  const slots = useMemo(() => alignSlots(collection, format), [collection, format]);
  const order = useMemo(() => photos.slice(0, 4), [photos]);
  const windowStyle = useMemo(() => {
    const ws = formatTemplate(collection, format)?.windowStyle;
    return ws ? { ...ws } : undefined;
  }, [collection, format]);
  // 브랜드(이름+오늘 날짜): 자동 정렬 슬롯 기준으로 자리를 한 번 고정
  const brand = useMemo(
    () => freeSceneBrand(format, slots, background.color, windowStyle),
    [format, slots, background.color, windowStyle],
  );

  // ── 미디어 ──
  const [media, setMedia] = useState<MediaMap | null>(null);
  const [trayStickers, setTrayStickers] = useState<TraySticker[]>([]);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [bg, photoImgs, stickerImgs] = await Promise.all([
        loadBackground(background.image, { w: W, h: H }),
        Promise.all(order.map((p) => loadPhoto(p))),
        Promise.all(collection.stickers.map((s) => loadImage(s.path))),
      ]);
      if (!alive) return;
      const ph: Record<string, CanvasImageSource> = {};
      order.forEach((p, i) => {
        const img = photoImgs[i];
        if (img) ph[p.id] = img;
      });
      const assets: Record<string, CanvasImageSource> = {};
      const tray: TraySticker[] = [];
      collection.stickers.forEach((s, i) => {
        const img = stickerImgs[i];
        if (!img) return; // 로드 실패(보류 PNG 등) → 트레이에서 숨김
        assets[s.path] = img;
        const isSvg = /\.svg$/i.test(s.path);
        const aspect = !isSvg && img.naturalWidth > 0 && img.naturalHeight > 0 ? img.naturalWidth / img.naturalHeight : 1;
        tray.push({ id: s.id, path: s.path, aspect });
      });
      setTrayStickers(tray);
      setMedia({ background: bg, photos: ph, assets });
    })();
    return () => {
      alive = false;
    };
  }, [background.image, collection, order, W, H]);

  // ── 레이어 + 히스토리 ──
  const [layers, setLayers] = useState<Layer[]>([]);
  const layersRef = useRef<Layer[]>([]);
  const undoRef = useRef<Layer[][]>([]);
  const redoRef = useRef<Layer[][]>([]);
  const [, setHistVer] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cropMode, setCropMode] = useState(false);
  const cropBeforeRef = useRef<Layer[] | null>(null);
  const [locked, setLocked] = useState<null | 'timeout' | 'done'>(null);
  const doneRef = useRef(false);

  const setLive = useCallback((next: Layer[]) => {
    layersRef.current = next;
    setLayers(next);
  }, []);

  const pushHistory = useCallback((before: Layer[]) => {
    undoRef.current.push(before);
    if (undoRef.current.length > HISTORY_MAX) undoRef.current.shift();
    redoRef.current = [];
    setHistVer((v) => v + 1);
  }, []);

  /** 진행 중인 자르기 세션을 하나의 undo 단계로 확정 */
  const endCropSession = useCallback(() => {
    const before = cropBeforeRef.current;
    cropBeforeRef.current = null;
    if (before && before !== layersRef.current) pushHistory(before);
    setCropMode(false);
  }, [pushHistory]);

  const commit = useCallback(
    (next: Layer[]) => {
      if (doneRef.current) return;
      if (cropBeforeRef.current) endCropSession();
      pushHistory(layersRef.current);
      setLive(next);
    },
    [endCropSession, pushHistory, setLive],
  );

  const undo = useCallback(() => {
    if (doneRef.current) return;
    if (cropBeforeRef.current) endCropSession();
    const prev = undoRef.current.pop();
    if (!prev) return;
    redoRef.current.push(layersRef.current);
    setLive(prev);
    setHistVer((v) => v + 1);
  }, [endCropSession, setLive]);

  const redo = useCallback(() => {
    if (doneRef.current) return;
    if (cropBeforeRef.current) endCropSession();
    const next = redoRef.current.pop();
    if (!next) return;
    undoRef.current.push(layersRef.current);
    setLive(next);
    setHistVer((v) => v + 1);
  }, [endCropSession, setLive]);

  const maxZ = (ls: Layer[]) => ls.reduce((m, l) => Math.max(m, l.z), 0);
  const minZ = (ls: Layer[]) => ls.reduce((m, l) => Math.min(m, l.z), Infinity);

  const srcSizeOf = useCallback(
    (photoId: string) => {
      const src = media?.photos[photoId];
      return src ? sourceSize(src) : null;
    },
    [media],
  );

  const placedIds = useMemo(
    () => new Set(layers.filter((l): l is PhotoLayer => l.kind === 'photo').map((l) => l.photoId)),
    [layers],
  );

  // ── 동작 ──
  const addPhoto = useCallback(
    (photo: CapturedPhoto) => {
      const cur = layersRef.current;
      const existing = cur.find((l) => l.kind === 'photo' && l.photoId === photo.id);
      if (existing) {
        if (cropBeforeRef.current && existing.id !== selectedId) endCropSession();
        setSelectedId(existing.id); // 4장 중복 금지: 이미 배치된 사진은 선택만
        return;
      }
      // 순서 개념 없음: 비어 있는 자동 정렬 슬롯에 원본 비율 그대로 배치
      const slot = slots[freeSlotIndex(slots, cur)] ?? slots[0];
      const layer = fitPhotoLayer(photo, slot, maxZ(cur) + 1, srcSizeOf(photo.id), FULL_CROP, {
        label: nextPhotoLabel(cur, windowStyle?.labels),
      });
      commit([...cur, layer]);
      setSelectedId(layer.id);
    },
    [commit, endCropSession, selectedId, slots, srcSizeOf, windowStyle],
  );

  const stickerSeq = useRef(0);
  const addSticker = useCallback(
    (st: TraySticker) => {
      const cur = layersRef.current;
      const base = Math.min(W, H) * 0.24;
      const w = st.aspect >= 1 ? base : base * st.aspect;
      const h = st.aspect >= 1 ? base / st.aspect : base;
      const n = stickerSeq.current++;
      const off = ((n % 5) - 2) * Math.min(W, H) * 0.03;
      const layer: StickerLayer = {
        id: `st-${Date.now().toString(36)}-${n}`,
        kind: 'sticker',
        assetId: st.id,
        path: st.path,
        x: W / 2 - w / 2 + off,
        y: H / 2 - h / 2 + off,
        w,
        h,
        rotation: 0,
        flip: false,
        z: maxZ(cur) + 1,
      };
      commit([...cur, layer]);
      setSelectedId(layer.id);
    },
    [W, H, commit],
  );

  const selected = layers.find((l) => l.id === selectedId) ?? null;

  const updateSelected = useCallback(
    (fn: (l: Layer, all: Layer[]) => Layer | null) => {
      const cur = layersRef.current;
      const target = cur.find((l) => l.id === selectedId);
      if (!target) return;
      const res = fn(target, cur);
      commit(res ? cur.map((l) => (l.id === target.id ? res : l)) : cur.filter((l) => l.id !== target.id));
      if (!res) setSelectedId(null);
    },
    [commit, selectedId],
  );

  const bringFront = () => updateSelected((l, all) => ({ ...l, z: maxZ(all) + 1 }));
  const sendBack = () => updateSelected((l, all) => ({ ...l, z: minZ(all) - 1 }));
  const flipSel = () => updateSelected((l) => ({ ...l, flip: !l.flip }));
  const rotateSel = () => updateSelected((l) => ({ ...l, rotation: snapRotation(l.rotation + 90) }));
  const deleteSel = () => updateSelected(() => null);
  const duplicateSel = () => {
    const cur = layersRef.current;
    const t = cur.find((l) => l.id === selectedId);
    if (!t || t.kind !== 'sticker') return; // 사진은 4장 중복 금지
    const d = Math.min(W, H) * 0.04;
    const copy: StickerLayer = {
      ...t,
      id: `st-${Date.now().toString(36)}-${stickerSeq.current++}`,
      x: t.x + d,
      y: t.y + d,
      z: maxZ(cur) + 1,
    };
    commit([...cur, copy]);
    setSelectedId(copy.id);
  };

  const toggleCrop = () => {
    if (cropMode) {
      endCropSession();
      return;
    }
    if (!selected || selected.kind !== 'photo' || doneRef.current) return;
    cropBeforeRef.current = layersRef.current;
    setCropMode(true);
  };

  const baseCrop = (l: PhotoLayer) => {
    if (l.crop) return l.crop;
    const s = srcSizeOf(l.photoId);
    return s && s.w > 0 ? coverCrop(s.w, s.h, l.w, l.h) : { ...FULL_CROP };
  };

  /** 자르기 초기화: 원본 전체로(현재 배율·중심 유지) */
  const resetCrop = () => {
    if (!selected || selected.kind !== 'photo' || doneRef.current) return;
    const s = srcSizeOf(selected.photoId);
    if (!s || !(s.w > 0)) return;
    const c = baseCrop(selected);
    const kx = selected.w / (c.w * s.w);
    const ky = selected.h / (c.h * s.h);
    const w = s.w * kx;
    const h = s.h * ky;
    const ctr = layerCenter(selected);
    const next = { ...selected, crop: { ...FULL_CROP }, w, h, x: ctr.x - w / 2, y: ctr.y - h / 2 };
    setLive(layersRef.current.map((l) => (l.id === selected.id ? next : l)));
  };

  /**
   * 4장 모두를 자동 정렬 슬롯에 원본 비율(사용자 자르기 유지) contain으로 배치.
   * 순서 개념 없음: 이미 배치된 사진은 현재 위치(위→아래, 왼→오른) 순, 미배치 사진은 뒤에.
   */
  const arrangeAll = useCallback(
    (cur: Layer[]): Layer[] => {
      let z = maxZ(cur);
      const placed = cur
        .filter((l): l is PhotoLayer => l.kind === 'photo')
        .sort((a, b) => a.y + a.h / 2 - (b.y + b.h / 2) || a.x - b.x);
      const placedSet = new Set(placed.map((l) => l.photoId));
      const queue: { photo: CapturedPhoto; layer?: PhotoLayer }[] = [];
      for (const l of placed) {
        const photo = order.find((p) => p.id === l.photoId);
        if (photo) queue.push({ photo, layer: l });
      }
      for (const photo of order) if (!placedSet.has(photo.id)) queue.push({ photo });
      const byId = new Map<string, PhotoLayer>();
      let acc: Layer[] = cur;
      queue.forEach((e, i) => {
        const slot = slots[i % Math.max(1, slots.length)];
        if (!slot) return;
        const prev = e.layer;
        const label = prev?.label ?? nextPhotoLabel(acc, windowStyle?.labels);
        const layer = fitPhotoLayer(e.photo, slot, prev ? prev.z : ++z, srcSizeOf(e.photo.id), prev?.crop ?? FULL_CROP, {
          flip: prev?.flip ?? false,
          label,
        });
        byId.set(e.photo.id, layer);
        if (!prev) acc = [...acc, layer];
      });
      const next: Layer[] = cur.map((l) => (l.kind === 'photo' && byId.has(l.photoId) ? byId.get(l.photoId)! : l));
      for (const [id, l] of byId) if (!next.some((x) => x.kind === 'photo' && x.photoId === id)) next.push(l);
      return next;
    },
    [order, slots, srcSizeOf, windowStyle],
  );

  const autoAlign = useCallback(() => {
    commit(arrangeAll(layersRef.current));
  }, [commit, arrangeAll]);

  // ── 완료(원자) ──
  const finalize = useCallback(
    (reason: 'timeout' | 'done') => {
      if (doneRef.current) return;
      doneRef.current = true;
      dragRef.current = null;
      pointersRef.current.clear();
      cropBeforeRef.current = null;
      setCropMode(false);
      setSelectedId(null);
      setLocked(reason);
      const cur = layersRef.current;
      let z = maxZ(cur);
      let final = [...cur];
      // 미배치 사진: 비어 있는 슬롯에 원본 비율로(배치된 사진은 그대로)
      order.forEach((p) => {
        if (final.some((l) => l.kind === 'photo' && l.photoId === p.id)) return;
        const slot = slots[freeSlotIndex(slots, final)] ?? slots[0];
        if (!slot) return;
        final = [...final, fitPhotoLayer(p, slot, ++z, srcSizeOf(p.id), FULL_CROP, { label: nextPhotoLabel(final, windowStyle?.labels) })];
      });
      layersRef.current = final;
      setLayers(final);
      const scene: Scene = {
        width: W,
        height: H,
        background: { ...background },
        brand: { ...brand },
        layers: final.map((l) => (l.kind === 'photo' && l.crop ? { ...l, crop: { ...l.crop } } : { ...l })),
      };
      if (windowStyle) scene.windowStyle = { ...windowStyle };
      onComplete(scene);
    },
    [W, H, background, brand, onComplete, order, slots, srcSizeOf, windowStyle],
  );

  const finalizeRef = useRef(finalize);
  finalizeRef.current = finalize;

  // ── 타이머(deadline 기반, 미디어 준비 후 시작) ──
  const [remaining, setRemaining] = useState(designSeconds);
  const ready = media !== null;
  useEffect(() => {
    if (!ready) return;
    const deadline = performance.now() + designSeconds * 1000;
    const tick = () => {
      const left = Math.ceil((deadline - performance.now()) / 1000);
      setRemaining(Math.max(0, left));
      if (deadline - performance.now() <= 0) {
        window.clearInterval(id);
        finalizeRef.current('timeout');
      }
    };
    const id = window.setInterval(tick, 200);
    tick();
    return () => window.clearInterval(id);
  }, [ready, designSeconds]);

  // ── 스테이지 크기 ──
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [stage, setStage] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r) setStage({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const scale = stage.w > 0 && stage.h > 0 ? Math.max(0.05, Math.min((stage.w - 8) / W, (stage.h - 8) / H)) : 0;
  const cssW = Math.floor(W * scale);
  const cssH = Math.floor(H * scale);

  // ── 그리기 ──
  const scene: Scene = useMemo(() => {
    const sc: Scene = { width: W, height: H, background, brand, layers };
    if (windowStyle) sc.windowStyle = windowStyle;
    return sc;
  }, [W, H, background, brand, windowStyle, layers]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !media || scale <= 0) return;
    const raf = requestAnimationFrame(() => {
      let dpr = Math.min(window.devicePixelRatio || 1, 2);
      const maxPx = 4_000_000;
      if (cssW * cssH * dpr * dpr > maxPx) dpr = Math.sqrt(maxPx / (cssW * cssH));
      const bw = Math.max(1, Math.round(cssW * dpr));
      const bh = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== bw) canvas.width = bw;
      if (canvas.height !== bh) canvas.height = bh;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      const k = bw / W;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, bw, bh);
      ctx.setTransform(k, 0, 0, k, 0, 0);
      renderScene(ctx, scene, media);
      const sel = !locked && scene.layers.find((l) => l.id === selectedId);
      if (sel) {
        const px = 1 / scale; // CSS 1px in scene units
        ctx.save();
        const c = layerCenter(sel);
        ctx.translate(c.x, c.y);
        ctx.rotate((sel.rotation * Math.PI) / 180);
        if (cropMode && sel.kind === 'photo') {
          // 잘려 나간 원본 영역을 반투명으로 보여 준다(자르기 핸들로 되살릴 수 있음)
          const src = media.photos[sel.photoId];
          const s = src ? sourceSize(src) : null;
          if (src && s && s.w > 0) {
            const c = sel.crop ?? coverCrop(s.w, s.h, sel.w, sel.h);
            const kx = sel.w / (c.w * s.w);
            const ky = sel.h / (c.h * s.h);
            const fx = -sel.w / 2 - c.x * s.w * kx;
            const fy = -sel.h / 2 - c.y * s.h * ky;
            const fw = s.w * kx;
            const fh = s.h * ky;
            ctx.save();
            if (sel.flip) ctx.scale(-1, 1);
            ctx.beginPath();
            ctx.rect(fx, fy, fw, fh);
            ctx.rect(-sel.w / 2, -sel.h / 2, sel.w, sel.h);
            ctx.clip('evenodd');
            ctx.globalAlpha = 0.4;
            try {
              ctx.drawImage(src, fx, fy, fw, fh);
            } catch {
              /* ignore */
            }
            ctx.globalAlpha = 1;
            ctx.fillStyle = 'rgba(20, 12, 30, 0.35)';
            ctx.fillRect(fx, fy, fw, fh);
            ctx.restore();
            ctx.save();
            if (sel.flip) ctx.scale(-1, 1);
            ctx.lineWidth = 1 * px;
            ctx.strokeStyle = 'rgba(255,255,255,0.8)';
            ctx.strokeRect(fx, fy, fw, fh);
            ctx.restore();
          }
        }
        ctx.lineWidth = 2 * px;
        ctx.strokeStyle = cropMode ? '#ffb000' : '#ff4fa3';
        ctx.setLineDash(cropMode ? [] : [6 * px, 4 * px]);
        ctx.strokeRect(-sel.w / 2, -sel.h / 2, sel.w, sel.h);
        ctx.setLineDash([]);
        if (cropMode && sel.kind === 'photo') {
          // 자르기 핸들: 모서리 L자 + 변 중앙 막대
          const L = 16 * px;
          const T = 5 * px;
          ctx.fillStyle = '#ffb000';
          const hw = sel.w / 2;
          const hh = sel.h / 2;
          for (const sx of [-1, 1]) {
            for (const sy of [-1, 1]) {
              ctx.fillRect(sx > 0 ? hw - L : -hw, sy > 0 ? hh - T : -hh, L, T);
              ctx.fillRect(sx > 0 ? hw - T : -hw, sy > 0 ? hh - L : -hh, T, L);
            }
          }
          ctx.fillRect(-L / 2, -hh, L, T);
          ctx.fillRect(-L / 2, hh - T, L, T);
          ctx.fillRect(-hw, -L / 2, T, L);
          ctx.fillRect(hw - T, -L / 2, T, L);
          // 3분할 안내선
          ctx.strokeStyle = 'rgba(255,255,255,0.55)';
          ctx.lineWidth = 1 * px;
          ctx.beginPath();
          for (const t of [-1 / 6, 1 / 6]) {
            ctx.moveTo(t * 2 * hw, -hh);
            ctx.lineTo(t * 2 * hw, hh);
            ctx.moveTo(-hw, t * 2 * hh);
            ctx.lineTo(hw, t * 2 * hh);
          }
          ctx.stroke();
        }
        if (!cropMode) {
          const r = 8 * px;
          // 회전 핸들
          ctx.beginPath();
          ctx.moveTo(0, -sel.h / 2);
          ctx.lineTo(0, -sel.h / 2 - ROT_OFFSET_PX * px);
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(0, -sel.h / 2 - ROT_OFFSET_PX * px, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          // 크기 핸들
          ctx.fillRect(sel.w / 2 - r, sel.h / 2 - r, r * 2, r * 2);
          ctx.strokeRect(sel.w / 2 - r, sel.h / 2 - r, r * 2, r * 2);
        }
        ctx.restore();
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [scene, media, scale, cssW, cssH, W, selectedId, cropMode, locked]);

  // ── 포인터 ──
  const pointersRef = useRef(new Map<number, Pt>());
  const dragRef = useRef<Drag | null>(null);
  const dragBeforeRef = useRef<Layer[] | null>(null);

  const toScenePt = (e: React.PointerEvent): Pt => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * W, y: ((e.clientY - rect.top) / rect.height) * H };
  };

  const replaceLayer = (l: Layer) => setLive(layersRef.current.map((x) => (x.id === l.id ? l : x)));

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (doneRef.current || !media) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    const p = toScenePt(e);
    const pts = pointersRef.current;
    pts.set(e.pointerId, p);
    const cur = layersRef.current;

    if (pts.size === 2) {
      const sel = cur.find((l) => l.id === selectedId);
      if (!sel) return;
      const [a, b] = Array.from(pts.entries());
      if (!dragBeforeRef.current) dragBeforeRef.current = cur;
      dragRef.current = {
        kind: 'pinch',
        id: sel.id,
        orig: sel,
        d0: Math.max(1, dist(a[1], b[1])),
        a0: angleDeg(a[1], b[1]),
        m0: { x: (a[1].x + b[1].x) / 2, y: (a[1].y + b[1].y) / 2 },
        ids: [a[0], b[0]],
      };
      return;
    }
    if (pts.size > 2) return;

    const sel = cur.find((l) => l.id === selectedId);
    const hr = HANDLE_PX / scale;
    if (sel && !cropMode) {
      const rot = toScene({ x: 0, y: -sel.h / 2 - ROT_OFFSET_PX / scale }, sel);
      const rs = toScene({ x: sel.w / 2, y: sel.h / 2 }, sel);
      const c = layerCenter(sel);
      if (dist(p, rot) <= hr) {
        dragBeforeRef.current = cur;
        dragRef.current = { kind: 'rotate', id: sel.id, orig: sel, startAngle: angleDeg(c, p) };
        return;
      }
      if (dist(p, rs) <= hr) {
        dragBeforeRef.current = cur;
        dragRef.current = { kind: 'resize', id: sel.id, orig: sel, startDist: Math.max(1, dist(c, p)) };
        return;
      }
    }
    if (sel && cropMode && sel.kind === 'photo') {
      // 자르기 핸들(모서리/변) 히트
      const q = toLocal(p, sel);
      const nearX = Math.abs(Math.abs(q.x) - sel.w / 2) <= hr;
      const nearY = Math.abs(Math.abs(q.y) - sel.h / 2) <= hr;
      const inX = Math.abs(q.x) <= sel.w / 2 + hr;
      const inY = Math.abs(q.y) <= sel.h / 2 + hr;
      if (inX && inY && (nearX || nearY)) {
        const hx = (nearX ? Math.sign(q.x) : 0) as -1 | 0 | 1;
        const hy = (nearY ? Math.sign(q.y) : 0) as -1 | 0 | 1;
        if (hx !== 0 || hy !== 0) {
          dragRef.current = { kind: 'cropEdge', id: sel.id, orig: sel, start: p, hx, hy };
          return;
        }
      }
    }
    const hit = hitTest(cur, p);
    if (!hit) {
      if (cropMode) endCropSession();
      setSelectedId(null);
      dragRef.current = null;
      return;
    }
    if (cropMode && hit.id === selectedId && hit.kind === 'photo') {
      dragRef.current = { kind: 'crop', id: hit.id, orig: hit, start: p };
      return;
    }
    if (cropMode && hit.id !== selectedId) endCropSession();
    setSelectedId(hit.id);
    dragBeforeRef.current = layersRef.current;
    dragRef.current = { kind: 'move', id: hit.id, start: p, orig: hit };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pts = pointersRef.current;
    if (!pts.has(e.pointerId) || doneRef.current) return;
    const p = toScenePt(e);
    pts.set(e.pointerId, p);
    const d = dragRef.current;
    if (!d) return;
    const maxSide = Math.max(W, H) * 2;
    switch (d.kind) {
      case 'move': {
        const o = d.orig;
        let x = o.x + (p.x - d.start.x);
        let y = o.y + (p.y - d.start.y);
        // 중심은 캔버스 안에 유지(잃어버림 방지)
        x = Math.min(W - o.w / 2, Math.max(-o.w / 2, x));
        y = Math.min(H - o.h / 2, Math.max(-o.h / 2, y));
        replaceLayer({ ...o, x, y });
        break;
      }
      case 'resize': {
        const k = dist(layerCenter(d.orig), p) / d.startDist;
        replaceLayer(scaleLayer(d.orig, k, maxSide));
        break;
      }
      case 'rotate': {
        const a = angleDeg(layerCenter(d.orig), p);
        replaceLayer({ ...d.orig, rotation: snapRotation(d.orig.rotation + a - d.startAngle) });
        break;
      }
      case 'crop': {
        const o = d.orig;
        const a = (-o.rotation * Math.PI) / 180;
        const dx = p.x - d.start.x;
        const dy = p.y - d.start.y;
        const lx = dx * Math.cos(a) - dy * Math.sin(a);
        const ly = dx * Math.sin(a) + dy * Math.cos(a);
        const c = baseCrop(o);
        const crop = {
          x: clamp01(c.x - (lx / o.w) * c.w * (o.flip ? -1 : 1), 1 - c.w),
          y: clamp01(c.y - (ly / o.h) * c.h, 1 - c.h),
          w: c.w,
          h: c.h,
        };
        replaceLayer({ ...o, crop });
        break;
      }
      case 'cropEdge': {
        const s = srcSizeOf(d.orig.photoId);
        if (!s || !(s.w > 0 && s.h > 0)) return;
        replaceLayer(cropByEdge(d.orig, baseCrop(d.orig), s, toLocalDelta(d.orig, d.start, p), d.hx, d.hy));
        break;
      }
      case 'pinch': {
        const a = pts.get(d.ids[0]);
        const b = pts.get(d.ids[1]);
        if (!a || !b) return;
        const k = dist(a, b) / d.d0;
        const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const scaled = scaleLayer(d.orig, k, maxSide);
        replaceLayer({
          ...scaled,
          x: scaled.x + (m.x - d.m0.x),
          y: scaled.y + (m.y - d.m0.y),
          rotation: snapRotation(d.orig.rotation + angleDeg(a, b) - d.a0),
        });
        break;
      }
    }
  };

  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const pts = pointersRef.current;
    if (!pts.delete(e.pointerId)) return;
    const d = dragRef.current;
    if (d?.kind === 'pinch' || pts.size === 0) {
      dragRef.current = null;
      const before = dragBeforeRef.current;
      dragBeforeRef.current = null;
      // crop 드래그는 자르기 세션 단위로 기록
      if (before && before !== layersRef.current && !doneRef.current && d?.kind !== 'crop' && d?.kind !== 'cropEdge') pushHistory(before);
    }
  };

  // ── 키보드(P1 단축키) ──
  const keyRef = useRef<(e: KeyboardEvent) => void>(() => {});
  keyRef.current = (e: KeyboardEvent) => {
    if (doneRef.current) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }
    if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      redo();
      return;
    }
    if (!selectedId) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      deleteSel();
    } else if (e.key === 'Escape') {
      if (cropMode) endCropSession();
      setSelectedId(null);
    } else if (e.key.startsWith('Arrow')) {
      e.preventDefault();
      const step = e.shiftKey ? 20 : 4;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      updateSelected((l) => ({ ...l, x: l.x + dx, y: l.y + dy }));
    }
  };
  useEffect(() => {
    const h = (e: KeyboardEvent) => keyRef.current(e);
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, []);

  const canUndo = undoRef.current.length > 0 || !!cropBeforeRef.current;
  const canRedo = redoRef.current.length > 0;
  const isLocked = locked !== null;
  const sel = selected;
  const urgent = remaining <= 10;

  return (
    <div className="fe" aria-busy={!ready}>
      <div className="fe-top">
        <div className={`fe-timer${urgent ? ' fe-timer--urgent' : ''}`} role="timer" aria-live={urgent ? 'assertive' : 'off'}>
          <img src={icon('timer')} alt="" />
          <span aria-label={`남은 시간 ${fmt(remaining)}`}>{fmt(remaining)}</span>
        </div>
        <div className="fe-top-actions">
          <button type="button" className="fe-btn" onClick={undo} disabled={isLocked || !canUndo} title="실행 취소 (Ctrl+Z)">
            <img src={icon('undo')} alt="" />
            <span>취소</span>
          </button>
          <button type="button" className="fe-btn" onClick={redo} disabled={isLocked || !canRedo} title="다시 실행 (Ctrl+Y)">
            <img src={icon('redo')} alt="" />
            <span>다시</span>
          </button>
          <button type="button" className="fe-btn" onClick={autoAlign} disabled={isLocked || !ready} title="사진 자동 정렬">
            <img src={icon('auto-align')} alt="" />
            <span>자동 정렬</span>
          </button>
          <button
            type="button"
            className="fe-btn fe-btn--primary"
            onClick={() => finalizeRef.current('done')}
            disabled={isLocked || !ready}
          >
            <img src={icon('check')} alt="" />
            <span>완료</span>
          </button>
        </div>
      </div>

      <div className="fe-main">
        <div className="fe-stage" ref={stageRef}>
          <canvas
            ref={canvasRef}
            className="fe-canvas"
            style={{ width: cssW || undefined, height: cssH || undefined }}
            role="img"
            aria-label="네컷 디자인 캔버스. 사진과 장식을 끌어 이동하고, 핸들로 크기와 회전을 조절합니다."
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onLostPointerCapture={onPointerUp}
          />
          {!ready && <div className="fe-overlay">불러오는 중…</div>}
          {ready && !isLocked && placedIds.size === 0 && layers.length === 0 && (
            <div className="fe-hint">아래 사진 트레이에서 사진을 눌러 배치하세요</div>
          )}
          {isLocked && (
            <div className="fe-overlay" role="status">
              {locked === 'timeout' ? '시간 종료! 네컷을 합성하는 중…' : '완료! 네컷을 합성하는 중…'}
            </div>
          )}
        </div>

        <div className="fe-side">
          <section className="fe-panel" aria-label="선택한 항목 편집">
            <h3 className="fe-panel-title">{sel ? (sel.kind === 'photo' ? '사진 편집' : '장식 편집') : '항목을 선택하세요'}</h3>
            <div className="fe-tools">
              <button type="button" className="fe-tool" onClick={bringFront} disabled={!sel || isLocked} title="앞으로">
                <img src={icon('layer-front')} alt="" />
                <span>앞으로</span>
              </button>
              <button type="button" className="fe-tool" onClick={sendBack} disabled={!sel || isLocked} title="뒤로">
                <img src={icon('layer-back')} alt="" />
                <span>뒤로</span>
              </button>
              <button type="button" className="fe-tool" onClick={rotateSel} disabled={!sel || isLocked} title="90° 회전">
                <img src={icon('rotate')} alt="" />
                <span>회전</span>
              </button>
              <button type="button" className="fe-tool" onClick={flipSel} disabled={!sel || isLocked} title="좌우 반전">
                <img src={icon('flip')} alt="" />
                <span>반전</span>
              </button>
              {sel?.kind === 'photo' ? (
                <button
                  type="button"
                  className={`fe-tool${cropMode ? ' fe-tool--on' : ''}`}
                  onClick={toggleCrop}
                  disabled={isLocked}
                  aria-pressed={cropMode}
                  title="자르기"
                >
                  <img src={icon('crop')} alt="" />
                  <span>{cropMode ? '자르기 끝' : '자르기'}</span>
                </button>
              ) : (
                <button type="button" className="fe-tool" onClick={duplicateSel} disabled={!sel || isLocked} title="복제">
                  <img src={icon('duplicate')} alt="" />
                  <span>복제</span>
                </button>
              )}
              <button type="button" className="fe-tool" onClick={deleteSel} disabled={!sel || isLocked} title="삭제">
                <img src={icon('delete')} alt="" />
                <span>삭제</span>
              </button>
            </div>
            {cropMode && sel?.kind === 'photo' && (
              <div className="fe-zoom">
                <small>모서리·변의 주황 핸들을 끌어 자르고, 안쪽을 끌어 보이는 영역을 옮기세요</small>
                <button type="button" className="fe-btn" onClick={resetCrop} disabled={isLocked} title="원본 전체로 되돌리기">
                  <span>원본으로</span>
                </button>
              </div>
            )}
          </section>

          <section className="fe-panel" aria-label="사진 트레이">
            <h3 className="fe-panel-title">
              <img src={icon('photos')} alt="" /> 사진 ({placedIds.size}/4)
            </h3>
            <div className="fe-tray">
              {order.map((p, i) => {
                const placed = placedIds.has(p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    className={`fe-thumb${placed ? ' fe-thumb--placed' : ''}${selectedId === photoLayerId(p.id) ? ' fe-thumb--sel' : ''}`}
                    onClick={() => addPhoto(p)}
                    disabled={isLocked || !ready}
                    aria-label={placed ? `사진 ${i + 1} 선택 (배치됨)` : `사진 ${i + 1} 배치`}
                  >
                    <img src={p.url} alt="" draggable={false} />
                  </button>
                );
              })}
            </div>
          </section>

          {trayStickers.length > 0 && (
            <section className="fe-panel" aria-label="장식 트레이">
              <h3 className="fe-panel-title">장식</h3>
              <div className="fe-tray fe-tray--stickers">
                {trayStickers.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="fe-thumb fe-thumb--sticker"
                    onClick={() => addSticker(s)}
                    disabled={isLocked || !ready}
                    aria-label={`장식 ${s.id} 추가`}
                  >
                    <img src={versionedAssetUrl(s.path)} alt="" draggable={false} />
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
