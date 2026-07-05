import { useEffect, useRef } from 'react';
import * as PIXI from 'pixi.js';
import { useGameEngine } from '../hooks/useGameEngine';

// 100x100 맵 상수
const MAP_WIDTH = 100;
const MAP_HEIGHT = 100;
const MAP_SIZE = MAP_WIDTH * MAP_HEIGHT;

const MAX_DWARVES = 10;
const DWARF_SIZE = 4; // x, y, charCode, state
const SINGLE_BUFFER_SIZE = (MAP_SIZE * 2) + (MAX_DWARVES * DWARF_SIZE);
const FLAG_OFFSET = SINGLE_BUFFER_SIZE * 2;

interface GameCanvasProps {
  onTickChange: (tick: number, memory: WebAssembly.Memory | null, pointer: number) => void;
  onHoverTile: (tile: { x: number; y: number; terrain: string; elevation: number } | null) => void;
}

export default function GameCanvas({
  onTickChange,
  onHoverTile
}: GameCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const appRef = useRef<PIXI.Application | null>(null);
  const readIndexRef = useRef<number>(0);

  // [안정화] 콜백을 Ref로 보관 → useEffect 의존성에서 제외하여 재시작 방지
  const onTickChangeRef = useRef(onTickChange);
  const onHoverTileRef = useRef(onHoverTile);
  useEffect(() => { onTickChangeRef.current = onTickChange; }, [onTickChange]);
  useEffect(() => { onHoverTileRef.current = onHoverTile; }, [onHoverTile]);

  // [최적화] flagView를 Ref로 보관 → 매 프레임 new Int32Array 생성 방지
  const flagViewRef = useRef<Int32Array | null>(null);

  // [최적화] 이전 맵 스냅샷 → dirty 감지 시에만 drawTiles 호출
  const prevMapSnapshotRef = useRef<Uint8Array | null>(null);

  const { wasmMemory, sharedPointer, isInitialized } = useGameEngine();

  // PixiJS 초기화는 최초 1회만 실행
  useEffect(() => {
    const app = new PIXI.Application();
    appRef.current = app;

    let isDestroyed = false;

    const initPixi = async () => {
      try {
        await app.init({
          width: 600,
          height: 600,
          backgroundAlpha: 0,
          antialias: true
        });

        if (isDestroyed) {
          try { app.destroy(true, { children: true, texture: true }); }
          catch (e) { console.warn('PixiJS destroy aborted:', e); }
          return;
        }

        containerRef.current?.appendChild(app.canvas);

        // 렌더링 레이어 분리
        const tileGraphics = new PIXI.Graphics();
        const dwarfGraphics = new PIXI.Graphics();
        app.stage.addChild(tileGraphics);
        app.stage.addChild(dwarfGraphics);

        const tileWidth = 600 / MAP_WIDTH;
        const tileHeight = 600 / MAP_HEIGHT;

        const drawTiles = (mapView: Uint8Array) => {
          tileGraphics.clear();
          for (let y = 0; y < MAP_HEIGHT; y++) {
            for (let x = 0; x < MAP_WIDTH; x++) {
              const idx = (y * MAP_WIDTH + x) * 2;
              const terrain = mapView[idx];
              const elevation = mapView[idx + 1];
              const brightness = Math.min(255, Math.max(0, elevation * 3));
              const tx = x * tileWidth;
              const ty = y * tileHeight;

              if (terrain === 1) {
                const r = 55 + Math.floor(brightness / 4);
                const g = 65 + Math.floor(brightness / 4);
                const b = 80 + Math.floor(brightness / 4);
                tileGraphics.rect(tx, ty, tileWidth + 0.5, tileHeight + 0.5);
                tileGraphics.fill((r << 16) | (g << 8) | b);
              } else if (terrain === 2) {
                tileGraphics.rect(tx, ty, tileWidth + 0.5, tileHeight + 0.5).fill(0x0c1122);
                tileGraphics.rect(tx + 1, ty, 1, tileHeight).fill(0x854d0e);
                tileGraphics.rect(tx + tileWidth - 2, ty, 1, tileHeight).fill(0x854d0e);
                tileGraphics.rect(tx + 1, ty + 2, tileWidth - 2, 1).fill(0x854d0e);
                tileGraphics.rect(tx + 1, ty + 5, tileWidth - 2, 1).fill(0x854d0e);
              } else if (terrain === 3) {
                const r = 110 + Math.floor(brightness / 8);
                const g = 60 + Math.floor(brightness / 10);
                const b = 25 + Math.floor(brightness / 10);
                tileGraphics.rect(tx, ty, tileWidth + 0.5, tileHeight + 0.5);
                tileGraphics.fill((r << 16) | (g << 8) | b);
              } else if (terrain === 4) {
                const r = 110 + Math.floor(brightness / 8);
                const g = 60 + Math.floor(brightness / 10);
                const b = 25 + Math.floor(brightness / 10);
                tileGraphics.rect(tx, ty, tileWidth + 0.5, tileHeight + 0.5);
                tileGraphics.fill((r << 16) | (g << 8) | b);
                tileGraphics.rect(tx + 0.5, ty + 0.5, tileWidth - 0.5, tileHeight - 0.5);
                tileGraphics.fill({ color: 0xef4444, alpha: 0.5 });
              } else {
                tileGraphics.rect(tx, ty, tileWidth + 0.5, tileHeight + 0.5);
                tileGraphics.fill(0x0f172a);
              }
            }
          }
        };

        // [PixiJS Ticker 방식] autoStart:false로 Ticker를 비활성화된 채로 생성
        // → 나중에 WASM 초기화 완료 후 start()를 호출하여 시작
        app.ticker.autoStart = false;
        app.ticker.stop();

        const canvas = app.canvas;

        // 클릭 이벤트 바인딩 (채굴 지정 시스템)
        const handleClick = (e: MouseEvent) => {
          const mem = flagViewRef.current ? wasmMemoryRef.current : null;
          const ptr = sharedPointerRef.current;
          if (!mem || ptr === 0) return;

          const rect = canvas.getBoundingClientRect();
          const scaleX = canvas.width / rect.width;
          const scaleY = canvas.height / rect.height;
          const x = Math.floor(((e.clientX - rect.left) * scaleX) / (canvas.width / MAP_WIDTH));
          const y = Math.floor(((e.clientY - rect.top) * scaleY) / (canvas.height / MAP_HEIGHT));

          if (x > 0 && x < MAP_WIDTH - 1 && y >= 30 && y < MAP_HEIGHT - 1) {
            const idx = (y * MAP_WIDTH + x) * 2;
            const buffer = mem.buffer;
            const view0 = new Uint8Array(buffer, ptr + (0 * SINGLE_BUFFER_SIZE), SINGLE_BUFFER_SIZE);
            const view1 = new Uint8Array(buffer, ptr + (1 * SINGLE_BUFFER_SIZE), SINGLE_BUFFER_SIZE);
            const currentType = view0[idx];
            if (currentType === 3) {
              view0[idx] = 4; view1[idx] = 4;
              if (prevMapSnapshotRef.current) prevMapSnapshotRef.current[idx] = 0xff;
            } else if (currentType === 4) {
              view0[idx] = 3; view1[idx] = 3;
              if (prevMapSnapshotRef.current) prevMapSnapshotRef.current[idx] = 0xff;
            }
          }
        };

        canvas.addEventListener('click', handleClick);

        // 마우스 호버 리스너
        const handleMouseMove = (e: MouseEvent) => {
          const mem = wasmMemoryRef.current;
          const ptr = sharedPointerRef.current;
          if (!mem || ptr === 0) return;

          const rect = canvas.getBoundingClientRect();
          const scaleX = canvas.width / rect.width;
          const scaleY = canvas.height / rect.height;
          const x = Math.floor(((e.clientX - rect.left) * scaleX) / (canvas.width / MAP_WIDTH));
          const y = Math.floor(((e.clientY - rect.top) * scaleY) / (canvas.height / MAP_HEIGHT));

          if (x >= 0 && x < MAP_WIDTH && y >= 0 && y < MAP_HEIGHT) {
            const idx = (y * MAP_WIDTH + x) * 2;
            const offset = readIndexRef.current * SINGLE_BUFFER_SIZE;
            const mapView = new Uint8Array(mem.buffer, ptr + offset, MAP_SIZE * 2);
            const terrainId = mapView[idx];
            const elevation = mapView[idx + 1];
            let terrain = "Unknown";
            if (terrainId === 0) terrain = "Empty Air (Sky/Cave)";
            if (terrainId === 1) terrain = "Solid Rock Wall";
            if (terrainId === 2) terrain = "Wooden Ladder";
            if (terrainId === 3) terrain = "Diggable Soil";
            if (terrainId === 4) terrain = "Designated Soil (To Mine)";
            onHoverTileRef.current({ x, y, terrain, elevation });
          }
        };

        canvas.addEventListener('mousemove', handleMouseMove);
        canvas.addEventListener('mouseleave', () => onHoverTileRef.current(null));

        // drawTiles / dwarfGraphics를 나중에 Ticker 루프에서 사용할 수 있도록 Ref에 저장
        drawTilesRef.current = drawTiles;
        dwarfGraphicsRef.current = dwarfGraphics;
        tileWidthRef.current = tileWidth;
        tileHeightRef.current = tileHeight;

      } catch (err) {
        console.error('Failed to initialize Pixi Application:', err);
      }
    };

    initPixi();

    return () => {
      isDestroyed = true;
      // app.init()이 완료되기 전에 클린업이 실행될 수 있으므로 optional chaining 사용
      // (React StrictMode의 이중 실행, 혹은 빠른 언마운트 시나리오 대응)
      app.ticker?.stop();
      if (app.renderer) {
        try { app.destroy(true, { children: true, texture: true }); }
        catch (e) { console.warn('Failed to destroy Pixi Application:', e); }
      }
      prevMapSnapshotRef.current = null;
      flagViewRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ticker 루프에서 사용할 최신 값들을 Ref로 관리
  const wasmMemoryRef = useRef<WebAssembly.Memory | null>(null);
  const sharedPointerRef = useRef<number>(0);
  const drawTilesRef = useRef<((mapView: Uint8Array) => void) | null>(null);
  const dwarfGraphicsRef = useRef<PIXI.Graphics | null>(null);
  const tileWidthRef = useRef<number>(6);
  const tileHeightRef = useRef<number>(6);

  // wasmMemory/sharedPointer가 변경될 때마다 Ref 동기화
  useEffect(() => { wasmMemoryRef.current = wasmMemory; }, [wasmMemory]);
  useEffect(() => { sharedPointerRef.current = sharedPointer; }, [sharedPointer]);

  // [최적화] WASM 초기화 완료 후에만 PixiJS Ticker 시작
  useEffect(() => {
    if (!isInitialized || !wasmMemory || sharedPointer === 0) return;

    const app = appRef.current;
    if (!app || !app.renderer) return;

    // flagView를 한 번만 생성하여 Ref에 저장
    flagViewRef.current = new Int32Array(wasmMemory.buffer, sharedPointer + FLAG_OFFSET, 1);

    // 맵 dirty 감지용 스냅샷 버퍼 초기화
    prevMapSnapshotRef.current = new Uint8Array(MAP_SIZE * 2);

    let localTick = 0;

    // PixiJS Ticker에 루프 핸들러 등록
    // ticker.add()에 전달된 함수는 RAF 기반으로 매 프레임 호출됨
    const tickerHandler = () => {
      const flagView = flagViewRef.current;
      const mem = wasmMemoryRef.current;
      const ptr = sharedPointerRef.current;
      if (!flagView || !mem || ptr === 0) return;

      const isReady = Atomics.load(flagView, 0);
      if (isReady !== 1) return; // WASM 틱이 없으면 즉시 반환 (렌더링 스킵)

      // 스왑 버퍼 전환
      readIndexRef.current = 1 - readIndexRef.current;
      Atomics.store(flagView, 0, 0);

      localTick++;
      onTickChangeRef.current(localTick, mem, ptr);

      const offset = readIndexRef.current * SINGLE_BUFFER_SIZE;
      const buffer = mem.buffer;

      // [최적화] 맵 dirty 체크 — 변경된 경우에만 drawTiles 실행
      const mapView = new Uint8Array(buffer, ptr + offset, MAP_SIZE * 2);
      const prevSnapshot = prevMapSnapshotRef.current!;
      let mapDirty = false;
      for (let i = 0; i < MAP_SIZE * 2; i++) {
        if (mapView[i] !== prevSnapshot[i]) { mapDirty = true; break; }
      }

      if (mapDirty) {
        drawTilesRef.current?.(mapView);
        prevSnapshot.set(mapView);
      }

      // 드워프는 매 틱 갱신
      const dwarfView = new Uint8Array(buffer, ptr + offset + (MAP_SIZE * 2), MAX_DWARVES * DWARF_SIZE);
      const dwarfGraphics = dwarfGraphicsRef.current!;
      const tw = tileWidthRef.current;
      const th = tileHeightRef.current;

      dwarfGraphics.clear();
      for (let i = 0; i < MAX_DWARVES; i++) {
        const o = i * DWARF_SIZE;
        const px = dwarfView[o] * tw + tw / 2;
        const py = dwarfView[o + 1] * th + th / 2;
        const state = dwarfView[o + 3];

        let color = 0x6366f1;
        if (state === 1) color = 0xf59e0b;
        else if (state === 2) color = 0x10b981;

        dwarfGraphics.circle(px, py, tw * 0.7);
        dwarfGraphics.fill(color);
        dwarfGraphics.stroke({ color: 0xffffff, width: 1 });
      }

      // WASM 틱이 발생한 경우에만 WebGL 렌더링
      app.render();
    };

    // Ticker에 핸들러 등록 후 시작
    app.ticker.add(tickerHandler);
    app.ticker.start();
    console.log('GameCanvas: PixiJS Ticker started after WASM init.');

    return () => {
      app.ticker?.remove(tickerHandler);
      app.ticker?.stop();
    };
  // isInitialized, wasmMemory, sharedPointer만 의존 — 콜백은 Ref로 관리하므로 제외
  }, [isInitialized, wasmMemory, sharedPointer]);

  return (
    <div className="canvas-wrapper">
      <div ref={containerRef} style={{ width: '600px', height: '600px' }} />
      {!isInitialized && (
        <div className="loading-overlay">
          <div className="spinner"></div>
          <p>Initializing Shared Memory &amp; PixiJS...</p>
        </div>
      )}
    </div>
  );
}
