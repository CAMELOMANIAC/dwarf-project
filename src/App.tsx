import { useCallback, useRef, useState } from 'react';
import GameCanvas from './components/GameCanvas';
import './App.css';

// 100x100 맵 상수
const MAP_WIDTH = 100;
const MAP_HEIGHT = 100;

const MAX_DWARVES = 10;
const DWARF_SIZE = 4; // x, y, charCode, state
const SINGLE_BUFFER_SIZE = (MAP_WIDTH * MAP_HEIGHT * 2) + (MAX_DWARVES * DWARF_SIZE);

interface DwarfInfo {
  id: number;
  x: number;
  y: number;
  state: string;
}

const STATE_NAMES = ["Idle", "Mining", "Wandering"];

export default function App() {
  const [tick, setTick] = useState(0);
  const [dwarves, setDwarves] = useState<DwarfInfo[]>([]);
  const [hoveredTile, setHoveredTile] = useState<{ x: number; y: number; terrain: string; elevation: number } | null>(null);

  // 공유 메모리 렌더 버퍼(0 또는 1)를 리액트 단방향 추적용으로 동기화하기 위한 Ref
  const readIndexRef = useRef<number>(0);

  // 공유 메모리로부터 드워프 개체들의 최신 상태 파싱
  // useCallback으로 감싸 참조 안정화 → GameCanvas useEffect 불필요한 재실행 방지
  const updateDwarfList = useCallback((memory: WebAssembly.Memory, pointer: number) => {
    const offset = readIndexRef.current * SINGLE_BUFFER_SIZE;
    const dwarfOffset = pointer + offset + (MAP_WIDTH * MAP_HEIGHT * 2);
    const dwarfView = new Uint8Array(memory.buffer, dwarfOffset, MAX_DWARVES * DWARF_SIZE);
    
    const nextDwarves: DwarfInfo[] = [];
    for (let i = 0; i < MAX_DWARVES; i++) {
      const o = i * DWARF_SIZE;
      const stateIndex = dwarfView[o + 3];
      nextDwarves.push({
        id: i,
        x: dwarfView[o],
        y: dwarfView[o + 1],
        state: STATE_NAMES[stateIndex] || "Unknown"
      });
    }
    setDwarves(nextDwarves);
  // setDwarves는 useState의 안정적 setter, readIndexRef는 Ref → 의존성 없음
  }, []);

  const handleTickChange = useCallback((currentTick: number, memory: WebAssembly.Memory | null, pointer: number) => {
    // 10틱(약 300ms) 주기로 리액트 상태 업데이트 및 가상 DOM 갱신 주기를 제어하여 CPU 오버헤드 최소화
    if (currentTick % 10 === 0) {
      setTick(currentTick);
      
      // 홀수/짝수 틱 변화에 맞춰 읽기 인덱스 강제 동기화
      readIndexRef.current = currentTick % 2; 

      if (memory && pointer !== 0) {
        updateDwarfList(memory, pointer);
      }
    }
  // updateDwarfList가 안정적이므로 이 함수도 마운트 이후 동일 참조 유지
  }, [updateDwarfList]);

  return (
    <div className="container">
      <header className="header">
        <h1>Dwarf Fortress Scaffolding</h1>
        <p className="subtitle">
          2D Side-Scroller Physics with WebGL & SharedArrayBuffer
        </p>
      </header>

      <div className="dashboard">
        <div className="simulation-panel">
          <GameCanvas
            onTickChange={handleTickChange}
            onHoverTile={setHoveredTile}
          />
          
          <div className="status-bar">
            <div className="status-item">
              <span className="label">Status:</span>
              <span className="value text-success">
                2D Side-Scroller Engine (WebGL / PixiJS)
              </span>
            </div>
            <div className="status-item">
              <span className="label">Simulation Ticks:</span>
              <span className="value monospace">{tick}</span>
            </div>
          </div>

          <div className="guide-bar monospace" style={{ marginTop: '12px', padding: '10px 15px', background: 'rgba(255, 255, 255, 0.03)', borderRadius: '6px', border: '1px dashed rgba(255, 255, 255, 0.1)', fontSize: '0.85rem', color: '#94a3b8', lineHeight: '1.4' }}>
            <span style={{ color: '#fbbf24', fontWeight: 'bold' }}>💡 Click Designation:</span> Click on underground <strong>Diggable Soil</strong> to order dwarves to mine (designated tiles will mark in red). Click again to cancel.
          </div>
        </div>

        <div className="sidebar">
          <div className="panel info-panel">
            <h2>Tile Inspector</h2>
            {hoveredTile ? (
              <div className="tile-info monospace">
                <div className="tile-field">
                  <span className="lbl">Coordinates:</span>
                  <span className="val">X: {hoveredTile.x}, Y: {hoveredTile.y}</span>
                </div>
                <div className="tile-field">
                  <span className="lbl">Terrain Type:</span>
                  <span className="val">{hoveredTile.terrain}</span>
                </div>
                <div className="tile-field">
                  <span className="lbl">Elevation:</span>
                  <span className="val">{hoveredTile.elevation}m</span>
                </div>
              </div>
            ) : (
              <p className="placeholder-text">Hover over the 2D side-scroller grid to inspect tiles</p>
            )}
          </div>

          <div className="panel dwarves-panel">
            <h2>Dwarf Units ({dwarves.length})</h2>
            <div className="dwarf-list">
              {dwarves.map((d) => (
                <div key={d.id} className="dwarf-card monospace">
                  <div className="dwarf-header">
                    <span className="dwarf-avatar">D</span>
                    <span className="dwarf-name">Dwarf #{d.id + 1}</span>
                    <span className={`dwarf-state state-${d.state.toLowerCase()}`}>
                      {d.state}
                    </span>
                  </div>
                  <div className="dwarf-body">
                    Position: ({d.x}, {d.y})
                  </div>
                </div>
              ))}
              {dwarves.length === 0 && (
                <p className="placeholder-text">Waiting for worker simulation loop...</p>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
