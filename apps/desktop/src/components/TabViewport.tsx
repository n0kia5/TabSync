import React, { useEffect, useRef, useState } from 'react';
import * as alphaTab from '@coderline/alphatab';
import { Upload } from 'lucide-react';
import {
  interpolateTransportBeats,
  resolveDawBeatToScore,
  resolveLoopMasterBars,
} from '../core/syncEngine';
import { extractBarDescriptors, extractScoreInfo } from '../core/scoreDocument';
import type {
  BarDescriptor,
  LayoutModeChoice,
  LoadedScoreInfo,
  ResolvedScorePosition,
  SheetTheme,
  SyncSettings,
  SyncSourceMode,
  TimelineSegment,
  TransportPacket,
} from '../core/types';

export interface ScoreLoadRequest {
  id: number;
  fileKey: string;
  fileName: string;
  format: string;
  kind: 'binary' | 'alphatex';
  bytes?: Uint8Array;
  tex?: string;
}

interface TabViewportProps {
  loadRequest: ScoreLoadRequest | null;
  selectedTrackIndices: number[];
  zoom: number;
  layoutMode: LayoutModeChoice;
  sheetTheme: SheetTheme;
  syncMode: SyncSourceMode;
  syncSettings: SyncSettings;
  timeline: TimelineSegment[];
  latestTransportRef: React.MutableRefObject<{ packet: TransportPacket; receivedAt: number }>;
  onScoreParsed: (info: LoadedScoreInfo, bars: BarDescriptor[]) => void;
  onError: (message: string | null) => void;
  onBarClick: (masterBarIndex: number) => void;
  onFileDrop: (file: File) => void;
  onSynthStateChange: (playing: boolean, ready: boolean) => void;
  onResolvedPositionTick: (pos: ResolvedScorePosition, interpolatedDawBeats: number) => void;
  apiRef: React.MutableRefObject<alphaTab.AlphaTabApi | null>;
}

