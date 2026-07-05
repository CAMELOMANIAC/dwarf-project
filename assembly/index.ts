const MAP_WIDTH: i32 = 100;
const MAP_HEIGHT: i32 = 100;
const MAP_SIZE: i32 = MAP_WIDTH * MAP_HEIGHT;

const MAX_DWARVES: i32 = 10;
const DWARF_SIZE: i32 = 4; // x (1B), y (1B), char_code (1B), state (1B)

// 단일 버퍼 크기 = 맵 크기(20,000 바이트) + 드워프 크기(40 바이트) = 20,040 바이트
const SINGLE_BUFFER_SIZE: i32 = (MAP_SIZE * 2) + (MAX_DWARVES * DWARF_SIZE);

// 총 버퍼 크기 = 단일 버퍼 * 2 + Swap Flag용 4바이트 = 40,084 바이트
const TOTAL_BUFFER_SIZE: i32 = (SINGLE_BUFFER_SIZE * 2) + 4;
const sharedBuffer = new Uint8Array(TOTAL_BUFFER_SIZE);

const FLAG_OFFSET: i32 = SINGLE_BUFFER_SIZE * 2;

let writeIndex: i32 = 0;

export function getSharedBufferPointer(): usize {
  return changetype<usize>(sharedBuffer.buffer);
}

// 2D 횡스크롤 지형 및 드워프 유닛 초기화
export function initGame(): void {
  const mapOffset = 0;
  
  // 1. 지형 단면 초기화 (횡스크롤용)
  for (let y = 0; y < MAP_HEIGHT; y++) {
    for (let x = 0; x < MAP_WIDTH; x++) {
      const idx = mapOffset + (y * MAP_WIDTH + x) * 2;
      
      if (x == 0 || x == MAP_WIDTH - 1 || y == MAP_HEIGHT - 1) {
        // 외곽 경계 벽/바닥
        sharedBuffer[idx] = 1; // Solid Rock (1)
        sharedBuffer[idx + 1] = 90; // Elevation (높음)
      } else if (y < 30) {
        // 상단부는 하늘 (Air, 0)
        sharedBuffer[idx] = 0;
        sharedBuffer[idx + 1] = 0; // Elevation 0
      } else if (y >= 80) {
        // 지하 깊은 곳은 돌 (Rock, 1)
        sharedBuffer[idx] = 1;
        sharedBuffer[idx + 1] = 80;
      } else {
        // 지표 아래는 채굴 가능한 흙 (Soil, 3)
        sharedBuffer[idx] = 3;
        sharedBuffer[idx + 1] = 30;
      }
    }
  }

  // 1-1. 공중 플랫폼 생성 (하늘 영역에 걸쳐진 다리 구조)
  // Y = 18 고도에 가로로 공중 바위 발판 생성
  for (let x = 15; x < 85; x++) {
    const idx = mapOffset + (18 * MAP_WIDTH + x) * 2;
    sharedBuffer[idx] = 1; // Rock 발판
    sharedBuffer[idx + 1] = 40;
  }

  // 1-2. 수직 이동용 사다리(Ladder, 2) 심기
  // X = 25, 50, 75 컬럼에 Y=10부터 Y=85까지 사다리 세팅
  const ladderColumns = [25, 50, 75];
  for (let i = 0; i < ladderColumns.length; i++) {
    const lx = ladderColumns[i];
    for (let ly = 10; ly < 85; ly++) {
      const idx = mapOffset + (ly * MAP_WIDTH + lx) * 2;
      
      // 외곽 테두리 암석이나 지하 기반암은 사다리로 덮어쓰지 않음
      if (sharedBuffer[idx] != 1 || (ly == 18 && lx == 50) || ly > 30) {
        sharedBuffer[idx] = 2; // Wooden Ladder (2)
        sharedBuffer[idx + 1] = 20;
      }
    }
  }

  // 2. 드워프 초기화 (지표면이나 공중 플랫폼 근처에서 시작)
  const dwarfOffset = MAP_SIZE * 2;
  for (let i = 0; i < MAX_DWARVES; i++) {
    const o = dwarfOffset + (i * DWARF_SIZE);
    
    // Y=17(공중다리 위) 또는 Y=29(지표면)에서 스폰
    const sy = (i % 2 == 0) ? 17 : 29;
    const sx = 20 + i * 6;

    sharedBuffer[o] = <u8>sx;      // x
    sharedBuffer[o + 1] = <u8>sy;  // y
    sharedBuffer[o + 2] = 68;      // ASCII 'D'
    sharedBuffer[o + 3] = 0;       // State (0: Idle)
  }

  // 0번 버퍼 초기 상태를 1번 버퍼로 즉시 동기화
  sharedBuffer.copyWithin(SINGLE_BUFFER_SIZE, 0, SINGLE_BUFFER_SIZE);

  // 플래그 리셋
  store<i32>(changetype<usize>(sharedBuffer.buffer) + FLAG_OFFSET, 0);
}

