import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Flag,
  HelpCircle,
  Layers,
  Radio,
  RotateCcw,
} from 'lucide-react';
import { EditableNumericValue } from './EditableNumericValue';
import type {
  LoadedScoreInfo,
  SyncSettings,
  SyncSourceMode,
  UdpStatus,
} from '../core/types';

interface InspectorSidebarProps {
  syncMode: SyncSourceMode;
  udpStatus: UdpStatus;
  syncSettings: SyncSettings;
  scoreInfo: LoadedScoreInfo | null;
  selectedTrackIndices: number[];
  onUpdateSyncSettings: (patch: Partial<SyncSettings>) => void;
  onResetSyncSettings: () => void;
  onApplyUdpPort: (port: number) => void;
  onSelectTrack: (trackIndex: number, multiSelect: boolean) => void;
  onJumpToBar: (masterBarIndex: number) => void;
  onOpenCubaseGuide: () => void;
}

export const InspectorSidebar: React.FC<InspectorSidebarProps> = ({
  syncMode,
  udpStatus,
  syncSettings,
  scoreInfo,
  selectedTrackIndices,
  onUpdateSyncSettings,
  onResetSyncSettings,
  onApplyUdpPort,
  onSelectTrack,
  onJumpToBar,
  onOpenCubaseGuide,
}) => {
  const [openSync, setOpenSync] = useState(true);
  const [openTracks, setOpenTracks] = useState(true);
  const [openSections, setOpenSections] = useState(true);
  const [portInput, setPortInput] = useState(String(udpStatus.port));

  const ledClass =
    syncMode === 'simulator'
      ? 'sim'
      : syncMode === 'standalone'
        ? ''
        : udpStatus.bindError
          ? 'error'
          : udpStatus.connected
            ? 'connected'
            : 'waiting';

  const statusText =
    syncMode === 'simulator'
      ? 'DAW SIMULATOR ACTIVE'
      : syncMode === 'standalone'
        ? 'STANDALONE SYNTH'
        : udpStatus.bindError
          ? 'UDP BIND ERROR'
          : udpStatus.connected
            ? 'CUBASE VST3 LINKED'
            : `WAITING UDP :${udpStatus.port}`;

  return (
    <aside className="inspector">
      {/* DAW SYNC & CALIBRATION */}
      <div className="inspector-section">
        <button className="inspector-header" onClick={() => setOpenSync((v) => !v)}>
          <span className="inspector-header-left">
            <Radio size={13} />
            DAW Sync &amp; Calibration
          </span>
          {openSync ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>

        {openSync && (
          <div className="inspector-content">
            <div className="sync-card">
              <div className="sync-card-row">
                <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
                  <span className={`led-dot ${ledClass}`} />
                  <span className="mono-label" style={{ fontWeight: 700, fontSize: 11 }}>
                    {statusText}
                  </span>
                </div>
                <button
                  className="studio-btn icon-only"
                  title="Cubase VST3ブリッジ接続ガイド"
                  onClick={onOpenCubaseGuide}
                  style={{ width: 22, height: 22 }}
                >
                  <HelpCircle size={13} />
                </button>
              </div>

              {syncMode === 'daw' && (
                <div className="sync-card-row" style={{ marginTop: 2 }}>
                  <span className="ctrl-label">UDP Port</span>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <input
                      className="studio-input"
                      style={{ width: 68 }}
                      value={portInput}
                      onChange={(e) => setPortInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          const parsed = Number(portInput);
                          if (Number.isInteger(parsed) && parsed >= 1024 && parsed <= 65535) {
                            onApplyUdpPort(parsed);
                          }
                        }
                      }}
                    />
                    <button
                      className="studio-btn"
                      style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                      onClick={() => {
                        const parsed = Number(portInput);
                        if (Number.isInteger(parsed) && parsed >= 1024 && parsed <= 65535) {
                          onApplyUdpPort(parsed);
                        }
                      }}
                    >
                      Set
                    </button>
                  </div>
                </div>
              )}

              {udpStatus.bindError && syncMode === 'daw' && (
                <div style={{ fontSize: 10.5, color: '#fca5a5' }}>{udpStatus.bindError}</div>
              )}
            </div>

            {/* TAB Start Bar (DAW Count-in alignment) */}
            <div className="ctrl-row">
              <div>
                <div className="ctrl-label" style={{ color: '#d2dae8', fontWeight: 600 }}>
                  TAB開始小節 (DAW Bar)
                </div>
                <div style={{ fontSize: 10, color: '#687387' }}>
                  カウントイン分ずらす (例: 3小節開始)
                </div>
              </div>
              <div className="stepper">
                <button
                  onClick={() =>
                    onUpdateSyncSettings({
                      tabStartDawBar: Math.max(1, syncSettings.tabStartDawBar - 1),
                    })
                  }
                >
                  -
                </button>
                <EditableNumericValue
                  className="stepper-val"
                  value={syncSettings.tabStartDawBar}
                  min={1}
                  max={9999}
                  integer
                  formatDisplay={(v) => `Bar ${v}`}
                  formatEdit={(v) => String(v)}
                  onCommit={(v) => onUpdateSyncSettings({ tabStartDawBar: v })}
                />
                <button
                  onClick={() =>
                    onUpdateSyncSettings({
                      tabStartDawBar: syncSettings.tabStartDawBar + 1,
                    })
                  }
                >
                  +
                </button>
              </div>
            </div>

            {/* Fine Beat Offset */}
            <div className="ctrl-row">
              <span className="ctrl-label">拍オフセット (Beats)</span>
              <div className="stepper">
                <button
                  onClick={() =>
                    onUpdateSyncSettings({
                      offsetBeats: Math.round((syncSettings.offsetBeats - 0.25) * 100) / 100,
                    })
                  }
                >
                  -
                </button>
                <EditableNumericValue
                  className="stepper-val"
                  value={syncSettings.offsetBeats}
                  min={-1024}
                  max={1024}
                  formatDisplay={(v) => (v >= 0 ? `+${v}` : String(v))}
                  formatEdit={(v) => String(v)}
                  onCommit={(v) => onUpdateSyncSettings({ offsetBeats: v })}
                />
                <button
                  onClick={() =>
                    onUpdateSyncSettings({
                      offsetBeats: Math.round((syncSettings.offsetBeats + 0.25) * 100) / 100,
                    })
                  }
                >
                  +
                </button>
              </div>
            </div>

            {/* Latency Compensation */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div className="ctrl-row">
                <span className="ctrl-label">遅延補正 (Latency)</span>
                <div className="stepper">
                  <button
                    onClick={() =>
                      onUpdateSyncSettings({
                        offsetMs: Math.max(-500, syncSettings.offsetMs - 5),
                      })
                    }
                  >
                    -
                  </button>
                  <EditableNumericValue
                    className="stepper-val"
                    value={syncSettings.offsetMs}
                    min={-500}
                    max={500}
                    integer
                    formatDisplay={(v) => `${v >= 0 ? '+' : ''}${v} ms`}
                    formatEdit={(v) => String(v)}
                    onCommit={(v) => onUpdateSyncSettings({ offsetMs: v })}
                  />
                  <button
                    onClick={() =>
                      onUpdateSyncSettings({
                        offsetMs: Math.min(500, syncSettings.offsetMs + 5),
                      })
                    }
                  >
                    +
                  </button>
                </div>
              </div>
              <input
                type="range"
                className="studio-slider"
                min={-250}
                max={250}
                step={5}
                value={Math.max(-250, Math.min(250, syncSettings.offsetMs))}
                onChange={(e) => onUpdateSyncSettings({ offsetMs: Number(e.target.value) })}
              />
            </div>

            {/* Sync toggles */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, paddingTop: 2 }}>
              <label className="toggle-row">
                <span>リピート展開 (反復記号をDAW追従)</span>
                <input
                  type="checkbox"
                  checked={syncSettings.expandRepeats}
                  onChange={(e) => onUpdateSyncSettings({ expandRepeats: e.target.checked })}
                />
              </label>
              <label className="toggle-row">
                <span>自動スクロール (Auto Scroll)</span>
                <input
                  type="checkbox"
                  checked={syncSettings.autoScroll}
                  onChange={(e) => onUpdateSyncSettings({ autoScroll: e.target.checked })}
                />
              </label>
              <label className="toggle-row">
                <span>60fps スムーズ補間</span>
                <input
                  type="checkbox"
                  checked={syncSettings.smoothInterpolation}
                  onChange={(e) => onUpdateSyncSettings({ smoothInterpolation: e.target.checked })}
                />
              </label>
              <label className="toggle-row">
                <span>Cubaseサイクル範囲を表示</span>
                <input
                  type="checkbox"
                  checked={syncSettings.showLoopOverlay}
                  onChange={(e) => onUpdateSyncSettings({ showLoopOverlay: e.target.checked })}
                />
              </label>
            </div>

            <button
              className="studio-btn"
              style={{ width: '100%', height: 24, fontSize: 11 }}
              onClick={onResetSyncSettings}
            >
              <RotateCcw size={12} />
              オフセットをリセット
            </button>
          </div>
        )}
      </div>

      {/* TRACKS INSPECTOR */}
      <div className="inspector-section">
        <button className="inspector-header" onClick={() => setOpenTracks((v) => !v)}>
          <span className="inspector-header-left">
            <Layers size={13} />
            Tracks ({scoreInfo?.tracks.length ?? 0})
          </span>
          {openTracks ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>

        {openTracks && (
          <div className="inspector-content">
            <div style={{ fontSize: 10.5, color: '#687387' }}>
              クリックで切替 / Ctrl+クリックで複数トラック表示
            </div>
            <div className="track-list">
              {(scoreInfo?.tracks ?? []).map((track) => {
                const isSelected = selectedTrackIndices.includes(track.index);
                return (
                  <div
                    key={track.index}
                    className={`track-item ${isSelected ? 'selected' : ''}`}
                    onClick={(e) => onSelectTrack(track.index, e.ctrlKey || e.metaKey || e.shiftKey)}
                  >
                    <div
                      className="track-color-strip"
                      style={{ background: track.color }}
                    />
                    <div className="track-item-body">
                      <div className="track-item-top">
                        <span className="track-item-name">
                          {track.index + 1}. {track.name}
                        </span>
                        <span className="mono-label" style={{ fontSize: 10, color: '#9aa5b8' }}>
                          {track.isPercussion ? 'DRM' : `${track.stringCount}st`}
                        </span>
                      </div>
                      <div className="track-item-meta">{track.tuningLabel}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* SECTION MARKERS */}
      <div className="inspector-section">
        <button className="inspector-header" onClick={() => setOpenSections((v) => !v)}>
          <span className="inspector-header-left">
            <Flag size={13} />
            Markers ({scoreInfo?.sections.length ?? 0})
          </span>
          {openSections ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>

        {openSections && (
          <div className="inspector-content">
            {scoreInfo && scoreInfo.sections.length > 0 ? (
              <div className="section-list">
                {scoreInfo.sections.map((sec, i) => (
                  <button
                    key={`${sec.masterBarIndex}-${i}`}
                    className="section-btn"
                    onClick={() => onJumpToBar(sec.masterBarIndex)}
                  >
                    <span>{sec.text}</span>
                    <span className="section-bar-badge">Bar {sec.masterBarIndex + 1}</span>
                  </button>
                ))}
              </div>
            ) : (
              <div style={{ fontSize: 11, color: '#687387' }}>
                マーカー情報はありません
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
