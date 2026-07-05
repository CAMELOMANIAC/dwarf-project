import { useEffect, useRef, useState } from 'react';

export interface GameEngineState {
  wasmMemory: WebAssembly.Memory | null;
  sharedPointer: number;
  isInitialized: boolean;
}

export function useGameEngine(): GameEngineState {
  const [isInitialized, setIsInitialized] = useState(false);
  const [sharedPointer, setSharedPointer] = useState<number>(0);
  const memoryRef = useRef<WebAssembly.Memory | null>(null);
  const workerRef = useRef<Worker | null>(null);

  useEffect(() => {
    // 1. Shared WebAssembly Memory 생성 (최대 512 pages 지정 필수)
    const memory = new WebAssembly.Memory({
      initial: 256,
      maximum: 512,
      shared: true
    });
    memoryRef.current = memory;

    // 2. Web Worker 초기화 (Vite 스타일 URL)
    const worker = new Worker(new URL('../worker/game.worker.ts', import.meta.url), {
      type: 'module'
    });
    workerRef.current = worker;

    // 3. WASM 모듈 로드 및 워커 전송
    fetch('/game.wasm')
      .then((res) => {
        if (!res.ok) throw new Error('WASM file not found in public folder');
        return res.arrayBuffer();
      })
      .then((bytes) => WebAssembly.compile(bytes))
      .then((module) => {
        worker.postMessage({
          wasmModule: module,
          wasmMemory: memory
        });
      })
      .catch((err) => {
        console.error('WASM Engine loading error:', err);
      });

    // 4. Worker 초기화 메시지 수신
    worker.onmessage = (e) => {
      const { type, pointer, error } = e.data;

      if (type === 'INIT_SUCCESS') {
        setSharedPointer(pointer);
        setIsInitialized(true);
        console.log('useGameEngine: Double-Buffered WASM loaded. Pointer:', pointer);
      } else if (type === 'INIT_FAILURE') {
        console.error('useGameEngine: WASM Worker initialization failed:', error);
      }
    };

    // 5. 탭 가시성 변화 감지 → Worker에 PAUSE/RESUME 전송
    const handleVisibilityChange = () => {
      if (!workerRef.current) return;
      if (document.hidden) {
        workerRef.current.postMessage({ type: 'PAUSE' });
        console.log('useGameEngine: Tab hidden → Worker paused (slow tick)');
      } else {
        workerRef.current.postMessage({ type: 'RESUME' });
        console.log('useGameEngine: Tab visible → Worker resumed (normal tick)');
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      console.log('useGameEngine: Terminating game worker...');
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      worker.terminate();
    };
  }, []);

  return {
    wasmMemory: memoryRef.current,
    sharedPointer,
    isInitialized
  };
}
