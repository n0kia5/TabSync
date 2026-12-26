import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as alphaTab from '@coderline/alphatab';
import {
  FileMusic,
  FolderOpen,
  LayoutList,
  Moon,
  PanelLeft,
  Radio,
  Rows3,
  Sliders,
  Sun,
  Upload,
  Volume2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { DEMO_ALPHATEX } from './core/sampleTabs';
import { loadAllSyncProfiles, saveAllSyncProfiles } from './core/scoreDocument';
import { buildExpandedTimeline } from './core/syncEngine';
import {
  base64ToUint8Array,
  INITIAL_TRANSPORT,
  INITIAL_UDP_STATUS,
  isTauriRuntime,
  openTabFileDialog,
  readTabFilePath,
  setBackendUdpPort,
  subscribeTauriTransport,
  VirtualDawSimulator,
} from './core/transportClient';
import { convertTuxGuitarToAlphaTex } from './core/tuxGuitarParser';
import {
  DEFAULT_SYNC_SETTINGS,
  type BarDescriptor,
  type LayoutModeChoice,
  type LoadedScoreInfo,
  type ResolvedScorePosition,
  type SheetTheme,
  type SongSyncProfile,
  type SyncSettings,
  type SyncSourceMode,
  type TransportPacket,
  type UdpStatus,
} from './core/types';
import { CubaseGuideModal } from './components/CubaseGuideModal';
import { EditableNumericValue } from './components/EditableNumericValue';
import { InspectorSidebar } from './components/InspectorSidebar';
import { TabViewport, type ScoreLoadRequest } from './components/TabViewport';
import { TransportBar } from './components/TransportBar';

const SUPPORTED_EXT_LABEL: Record<string, string> = {
  gp: 'GP7/8',
  gp3: 'GP3',
  gp4: 'GP4',
  gp5: 'GP5',
  gpx: 'GP6',
  tg: 'TuxGuitar',
  xml: 'MusicXML',
  mxl: 'MusicXML',
  atex: 'alphaTex',
  alphatex: 'alphaTex',
};

export const App: React.FC = () => {
  const apiRef = useRef<alphaTab.AlphaTabApi | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const loadCounterRef = useRef(0);

  const [loadRequest, setLoadRequest] = useState<ScoreLoadRequest | null>(() => ({
    id: 1,
    fileKey: '__demo__',
    fileName: 'Midnight Studio Groove.atex',
    format: 'Demo',
    kind: 'alphatex',
    tex: DEMO_ALPHATEX,
  }));

  const [scoreInfo, setScoreInfo] = useState<LoadedScoreInfo | null>(null);
  const [bars, setBars] = useState<BarDescriptor[]>([]);
  const [selectedTrackIndices, setSelectedTrackIndices] = useState<number[]>([0]);

  const [syncMode, setSyncMode] = useState<SyncSourceMode>(() =>
    isTauriRuntime() ? 'daw' : 'simulator',
  );
  const [syncSettings, setSyncSettings] = useState<SyncSettings>(DEFAULT_SYNC_SETTINGS);
  const [zoom, setZoom] = useState(1.0);
  const [layoutMode, setLayoutMode] = useState<LayoutModeChoice>('page');
  const [sheetTheme, setSheetTheme] = useState<SheetTheme>('dark');
  const [showInspector, setShowInspector] = useState(true);
  const [showGuideModal, setShowGuideModal] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [dragHoverFileName, setDragHoverFileName] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);

  const [udpStatus, setUdpStatus] = useState<UdpStatus>(INITIAL_UDP_STATUS);
  const [displayPacket, setDisplayPacket] = useState<TransportPacket>(INITIAL_TRANSPORT);
  const [displayDawBeats, setDisplayDawBeats] = useState(0);
  const [resolvedPos, setResolvedPos] = useState<ResolvedScorePosition | null>(null);
  const [synthPlaying, setSynthPlaying] = useState(false);
  const [synthReady, setSynthReady] = useState(false);

  const profilesRef = useRef<Record<string, SongSyncProfile>>({});
  const latestTransportRef = useRef<{ packet: TransportPacket; receivedAt: number }>({
    packet: INITIAL_TRANSPORT,
    receivedAt: performance.now(),
  });
  const syncModeRef = useRef(syncMode);
  syncModeRef.current = syncMode;

  // Build expanded repeat timeline whenever score bars or repeat-expansion setting changes.
  const timeline = useMemo(
    () => buildExpandedTimeline(bars, syncSettings.expandRepeats),
    [bars, syncSettings.expandRepeats],
  );

  // Load persisted per-song sync profiles once on mount.
  useEffect(() => {
    loadAllSyncProfiles().then((profiles) => {
      profilesRef.current = profiles;
    });
  }, []);

  // Persist current song profile whenever offsets/tracks/zoom change.
  useEffect(() => {
    if (!scoreInfo || scoreInfo.fileKey === '__demo__') return;
    const nextProfile: SongSyncProfile = {
      tabStartDawBar: syncSettings.tabStartDawBar,
      offsetBeats: syncSettings.offsetBeats,
      offsetMs: syncSettings.offsetMs,
      expandRepeats: syncSettings.expandRepeats,
      selectedTrackIndices,
      zoom,
    };
    profilesRef.current[scoreInfo.fileKey] = nextProfile;
    const timer = window.setTimeout(() => {
      saveAllSyncProfiles(profilesRef.current);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [scoreInfo, syncSettings, selectedTrackIndices, zoom]);

  // Subscribe to Tauri UDP transport events from Cubase VST3 bridge.
  useEffect(() => {
    let cleanup = () => {};
    subscribeTauriTransport(
      (packet, receivedAt) => {
        if (syncModeRef.current === 'daw') {
          latestTransportRef.current = { packet, receivedAt };
        }
      },
      (status) => {
        setUdpStatus(status);
      },
    ).then((fn) => {
      cleanup = fn;
    });
    return () => cleanup();
  }, []);

  // Built-in Virtual DAW Simulator for testing / practice without Cubase open.
  const simulatorRef = useRef<VirtualDawSimulator | null>(null);
  useEffect(() => {
    const sim = new VirtualDawSimulator((packet, receivedAt) => {
      if (syncModeRef.current === 'simulator') {
        latestTransportRef.current = { packet, receivedAt };
      }
    });
    simulatorRef.current = sim;
    sim.startLoop();
    return () => {
      sim.stopLoop();
      simulatorRef.current = null;
    };
  }, []);

  // Stop synth playback if switching away from standalone synth mode.
  useEffect(() => {
    if (syncMode !== 'standalone' && apiRef.current && synthPlaying) {
      apiRef.current.pause();
    }
    if (syncMode !== 'simulator' && simulatorRef.current) {
      simulatorRef.current.setPlaying(false);
    }
  }, [syncMode, synthPlaying]);

  const loadTabBytes = useCallback(
    async (fileKey: string, fileName: string, extension: string, bytes: Uint8Array) => {
      setErrorMessage(null);
      const ext = extension.toLowerCase();
      loadCounterRef.current += 1;
      const reqId = loadCounterRef.current;

      try {
        if (ext === 'tg') {
          const { song, alphaTex } = await convertTuxGuitarToAlphaTex(bytes);
          setLoadRequest({
            id: reqId,
            fileKey,
            fileName,
            format: song.formatVersion.includes('2.0') ? 'TG 2.0' : 'TG 1.x',
            kind: 'alphatex',
            tex: alphaTex,
          });
        } else if (ext === 'atex' || ext === 'alphatex' || ext === 'txt') {
          const tex = new TextDecoder().decode(bytes);
          setLoadRequest({
            id: reqId,
            fileKey,
            fileName,
            format: 'alphaTex',
            kind: 'alphatex',
            tex,
          });
        } else {
          // Guitar Pro (.gp, .gp3, .gp4, .gp5, .gpx) & MusicXML (.xml, .mxl) handled natively by alphaTab
          setLoadRequest({
            id: reqId,
            fileKey,
            fileName,
            format: SUPPORTED_EXT_LABEL[ext] ?? ext.toUpperCase(),
            kind: 'binary',
            bytes,
          });
        }
      } catch (err) {
        setErrorMessage(
          `「${fileName}」の解析に失敗しました: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [],
  );

  const handleOpenFile = useCallback(async () => {
    if (isTauriRuntime()) {
      try {
        const payload = await openTabFileDialog();
        if (!payload) return;
        const bytes = base64ToUint8Array(payload.dataBase64);
        await loadTabBytes(payload.path, payload.fileName, payload.extension, bytes);
      } catch (err) {
        setErrorMessage(`ファイルを開けませんでした: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else {
      fileInputRef.current?.click();
    }
  }, [loadTabBytes]);

  const handleBrowserFileChange = useCallback(
    async (file: File) => {
      const buf = await file.arrayBuffer();
      const ext = file.name.includes('.') ? file.name.split('.').pop() ?? '' : '';
      await loadTabBytes(file.name, file.name, ext, new Uint8Array(buf));
    },
    [loadTabBytes],
  );

  const handleDroppedFilePaths = useCallback(
    async (paths: string[]) => {
      if (!paths || paths.length === 0) return;

      const supported = paths.find((p) => {
        const ext = p.includes('.') ? p.split('.').pop()?.toLowerCase() ?? '' : '';
        return ext in SUPPORTED_EXT_LABEL;
      });

      const targetPath = supported ?? paths[0];
      const ext = targetPath.includes('.') ? targetPath.split('.').pop()?.toLowerCase() ?? '' : '';
      if (!(ext in SUPPORTED_EXT_LABEL)) {
        setErrorMessage(
          `未対応のファイル形式です (.${ext || '?'})。Guitar Pro (.gp/.gp3/.gp4/.gp5/.gpx)・TuxGuitar (.tg)・MusicXML・alphaTex をドロップしてください。`,
        );
        return;
      }

      try {
        const payload = await readTabFilePath(targetPath);
        if (!payload) return;
        const bytes = base64ToUint8Array(payload.dataBase64);
        await loadTabBytes(payload.path, payload.fileName, payload.extension, bytes);
      } catch (err) {
        setErrorMessage(
          `ドロップされたファイルを開けませんでした: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [loadTabBytes],
  );

  // Subscribe to Tauri v2 native OS drag-and-drop events across the entire window.
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let active = true;
    let unlisten: (() => void) | null = null;

    import('@tauri-apps/api/webview')
      .then(({ getCurrentWebview }) =>
        getCurrentWebview().onDragDropEvent((event) => {
          if (!active) return;
          const payload = event.payload;
          if (payload.type === 'enter') {
            setIsDragOver(true);
            const first = payload.paths?.[0];
            if (first) {
              const name = first.split(/[\\/]/).pop() ?? first;
              setDragHoverFileName(name);
            }
          } else if (payload.type === 'over') {
            setIsDragOver(true);
          } else if (payload.type === 'leave') {
            setIsDragOver(false);
            setDragHoverFileName(null);
          } else if (payload.type === 'drop') {
            setIsDragOver(false);
            setDragHoverFileName(null);
            void handleDroppedFilePaths(payload.paths);
          }
        }),
      )
      .then((fn) => {
        if (!active) {
          fn();
        } else {
          unlisten = fn;
        }
      })
      .catch(() => {
        // Fallback to HTML5 drag-drop if native listener is unavailable.
      });

    return () => {
      active = false;
      unlisten?.();
    };
  }, [handleDroppedFilePaths]);

  const handleLoadDemo = useCallback(() => {
    loadCounterRef.current += 1;
    setErrorMessage(null);
    setLoadRequest({
      id: loadCounterRef.current,
      fileKey: '__demo__',
      fileName: 'Midnight Studio Groove.atex',
      format: 'Demo',
      kind: 'alphatex',
      tex: DEMO_ALPHATEX,
    });
  }, []);

  const handleScoreParsed = useCallback((info: LoadedScoreInfo, extractedBars: BarDescriptor[]) => {
    setScoreInfo(info);
    setBars(extractedBars);

    // Restore per-song profile if we have one saved.
    const saved = profilesRef.current[info.fileKey];
    if (saved) {
      setSyncSettings((prev) => ({
        ...prev,
        tabStartDawBar: saved.tabStartDawBar,
        offsetBeats: saved.offsetBeats,
        offsetMs: saved.offsetMs,
        expandRepeats: saved.expandRepeats,
      }));
      const validTracks = saved.selectedTrackIndices.filter((i) => i < info.tracks.length);
      setSelectedTrackIndices(validTracks.length > 0 ? validTracks : [0]);
      setZoom(saved.zoom || 1.0);
    } else {
      setSelectedTrackIndices([0]);
    }

    // Align simulator tempo to the newly loaded score for convenience.
    if (simulatorRef.current && info.tempoBpm > 0) {
      simulatorRef.current.setTempo(info.tempoBpm);
      simulatorRef.current.setBeats(0);
    }
  }, []);

  const handleSelectTrack = useCallback((trackIndex: number, multiSelect: boolean) => {
    setSelectedTrackIndices((prev) => {
      if (!multiSelect) return [trackIndex];
      if (prev.includes(trackIndex)) {
        return prev.length > 1 ? prev.filter((i) => i !== trackIndex) : prev;
      }
      return [...prev, trackIndex].sort((a, b) => a - b);
    });
  }, []);

  const handleJumpToBar = useCallback(
    (masterBarIndex: number) => {
      if (syncMode === 'simulator' && simulatorRef.current) {
        const seg = timeline.find((s) => s.masterBarIndex === masterBarIndex);
        if (seg) {
          const refBarBeats = timeline[0]?.beatsPerBar ?? 4;
          const startOffset = (syncSettings.tabStartDawBar - 1) * refBarBeats + syncSettings.offsetBeats;
          simulatorRef.current.setBeats(seg.linearStartBeat + startOffset);
        }
      } else if (syncMode === 'standalone' && apiRef.current?.score) {
        const mb = apiRef.current.score.masterBars[masterBarIndex];
        if (mb) {
          apiRef.current.tickPosition = mb.start;
        }
      }
    },
    [syncMode, timeline, syncSettings.tabStartDawBar, syncSettings.offsetBeats],
  );

  const handlePlayPause = useCallback(() => {
    if (syncMode === 'simulator' && simulatorRef.current) {
      simulatorRef.current.togglePlay();
    } else if (syncMode === 'standalone' && apiRef.current) {
      apiRef.current.playPause();
    }
  }, [syncMode]);

  const handleStop = useCallback(() => {
    if (syncMode === 'simulator' && simulatorRef.current) {
      simulatorRef.current.stopAndRewind();
    } else if (syncMode === 'standalone' && apiRef.current) {
      apiRef.current.stop();
    }
  }, [syncMode]);

  const handleRewind = useCallback(() => {
    if (syncMode === 'simulator' && simulatorRef.current) {
      simulatorRef.current.setBeats(0);
    } else if (syncMode === 'standalone' && apiRef.current) {
      apiRef.current.tickPosition = 0;
    }
  }, [syncMode]);

  const handleToggleLoop = useCallback(() => {
    if (syncMode === 'simulator' && simulatorRef.current) {
      const st = simulatorRef.current.getState();
      simulatorRef.current.setLoop(!st.looping);
    } else if (syncMode === 'standalone' && apiRef.current) {
      apiRef.current.isLooping = !apiRef.current.isLooping;
    }
  }, [syncMode]);

  const handleSimTempoChange = useCallback((bpm: number) => {
    simulatorRef.current?.setTempo(bpm);
  }, []);

  const handleSimLoopBarsChange = useCallback((startBar: number, endBar: number) => {
    if (!simulatorRef.current) return;
    const st = simulatorRef.current.getState();
    const beatsPerBar = st.timeSigNum * (4 / st.timeSigDen);
    simulatorRef.current.setLoop(true, (startBar - 1) * beatsPerBar, (endBar - 1) * beatsPerBar);
  }, []);

  const handleApplyUdpPort = useCallback(async (port: number) => {
    try {
      const updated = await setBackendUdpPort(port);
      if (updated) setUdpStatus(updated);
    } catch (err) {
      setErrorMessage(String(err));
    }
  }, []);

  const handleResolvedTick = useCallback(
    (pos: ResolvedScorePosition, interpolatedDawBeats: number) => {
      setResolvedPos(pos);
      setDisplayDawBeats(interpolatedDawBeats);
      setDisplayPacket(latestTransportRef.current.packet);
    },
    [],
  );

  // Studio keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        handleOpenFile();
      } else if (e.code === 'Space' && syncMode !== 'daw') {
        e.preventDefault();
        handlePlayPause();
      } else if (e.key === '[') {
        setSyncSettings((s) => ({ ...s, tabStartDawBar: Math.max(1, s.tabStartDawBar - 1) }));
      } else if (e.key === ']') {
        setSyncSettings((s) => ({ ...s, tabStartDawBar: s.tabStartDawBar + 1 }));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleOpenFile, handlePlayPause, syncMode]);

  return (
    <div
      className="studio-shell"
      onDragOver={(e) => {
        if (isTauriRuntime()) return;
        e.preventDefault();
        setIsDragOver(true);
      }}
      onDragLeave={(e) => {
        if (isTauriRuntime()) return;
        if (e.currentTarget === e.target) {
          setIsDragOver(false);
          setDragHoverFileName(null);
        }
      }}
      onDrop={(e) => {
        if (isTauriRuntime()) return;
        e.preventDefault();
        setIsDragOver(false);
        setDragHoverFileName(null);
        const file = e.dataTransfer.files?.[0];
        if (file) {
          void handleBrowserFileChange(file);
        }
      }}
    >
      {isDragOver && (
        <div className="drop-overlay">
          <Upload size={44} />
          <div style={{ fontSize: 17, fontWeight: 700 }}>
            TABファイルをドロップして読み込む
          </div>
          {dragHoverFileName && (
            <div className="mono-label" style={{ fontSize: 13, color: '#e0f4ff' }}>
              {dragHoverFileName}
            </div>
          )}
          <div style={{ fontSize: 12, color: '#9aa5b8' }}>
            対応形式: Guitar Pro (.gp / .gp3 / .gp4 / .gp5 / .gpx) ・ TuxGuitar (.tg) ・ MusicXML (.xml / .mxl) ・ alphaTex
          </div>
        </div>
      )}
      {/* Hidden browser file picker fallback */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".gp,.gp3,.gp4,.gp5,.gpx,.tg,.xml,.mxl,.atex,.alphatex"
        style={{ display: 'none' }}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleBrowserFileChange(f);
          e.target.value = '';
        }}
      />

      {/* TOP STUDIO TOOLBAR */}
      <header className="top-toolbar">
        <div className="toolbar-group">
          <div className="brand-mark">
            <div className="brand-logo">
              <FileMusic size={14} />
            </div>
            <div>
              <div className="brand-title">TABSYNC</div>
              <div className="brand-sub">DAW STUDIO</div>
            </div>
          </div>

          <button
            className={`studio-btn icon-only ${showInspector ? 'active' : ''}`}
            title="インスペクタ表示切替"
            onClick={() => setShowInspector((v) => !v)}
          >
            <PanelLeft size={15} />
          </button>

          <button className="studio-btn primary" onClick={handleOpenFile}>
            <FolderOpen size={14} />
            TABを開く
          </button>

          <button className="studio-btn" onClick={handleLoadDemo} title="内蔵デモTABを読み込む">
            Demo
          </button>
        </div>

        {/* Center Song Info LCD */}
        <div className="song-banner">
          <span className="format-pill">{scoreInfo?.format ?? 'READY'}</span>
          <span className="song-banner-title">{scoreInfo?.title ?? 'TABファイルをドロップまたは開く'}</span>
          {scoreInfo?.artist && <span className="song-banner-artist">— {scoreInfo.artist}</span>}
        </div>

        {/* Right Controls: Sync Mode, Layout, Zoom, Sheet Theme */}
        <div className="toolbar-group">
          <div className="segmented" title="同期ソース切替">
            <button
              className={syncMode === 'daw' ? 'active' : ''}
              onClick={() => setSyncMode('daw')}
            >
              <Radio size={12} />
              Cubase VST3
            </button>
            <button
              className={syncMode === 'simulator' ? 'active-amber' : ''}
              onClick={() => setSyncMode('simulator')}
            >
              <Sliders size={12} />
              DAW Sim
            </button>
            <button
              className={syncMode === 'standalone' ? 'active' : ''}
              onClick={() => setSyncMode('standalone')}
            >
              <Volume2 size={12} />
              Synth
            </button>
          </div>

          <button
            className={`studio-btn icon-only ${layoutMode === 'page' ? 'active' : ''}`}
            title="ページレイアウト"
            onClick={() => setLayoutMode('page')}
          >
            <LayoutList size={14} />
          </button>
          <button
            className={`studio-btn icon-only ${layoutMode === 'horizontal' ? 'active' : ''}`}
            title="横スクロールレイアウト"
            onClick={() => setLayoutMode('horizontal')}
          >
            <Rows3 size={14} />
          </button>

          <button
            className="studio-btn icon-only"
            title="縮小"
            onClick={() => setZoom((z) => Math.max(0.5, Math.round((z - 0.1) * 10) / 10))}
          >
            <ZoomOut size={14} />
          </button>
          <EditableNumericValue
            className="mono-label zoom-readout"
            value={Math.round(zoom * 100)}
            min={50}
            max={200}
            integer
            formatDisplay={(v) => `${v}%`}
            formatEdit={(v) => String(v)}
            onCommit={(pct) => setZoom(Math.round((pct / 100) * 100) / 100)}
          />
          <button
            className="studio-btn icon-only"
            title="拡大"
            onClick={() => setZoom((z) => Math.min(2.0, Math.round((z + 0.1) * 10) / 10))}
          >
            <ZoomIn size={14} />
          </button>

          <button
            className="studio-btn icon-only"
            title={sheetTheme === 'dark' ? '白紙譜面テーマへ切替' : 'ダーク譜面テーマへ切替'}
            onClick={() => setSheetTheme((t) => (t === 'dark' ? 'paper' : 'dark'))}
          >
            {sheetTheme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
          </button>
        </div>
      </header>

      {/* ERROR BANNER */}
      {errorMessage && (
        <div className="error-banner">
          <span>{errorMessage}</span>
          <button className="studio-btn" onClick={() => setErrorMessage(null)}>
            閉じる
          </button>
        </div>
      )}

      {/* MAIN STUDIO WORKSPACE */}
      <div className="workspace-body">
        {showInspector && (
          <InspectorSidebar
            syncMode={syncMode}
            udpStatus={udpStatus}
            syncSettings={syncSettings}
            scoreInfo={scoreInfo}
            selectedTrackIndices={selectedTrackIndices}
            onUpdateSyncSettings={(patch) => setSyncSettings((prev) => ({ ...prev, ...patch }))}
            onResetSyncSettings={() => setSyncSettings(DEFAULT_SYNC_SETTINGS)}
            onApplyUdpPort={handleApplyUdpPort}
            onSelectTrack={handleSelectTrack}
            onJumpToBar={handleJumpToBar}
            onOpenCubaseGuide={() => setShowGuideModal(true)}
          />
        )}

        <TabViewport
          loadRequest={loadRequest}
          selectedTrackIndices={selectedTrackIndices}
          zoom={zoom}
          layoutMode={layoutMode}
          sheetTheme={sheetTheme}
          syncMode={syncMode}
          syncSettings={syncSettings}
          timeline={timeline}
          latestTransportRef={latestTransportRef}
          onScoreParsed={handleScoreParsed}
          onError={setErrorMessage}
          onBarClick={handleJumpToBar}
          onFileDrop={handleBrowserFileChange}
          onSynthStateChange={(playing, ready) => {
            setSynthPlaying(playing);
            setSynthReady(ready);
          }}
          onResolvedPositionTick={handleResolvedTick}
          apiRef={apiRef}
        />
      </div>

      {/* BOTTOM CUBASE TRANSPORT BAR */}
      <TransportBar
        syncMode={syncMode}
        udpStatus={udpStatus}
        packet={displayPacket}
        interpolatedDawBeats={displayDawBeats}
        resolvedPosition={resolvedPos}
        synthPlaying={synthPlaying}
        synthReady={synthReady}
        onPlayPause={handlePlayPause}
        onStop={handleStop}
        onRewind={handleRewind}
        onToggleLoop={handleToggleLoop}
        onSimTempoChange={handleSimTempoChange}
        onSimLoopBarsChange={handleSimLoopBarsChange}
      />

      {showGuideModal && (
        <CubaseGuideModal port={udpStatus.port} onClose={() => setShowGuideModal(false)} />
      )}
    </div>
  );
};
