import React from 'react';
import { Pause, Play, Repeat, SkipBack, Square } from 'lucide-react';
import { formatDawBarBeat } from '../core/syncEngine';
import type {
  ResolvedScorePosition,
  SyncSourceMode,
  TransportPacket,
  UdpStatus,
} from '../core/types';

interface TransportBarProps {
  syncMode: SyncSourceMode;
  udpStatus: UdpStatus;
  packet: TransportPacket;
  interpolatedDawBeats: number;
  resolvedPosition: ResolvedScorePosition | null;
  synthPlaying: boolean;
  synthReady: boolean;
  onPlayPause: () => void;
  onStop: () => void;
  onRewind: () => void;
  onToggleLoop: () => void;
  onSimTempoChange: (bpm: number) => void;
  onSimLoopBarsChange: (startBar: number, endBar: number) => void;
}

export const TransportBar: React.FC<TransportBarProps> = ({
  syncMode,
  udpStatus,
  packet,
  interpolatedDawBeats,
  resolvedPosition,
  synthPlaying,
  synthReady,
  onPlayPause,
  onStop,
  onRewind,
  onToggleLoop,
  onSimTempoChange,
  onSimLoopBarsChange,
}) => {
  const isPlaying = syncMode === 'standalone' ? synthPlaying : packet.playing;
  const controlsInteractive = syncMode !== 'daw';

  const dawPosText = formatDawBarBeat(packet, interpolatedDawBeats);
  const tabBarText = resolvedPosition
    ? `${String(resolvedPosition.displayBar).padStart(3, '0')}.${resolvedPosition.displayBeat}.${resolvedPosition.displaySubBeat}`
    : '001.1.1';

  const tempoText = (packet.tempoBpm || 120).toFixed(2);
  const timeSigText = `${packet.timeSigNum || 4}/${packet.timeSigDen || 4}`;

  const beatsPerBar = (packet.timeSigNum || 4) * (4 / (packet.timeSigDen || 4));
  const loopStartBar = Math.floor((packet.loopStartBeats || 0) / beatsPerBar) + 1;
  const loopEndBar = Math.max(loopStartBar + 1, Math.round((packet.loopEndBeats || 16) / beatsPerBar) + 1);

  return (
    <footer className="transport-bar">
      {/* Left: Transport Controls */}
      <div className="toolbar-group">
        <div className="transport-controls">
          <button
            className="tr-btn"
            title={syncMode === 'daw' ? 'Cubase側から操作してください' : '先頭に戻る'}
            disabled={!controlsInteractive}
            onClick={onRewind}
          >
            <SkipBack size={15} />
          </button>
          <button
            className="tr-btn"
            title="停止"
            disabled={!controlsInteractive}
            onClick={onStop}
          >
            <Square size={14} />
          </button>
          <button
            className={`tr-btn ${isPlaying ? 'playing' : ''}`}
            title={
              syncMode === 'daw'
                ? 'Cubaseの再生に自動追従中'
                : syncMode === 'standalone' && !synthReady
                  ? 'シンセ読み込み中...'
                  : '再生 / 一時停止 (Space)'
            }
            disabled={!controlsInteractive || (syncMode === 'standalone' && !synthReady)}
            onClick={onPlayPause}
          >
            {isPlaying ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <button
            className={`tr-btn ${packet.looping ? 'cycle-on' : ''}`}
            title="サイクル / ループ"
            disabled={syncMode === 'daw'}
            onClick={onToggleLoop}
          >
            <Repeat size={15} />
          </button>
        </div>

        <div
          style={{
            marginLeft: 6,
            paddingLeft: 10,
            borderLeft: '1px solid #323845',
            display: 'flex',
            flexDirection: 'column',
            gap: 2,
          }}
        >
          <span
            className="mono-label"
            style={{
              fontSize: 10,
              fontWeight: 700,
              color:
                syncMode === 'daw'
                  ? udpStatus.connected
                    ? '#22c55e'
                    : '#38bdf8'
                  : syncMode === 'simulator'
                    ? '#f59e0b'
                    : '#a78bfa',
            }}
          >
            {syncMode === 'daw'
              ? udpStatus.connected
                ? 'SLAVE · CUBASE'
                : 'SLAVE · IDLE'
              : syncMode === 'simulator'
                ? 'SIMULATED DAW'
                : 'LOCAL SYNTH'}
          </span>
          <span style={{ fontSize: 10, color: '#687387' }}>
            {syncMode === 'daw'
              ? `PKT #${udpStatus.packetsReceived}`
              : syncMode === 'simulator'
                ? 'クリックで小節シーク可'
                : synthReady
                  ? 'SoundFont Ready'
                  : 'Loading SF2...'}
          </span>
        </div>
      </div>

      {/* Center: Cubase Recessed LCD Rack */}
      <div className="lcd-rack">
        <div className="lcd-cell" style={{ minWidth: 118 }}>
          <span className="lcd-label">DAW Position</span>
          <span className={`lcd-value ${isPlaying ? 'emerald' : ''}`}>{dawPosText}</span>
        </div>

        <div className="lcd-cell" style={{ minWidth: 132 }}>
          <span className="lcd-label">TAB Position</span>
          <span className="lcd-value">
            {tabBarText}
            {resolvedPosition && resolvedPosition.repeatPass > 1 && (
              <span className="lcd-sub-pill">x{resolvedPosition.repeatPass}</span>
            )}
          </span>
        </div>

        <div className="lcd-cell" style={{ minWidth: 112 }}>
          <span className="lcd-label">Tempo (BPM)</span>
          {syncMode === 'simulator' ? (
            <input
              type="number"
              min={30}
              max={300}
              step={1}
              value={Math.round(packet.tempoBpm)}
              onChange={(e) => onSimTempoChange(Number(e.target.value) || 120)}
              style={{
                width: 82,
                background: 'transparent',
                border: 'none',
                borderBottom: '1px solid #38bdf8',
                fontFamily: 'var(--font-mono)',
                fontSize: 15,
                fontWeight: 600,
                color: '#38bdf8',
                outline: 'none',
              }}
            />
          ) : (
            <span className="lcd-value">{tempoText}</span>
          )}
        </div>

        <div className="lcd-cell" style={{ minWidth: 74 }}>
          <span className="lcd-label">Sign</span>
          <span className="lcd-value">{timeSigText}</span>
        </div>

        <div className="lcd-cell" style={{ minWidth: 134 }}>
          <span className="lcd-label">Cycle (Loop)</span>
          {syncMode === 'simulator' ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 1 }}>
              <span style={{ fontSize: 10, color: '#f59e0b' }}>L</span>
              <input
                type="number"
                min={1}
                max={999}
                value={loopStartBar}
                onChange={(e) => onSimLoopBarsChange(Math.max(1, Number(e.target.value) || 1), loopEndBar)}
                className="studio-input"
                style={{ width: 42, height: 20, padding: '0 4px', color: '#f59e0b' }}
              />
              <span style={{ fontSize: 10, color: '#f59e0b' }}>R</span>
              <input
                type="number"
                min={2}
                max={999}
                value={loopEndBar}
                onChange={(e) =>
                  onSimLoopBarsChange(loopStartBar, Math.max(loopStartBar + 1, Number(e.target.value) || 5))
                }
                className="studio-input"
                style={{ width: 42, height: 20, padding: '0 4px', color: '#f59e0b' }}
              />
            </div>
          ) : (
            <span className={`lcd-value ${packet.looping ? 'amber' : ''}`} style={{ fontSize: 13 }}>
              {packet.looping && packet.hasLoopRange
                ? `B${loopStartBar} → B${loopEndBar}`
                : 'OFF'}
            </span>
          )}
        </div>
      </div>

      {/* Right: Quick Keyboard Hint */}
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'flex-end',
          gap: 2,
          color: '#687387',
          fontSize: 10.5,
        }}
      >
        <span className="mono-label" style={{ fontSize: 10.5, color: '#9aa5b8' }}>
          PPQ {interpolatedDawBeats.toFixed(2)}
        </span>
        <span>Ctrl+O 開く · [ / ] 開始小節</span>
      </div>
    </footer>
  );
};