// 횡스크롤 물리 법칙 기반의 매 틱 시뮬레이션
export function updateSimulation(tickCount: i32): void {
  const prevIndex = 1 - writeIndex;
  const currentOffset = writeIndex * SINGLE_BUFFER_SIZE;
  const prevOffset = prevIndex * SINGLE_BUFFER_SIZE;
  
  // 1. 직전 버퍼 데이터를 현재 버퍼로 복사
  sharedBuffer.copyWithin(currentOffset, prevOffset, prevOffset + SINGLE_BUFFER_SIZE);

  const mapOffset = currentOffset;
  const dwarfOffset = currentOffset + (MAP_SIZE * 2);

  // 2. 드워프 물리 및 AI 시뮬레이션
  for (let i = 0; i < MAX_DWARVES; i++) {
    const o = dwarfOffset + (i * DWARF_SIZE);
    let x = <i32>sharedBuffer[o];
    let y = <i32>sharedBuffer[o + 1];

    // 현재 위치 및 발밑 타일 정보 획득
    const currentTileIdx = mapOffset + (y * MAP_WIDTH + x) * 2;
    const currentTerrain = sharedBuffer[currentTileIdx];

    const belowY = y + 1;
    let belowTerrain: u8 = 1; // 맵 밖은 돌(1) 취급
    if (belowY < MAP_HEIGHT) {
      belowTerrain = sharedBuffer[mapOffset + (belowY * MAP_WIDTH + x) * 2];
    }

    // 2-1. 중력 체크 (추락 연산)
    // 발밑이 Air(0)이거나, (현재 있는 곳이 사다리가 아니면서 발밑도 사다리가 아닌 경우) -> 낙하
    const isOnLadder = (currentTerrain == 2);
    const isBelowLadder = (belowTerrain == 2);
    const isBelowSolid = (belowTerrain == 1 || belowTerrain == 3 || belowTerrain == 4);

    if (!isOnLadder && !isBelowLadder && !isBelowSolid && belowY < MAP_HEIGHT - 1) {
      // 추락 상태
      sharedBuffer[o + 1] = <u8>belowY; // 한 칸 하강
      sharedBuffer[o + 3] = 0;          // 추락 중에는 Idle(0) 상태
      continue; // 낙하 시 다른 행동(걷기/채굴) 금지
    }

    // 2-1.5. 발밑에 채굴 명령 타일(4)이 있을 때 수직 채굴 시도
    if (belowTerrain == 4) {
      sharedBuffer[o + 3] = 1; // Mining 상태 돌입
      if (Math.random() < 0.15) {
        sharedBuffer[mapOffset + (belowY * MAP_WIDTH + x) * 2] = 0; // Air(0)로 개척
      }
      continue;
    }

    // 2-2. 사다리 오르내리기 및 수평 이동 AI
    const rand = Math.random();

    if (isOnLadder && rand < 0.4) {
      // 사다리 위에 있고, 40% 확률로 수직 이동
      const dy = (Math.random() < 0.5) ? -1 : 1;
      const targetY = y + dy;

      if (targetY > 0 && targetY < MAP_HEIGHT - 1) {
        const targetTileIdx = mapOffset + (targetY * MAP_WIDTH + x) * 2;
        const targetTerrain = sharedBuffer[targetTileIdx];

        // 수직 경로가 막히지 않았거나 사다리인 경우 이동
        if (targetTerrain != 1) {
          sharedBuffer[o + 1] = <u8>targetY;
          sharedBuffer[o + 3] = 2; // Wandering
        }
      }
    } else {
      // 60% 확률로 수평 이동 (혹은 사다리가 없는 땅 위인 경우)
      const dx = (Math.random() < 0.5) ? -1 : 1;
      const targetX = x + dx;

      if (targetX > 0 && targetX < MAP_WIDTH - 1) {
        const targetTileIdx = mapOffset + (y * MAP_WIDTH + targetX) * 2;
        const targetTerrain = sharedBuffer[targetTileIdx];

        if (targetTerrain == 0 || targetTerrain == 2) {
          // 이동할 공간이 Air(0)이거나 사다리(2)인 경우 전진
          sharedBuffer[o] = <u8>targetX;
          sharedBuffer[o + 3] = 2; // Wandering
        } else if (targetTerrain == 4) {
          // 진행 방향이 채굴 예정 흙(4)으로 가로막힌 경우 -> 채굴(Mining) 시도
          sharedBuffer[o + 3] = 1; // Mining 상태 돌입
          
          if (Math.random() < 0.15) {
            // 15% 확률로 흙 발굴 성공하여 길을 뚫음
            sharedBuffer[targetTileIdx] = 0; // Air(0)로 개척
          }
        } else {
          // 일반 흙(3)이나 돌벽(1)인 경우 막혀서 멈춤
          sharedBuffer[o + 3] = 0; // Idle
        }
      }
    }
  }

  // 3. 스왑 플래그 활성화
  store<i32>(changetype<usize>(sharedBuffer.buffer) + FLAG_OFFSET, 1);

  // 4. 쓰기 버퍼 교체
  writeIndex = prevIndex;
}