interface LoopBox {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

function applyThemeResources(settings: alphaTab.Settings, theme: SheetTheme): void {
  const res = settings.display.resources;
  if (theme === 'dark') {
    res.mainGlyphColor = new alphaTab.model.Color(232, 238, 248, 255);
    res.secondaryGlyphColor = new alphaTab.model.Color(156, 170, 192, 220);
    res.staffLineColor = new alphaTab.model.Color(74, 83, 102, 255);
    res.barSeparatorColor = new alphaTab.model.Color(102, 114, 138, 255);
    res.barNumberColor = new alphaTab.model.Color(56, 189, 248, 255);
    res.scoreInfoColor = new alphaTab.model.Color(232, 238, 248, 255);
  } else {
    res.mainGlyphColor = new alphaTab.model.Color(18, 22, 28, 255);
    res.secondaryGlyphColor = new alphaTab.model.Color(90, 98, 112, 210);
    res.staffLineColor = new alphaTab.model.Color(168, 174, 184, 255);
    res.barSeparatorColor = new alphaTab.model.Color(52, 58, 68, 255);
    res.barNumberColor = new alphaTab.model.Color(196, 36, 36, 255);
    res.scoreInfoColor = new alphaTab.model.Color(18, 22, 28, 255);
  }
}

export const TabViewport: React.FC<TabViewportProps> = ({
  loadRequest,
  selectedTrackIndices,
  zoom,
  layoutMode,
  sheetTheme,
  syncMode,
  syncSettings,
  timeline,
  latestTransportRef,
  onScoreParsed,
  onError,
  onBarClick,
  onFileDrop,
  onSynthStateChange,
  onResolvedPositionTick,
  apiRef,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const alphaTabElRef = useRef<HTMLDivElement | null>(null);
  const barHighlightRef = useRef<HTMLDivElement | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [loopBoxes, setLoopBoxes] = useState<LoopBox[]>([]);
  const [boundsVersion, setBoundsVersion] = useState(0);

  // Cached lookup from MasterBar index -> MasterBarBounds for O(1) 60fps cursor updates.
  const barBoundsMapRef = useRef<Map<number, any>>(new Map());
  const lastLoadMetaRef = useRef<{ fileKey: string; fileName: string; format: string }>({
    fileKey: 'demo',
    fileName: 'Demo',
    format: 'alphaTex',
  });
  const lastScrollTargetRef = useRef<number>(-1);
  const lastLoopKeyRef = useRef<string>('');

  // Keep latest reactive values in refs for the 60fps rAF loop.
  const timelineRef = useRef(timeline);
  timelineRef.current = timeline;
  const syncSettingsRef = useRef(syncSettings);
  syncSettingsRef.current = syncSettings;
  const syncModeRef = useRef(syncMode);
  syncModeRef.current = syncMode;
  const layoutModeRef = useRef(layoutMode);
  layoutModeRef.current = layoutMode;
  const onResolvedRef = useRef(onResolvedPositionTick);
  onResolvedRef.current = onResolvedPositionTick;
  const onBarClickRef = useRef(onBarClick);
  onBarClickRef.current = onBarClick;

  // Initialize alphaTab once.
  useEffect(() => {
    const el = alphaTabElRef.current;
    if (!el) return;

    const settings = new alphaTab.Settings();
    settings.core.useWorkers = false;
    settings.core.fontDirectory = '/alphatab/font/';
    settings.core.includeNoteBounds = false;
    settings.display.layoutMode =
      layoutMode === 'horizontal' ? alphaTab.LayoutMode.Horizontal : alphaTab.LayoutMode.Page;
    settings.display.scale = zoom;
    settings.player.enablePlayer = true;
    settings.player.playerMode = alphaTab.PlayerMode.EnabledAutomatic;
    settings.player.soundFont = '/alphatab/soundfont/sonivox.sf2';
    settings.player.scrollMode = alphaTab.ScrollMode.Continuous;
    if (scrollContainerRef.current) {
      settings.player.scrollElement = scrollContainerRef.current;
    }
    applyThemeResources(settings, sheetTheme);

    const api = new alphaTab.AlphaTabApi(el, settings);
    apiRef.current = api;

    const rebuildBoundsCache = () => {
      const map = new Map<number, any>();
      const lookup = api.boundsLookup;
      if (lookup && Array.isArray(lookup.staffSystems)) {
        for (const sys of lookup.staffSystems) {
          for (const mb of sys.bars) {
            map.set(mb.index, mb);
          }
        }
      }
      barBoundsMapRef.current = map;
      setBoundsVersion((v) => v + 1);
    };

    api.scoreLoaded.on((score) => {
      onError(null);
      const meta = lastLoadMetaRef.current;
      const bars = extractBarDescriptors(score);
      const info = extractScoreInfo(score, meta.fileKey, meta.fileName, meta.format);
      onScoreParsed(info, bars);
    });

    api.postRenderFinished.on(() => {
      rebuildBoundsCache();
    });

    api.error.on((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      onError(`TABの読み込み・描画エラー: ${msg}`);
    });

    api.playerReady.on(() => {
      onSynthStateChange(false, true);
    });

    api.playerStateChanged.on((e) => {
      onSynthStateChange(e.state === alphaTab.synth.PlayerState.Playing, true);
    });

    api.beatMouseDown.on((beat) => {
      const barIdx = beat?.voice?.bar?.index;
      if (typeof barIdx === 'number') {
        onBarClickRef.current(barIdx);
      }
    });

    return () => {
      api.destroy();
      apiRef.current = null;
      barBoundsMapRef.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load new score whenever loadRequest changes.
  useEffect(() => {
    const api = apiRef.current;
    if (!api || !loadRequest) return;

    lastLoadMetaRef.current = {
      fileKey: loadRequest.fileKey,
      fileName: loadRequest.fileName,
      format: loadRequest.format,
    };

    try {
      if (loadRequest.kind === 'alphatex' && loadRequest.tex !== undefined) {
        api.tex(loadRequest.tex);
      } else if (loadRequest.kind === 'binary' && loadRequest.bytes) {
        api.load(loadRequest.bytes);
      }
    } catch (err) {
      onError(`ファイルの解析に失敗しました: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [loadRequest, apiRef, onError]);

  // Update rendered tracks when user selects tracks.
  useEffect(() => {
    const api = apiRef.current;
    if (!api || !api.score || selectedTrackIndices.length === 0) return;

    const tracks = selectedTrackIndices
      .map((i) => api.score?.tracks[i])
      .filter((t): t is alphaTab.model.Track => Boolean(t));
    if (tracks.length > 0) {
      api.renderTracks(tracks);
    }
  }, [selectedTrackIndices, apiRef]);

  // Update scale, layout, and dark/paper sheet theme.
  useEffect(() => {
    const api = apiRef.current;
    if (!api) return;

    api.settings.display.scale = zoom;
    api.settings.display.layoutMode =
      layoutMode === 'horizontal' ? alphaTab.LayoutMode.Horizontal : alphaTab.LayoutMode.Page;
    applyThemeResources(api.settings, sheetTheme);
    api.updateSettings();
    api.render();
  }, [zoom, layoutMode, sheetTheme, apiRef]);

  // 60/120fps requestAnimationFrame loop driving the DAW playhead needle, active bar highlight,
  // auto-scroll, and Cubase Cycle/Loop overlay without causing per-frame React re-renders.
  useEffect(() => {
    let rafId = 0;
    let lastUiReport = 0;

    const frame = (now: number) => {
      rafId = requestAnimationFrame(frame);

      const mode = syncModeRef.current;
      const barEl = barHighlightRef.current;
      const headEl = playheadRef.current;
      if (mode === 'standalone') {
        if (barEl) barEl.classList.remove('visible');
        if (headEl) headEl.classList.remove('visible');
        if (lastLoopKeyRef.current !== '') {
          lastLoopKeyRef.current = '';
          setLoopBoxes([]);
        }
        return;
      }

      const { packet, receivedAt } = latestTransportRef.current;
      const settings = syncSettingsRef.current;
      const tl = timelineRef.current;

      const interpolatedBeats = interpolateTransportBeats(
        packet,
        receivedAt,
        now,
        settings.smoothInterpolation,
      );

      const resolved = resolveDawBeatToScore(
        interpolatedBeats,
        packet.tempoBpm,
        packet.timeSigNum,
        packet.timeSigDen,
        settings,
        tl,
      );

      // Throttle React LCD readout updates to ~20 Hz while cursor DOM updates stay at full 60/120 Hz.
      if (now - lastUiReport >= 48) {
        lastUiReport = now;
        onResolvedRef.current(resolved, interpolatedBeats);
      }

      // Compute loop bar highlight boxes when loop state or bounds change.
      if (settings.showLoopOverlay && packet.looping && packet.hasLoopRange && tl.length > 0) {
        const activeLoopBars = resolveLoopMasterBars(
          packet.loopStartBeats,
          packet.loopEndBeats,
          packet.tempoBpm,
          packet.timeSigNum,
          packet.timeSigDen,
          settings,
          tl,
        );
        const key = `${boundsVersion}:${Array.from(activeLoopBars).join(',')}`;
        if (key !== lastLoopKeyRef.current) {
          lastLoopKeyRef.current = key;
          const boxes: LoopBox[] = [];
          for (const barIdx of activeLoopBars) {
            const mb = barBoundsMapRef.current.get(barIdx);
            if (mb?.visualBounds) {
              boxes.push({
                key: `loop-${barIdx}`,
                x: mb.visualBounds.x,
                y: mb.visualBounds.y,
                w: mb.visualBounds.w,
                h: mb.visualBounds.h,
              });
            }
          }
          setLoopBoxes(boxes);
        }
      } else if (lastLoopKeyRef.current !== '') {
        lastLoopKeyRef.current = '';
        setLoopBoxes([]);
      }

      // Position active bar highlight and glowing playhead needle via GPU transform.
      const mbBounds = barBoundsMapRef.current.get(resolved.masterBarIndex);
      if (!mbBounds || !barEl || !headEl) {
        if (barEl) barEl.classList.remove('visible');
        if (headEl) headEl.classList.remove('visible');
        return;
      }

      const vb = mbBounds.visualBounds ?? mbBounds.realBounds;
      const rb = mbBounds.realBounds ?? vb;

      // Compute musical X coordinate: prefer beat-level bounds interpolation inside the bar
      // so dense 16th-note beats and sparse half-note beats align tightly with printed notes.
      let cursorX = rb.x + resolved.barFraction * rb.w;
      const primaryBarBounds = Array.isArray(mbBounds.bars) && mbBounds.bars.length > 0 ? mbBounds.bars[0] : null;
      const beats: any[] = primaryBarBounds?.beats ?? [];

      if (beats.length > 0) {
        const tick = resolved.alphaTabTick;
        let matched = false;
        for (let i = 0; i < beats.length; i++) {
          const b = beats[i];
          const bStart = b.beat?.absolutePlaybackStart ?? 0;
          const bDur = b.beat?.playbackDuration ?? 0;
          const bEnd = bStart + bDur;
          if (tick >= bStart && tick <= bEnd && bDur > 0) {
            const frac = (tick - bStart) / bDur;
            const nextBeat = beats[i + 1];
            const x0 = b.onNotesX ?? b.visualBounds?.x ?? rb.x;
            const x1 = nextBeat
              ? (nextBeat.onNotesX ?? nextBeat.visualBounds?.x ?? x0 + (b.visualBounds?.w ?? 0))
              : rb.x + rb.w;
            cursorX = x0 + frac * Math.max(0, x1 - x0);
            matched = true;
            break;
          }
        }
        if (!matched && tick < (beats[0].beat?.absolutePlaybackStart ?? 0)) {
          cursorX = beats[0].onNotesX ?? rb.x;
        }
      }

      barEl.classList.add('visible');
      barEl.style.transform = `translate3d(${vb.x}px, ${vb.y}px, 0)`;
      barEl.style.width = `${vb.w}px`;
      barEl.style.height = `${vb.h}px`;

      headEl.classList.add('visible');
      headEl.classList.toggle('recording', packet.recording);
      headEl.classList.toggle('pre-roll', !resolved.inScoreRange);
      headEl.style.transform = `translate3d(${cursorX}px, ${vb.y}px, 0)`;
      headEl.style.height = `${vb.h}px`;

      // Auto-scroll smoothly when playing (or when bar changes while synced).
      const scroller = scrollContainerRef.current;
      if (settings.autoScroll && scroller && packet.playing) {
        if (layoutModeRef.current === 'horizontal') {
          const targetLeft = Math.max(0, cursorX - scroller.clientWidth * 0.35);
          if (Math.abs(scroller.scrollLeft - targetLeft) > 80) {
            scroller.scrollTo({ left: targetLeft, behavior: 'smooth' });
          }
        } else {
          // Page layout: keep current staff system comfortably in the upper-middle band.
          const rowTop = vb.y;
          const viewTop = scroller.scrollTop;
          const viewBottom = viewTop + scroller.clientHeight;
          const marginTop = 80;
          const marginBottom = 140;
          if (
            (rowTop < viewTop + marginTop || rowTop + vb.h > viewBottom - marginBottom) &&
            lastScrollTargetRef.current !== rowTop
          ) {
            lastScrollTargetRef.current = rowTop;
            scroller.scrollTo({
              top: Math.max(0, rowTop - scroller.clientHeight * 0.25),
              behavior: 'smooth',
            });
          }
        }
      }
    };

    rafId = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(rafId);
  }, [latestTransportRef, boundsVersion]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) {
      setIsDragging(false);
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      onFileDrop(file);
    }
  };

  return (
    <div
      ref={scrollContainerRef}
      className={`viewport-container ${sheetTheme === 'paper' ? 'sheet-paper' : 'sheet-dark'} ${
        syncMode !== 'standalone' ? 'daw-cursor-active' : ''
      }`}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {isDragging && (
        <div className="drop-overlay">
          <Upload size={40} />
          <div style={{ fontSize: 16, fontWeight: 700 }}>
            TABファイルをドロップして読み込む
          </div>
          <div style={{ fontSize: 12, color: '#9aa5b8' }}>
            対応形式: Guitar Pro (.gp / .gp3 / .gp4 / .gp5 / .gpx) ・ TuxGuitar (.tg) ・ MusicXML (.xml / .mxl) ・ alphaTex
          </div>
        </div>
      )}

      <div className="sheet-stage">
        <div className="alphatab-host">
          <div ref={alphaTabElRef} />
          <div className="sync-overlay-layer">
            {loopBoxes.map((box) => (
              <div
                key={box.key}
                className="daw-loop-rect"
                style={{
                  transform: `translate3d(${box.x}px, ${box.y}px, 0)`,
                  width: box.w,
                  height: box.h,
                }}
              />
            ))}
            <div ref={barHighlightRef} className="daw-bar-highlight" />
            <div ref={playheadRef} className="daw-playhead-cursor">
              <div className="daw-playhead-head" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
