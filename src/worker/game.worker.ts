interface WorkerMessageData {
  wasmModule: WebAssembly.Module;
  wasmMemory: WebAssembly.Memory;
}

interface WASMExports extends WebAssembly.Exports {
  getSharedBufferPointer(): number;
  initGame(): void;
  updateSimulation(tickCount: number): void;
}

let tickCount = 0;
let isRunning = false;
let isPaused = false;

// 탭 비활성 시 느린 틱 간격(ms), 활성 시 정상 틱 간격(ms)
const TICK_INTERVAL_ACTIVE = 30;
const TICK_INTERVAL_PAUSED = 500;

let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

self.onmessage = async (e: MessageEvent) => {
  // PAUSE / RESUME 제어 메시지 처리
  if (e.data?.type === 'PAUSE') {
    isPaused = true;
    return;
  }
  if (e.data?.type === 'RESUME') {
    isPaused = false;
    return;
  }

  const { wasmModule, wasmMemory } = e.data as WorkerMessageData;

  // AssemblyScript에서 importMemory를 설정했으므로 env.memory에 공유 메모리를 주입해야 함
  // 또한, AssemblyScript WASM 링킹을 위해 abort 및 seed 함수를 임포트 주입해야 함
  const importObject = {
    env: {
      memory: wasmMemory,
      abort: (message: number, fileName: number, lineNumber: number, columnNumber: number) => {
        console.error(`WASM Aborted at ${fileName}:${lineNumber}:${columnNumber}. Message ID: ${message}`);
      },
      seed: () => {
        return Date.now();
      }
    }
  };

  try {
    const instance = await WebAssembly.instantiate(wasmModule, importObject);
    const exports = instance.exports as WASMExports;

    // 1. 시뮬레이션 초기화
    exports.initGame();

    // 2. 공유 버퍼의 포인터 주소 획득
    const pointer = exports.getSharedBufferPointer();

    // 3. 메인 스레드에 초기화 성공 및 포인터 알림
    self.postMessage({
      type: "INIT_SUCCESS",
      pointer: pointer
    });

    // 4. 시뮬레이션 루프 구동 (활성 탭: 약 33회/초, 비활성 탭: 약 2회/초)
    isRunning = true;
    function loop() {
      if (!isRunning) return;

      // WASM 시뮬레이션 1틱 계산 실행
      exports.updateSimulation(tickCount++);

      // 탭 활성 여부에 따라 대기 시간 동적 조절
      const interval = isPaused ? TICK_INTERVAL_PAUSED : TICK_INTERVAL_ACTIVE;
      timeoutHandle = setTimeout(loop, interval);
    }

    loop();
  } catch (err) {
    console.error("Failed to instantiate WASM in Worker:", err);
    self.postMessage({
      type: "INIT_FAILURE",
      error: err instanceof Error ? err.message : String(err)
    });
  }
};
