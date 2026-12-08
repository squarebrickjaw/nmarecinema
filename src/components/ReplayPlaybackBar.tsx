/**
 * Unified Evening Timeline & Transport Deck (`ReplayPlaybackBar`)
 *
 * Shared identically across both `Playback` and `Full Log` modes inside `ReplayTheater`
 * so switching tabs keeps the exact same Play/Pause, Restart, -10s / +10s nudges,
 * waveform scrubber, crimson bookmark cue ticks, clock readout, and feature quick-jump strip.
 */

import { Minimize2, Pause, Play, RotateCcw } from 'lucide-react';
import React, { useCallback, useMemo, useRef } from 'react';
import { formatDurationMs } from '../lib/formatters';
import { formatCopy, strings } from '../locales';
import type { EveningBookmark, ReplayViewMode } from '../types';

interface ReplayPlaybackBarProps {
  mode: ReplayViewMode;
  theaterMode?: boolean;
  isPlaying: boolean;
  canPlayback: boolean;
  currentMs: number;
  durationMs: number;
  initialPlaybackMs: number;
  bins: number[];
  bookmarks: EveningBookmark[];
  onTogglePlay: () => void;
  onRestart: () => void;
  onNudge: (deltaMs: number) => void;
  onSeek: (targetMs: number, options?: { isDragging?: boolean }) => void;
  onJumpBookmark: (targetMs: number) => void;
  onExitTheaterMode?: () => void;
}

export function ReplayPlaybackBar({
  mode,
  theaterMode = false,
  isPlaying,
  canPlayback,
  currentMs,
  durationMs,
  initialPlaybackMs,
  bins,
  bookmarks,
  onTogglePlay,
  onRestart,
  onNudge,
  onSeek,
  onJumpBookmark,
  onExitTheaterMode,
}: ReplayPlaybackBarProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  const isPlayback = mode === 'playback';
  const safeDuration = Math.max(1000, durationMs);
  const maxBin = Math.max(1, ...bins);
  const progressPct = Math.min(100, Math.max(0, (currentMs / safeDuration) * 100));

  const sortedBookmarks = useMemo(
    () => [...bookmarks].sort((a, b) => a.offsetMs - b.offsetMs),
    [bookmarks]
  );
  let activeCueLabel: string | null = null;
  if (sortedBookmarks.length > 0) {
    if (currentMs < sortedBookmarks[0].offsetMs) {
      activeCueLabel = strings.replay.preShowCueLabel;
    } else {
      for (const bm of sortedBookmarks) {
        if (currentMs >= bm.offsetMs) {
          activeCueLabel = bm.label;
        }
      }
    }
  }

  const seekFromClientX = useCallback(
    (clientX: number, isDragging: boolean) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / Math.max(1, rect.width)));
      onSeek(Math.round(ratio * safeDuration), { isDragging });
    },
    [onSeek, safeDuration]
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    seekFromClientX(e.clientX, true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    seekFromClientX(e.clientX, true);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const statusBadgeText = isPlaying
    ? strings.replay.playbackPlayingBadge
    : isPlayback
      ? strings.replay.playbackPausedBadge
      : strings.replay.fullLogBadge;

  const clockReadout = (
    <div className="flex items-center gap-1.5 text-xs font-mono tabular-nums shrink-0">
      <span
        className={`px-1.5 py-0.5 border text-[10px] font-bold tracking-wider ${
          isPlaying
            ? 'bg-[#E11D48]/20 border-[#E11D48] text-[#FDA4AF]'
            : 'bg-[#141220] border-[#3C3659] text-[#A39EC2]'
        }`}
      >
        {statusBadgeText}
      </span>
      <span className="text-[#F59E0B] font-semibold">{formatDurationMs(currentMs)}</span>
      <span className="text-[#7E789E]">/</span>
      <span className="text-[#A39EC2]">{formatDurationMs(safeDuration)}</span>
    </div>
  );

  return (
    <div className="space-y-1.5">
      {/* Control Deck Row: Minimal HUD in Theater Focus, or Unified Transport */}
      {theaterMode ? (
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              disabled={!canPlayback}
              onClick={onTogglePlay}
              aria-label={isPlaying ? strings.replay.pauseButton : strings.replay.playButton}
              title={isPlaying ? strings.replay.pauseButton : strings.replay.playButton}
              className="snes-btn snes-btn-primary px-2 py-1 text-xs shrink-0"
            >
              {isPlaying ? (
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
              )}
            </button>
            {clockReadout}
          </div>

          {onExitTheaterMode && (
            <button
              type="button"
              onClick={onExitTheaterMode}
              aria-label={strings.replay.exitFocus}
              title={strings.replay.exitFocus}
              className="snes-btn px-2.5 py-1 text-xs whitespace-nowrap shrink-0"
            >
              <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              disabled={!canPlayback}
              onClick={onTogglePlay}
              className="snes-btn snes-btn-primary px-2.5 py-1 text-xs whitespace-nowrap shrink-0"
            >
              {isPlaying ? (
                <>
                  <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{strings.replay.pauseButton}</span>
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{strings.replay.playButton}</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={!canPlayback}
              onClick={onRestart}
              aria-label={strings.replay.restartButton}
              title={strings.replay.restartButtonTooltip}
              className="snes-btn px-2 py-1 text-xs whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
              <span className="hidden sm:inline">{strings.replay.restartButton}</span>
            </button>

            <button
              type="button"
              disabled={!canPlayback || currentMs <= 0}
              onClick={() => onNudge(-10000)}
              title={strings.replay.nudgeBackTooltip}
              className="snes-btn px-2 py-1 text-xs font-mono tabular-nums whitespace-nowrap shrink-0"
            >
              {strings.replay.nudgeBackButton}
            </button>

            <button
              type="button"
              disabled={!canPlayback || currentMs >= safeDuration}
              onClick={() => onNudge(10000)}
              title={strings.replay.nudgeForwardTooltip}
              className="snes-btn px-2 py-1 text-xs font-mono tabular-nums whitespace-nowrap shrink-0"
            >
              {strings.replay.nudgeForwardButton}
            </button>
          </div>

          {clockReadout}
        </div>
      )}

      {/* Unified Waveform Scrub Track */}
      <div
        ref={trackRef}
        role="slider"
        tabIndex={0}
        aria-label={
          isPlayback ? strings.replay.playbackScrubberAria : strings.replay.fullLogScrubberAria
        }
        aria-valuemin={0}
        aria-valuemax={Math.round(safeDuration / 1000)}
        aria-valuenow={Math.round(currentMs / 1000)}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 30000 : 10000;
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            onSeek(Math.min(safeDuration, currentMs + step), { isDragging: false });
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            onSeek(Math.max(0, currentMs - step), { isDragging: false });
          } else if (e.key === 'Home') {
            e.preventDefault();
            onRestart();
          } else if (e.key === ' ') {
            e.preventDefault();
            onTogglePlay();
          }
        }}
        className="snes-inset px-2 pt-1.5 pb-2 cursor-pointer relative select-none touch-none"
      >
        <div className="flex items-end gap-0.5 h-6 pointer-events-none">
          {bins.map((count, i) => {
            const binPct = ((i + 0.5) / bins.length) * 100;
            const passed = binPct <= progressPct;
            const heightPct = Math.max(16, Math.round((count / maxBin) * 100));
            return (
              <div
                key={i}
                className={`flex-1 transition-colors ${
                  passed ? 'bg-[#F59E0B]/85' : 'bg-[#3C3659]'
                }`}
                style={{ height: `${heightPct}%` }}
              />
            );
          })}
        </div>

        <div className="relative h-1.5 mt-1 bg-[#09080E] border border-[#2E2A45]">
          {initialPlaybackMs > 0 && (
            <div
              className="absolute inset-y-0 left-0 bg-[#2E2A45]/75 pointer-events-none"
              style={{
                width: `${Math.min(100, Math.max(0, (initialPlaybackMs / safeDuration) * 100))}%`,
              }}
            />
          )}
          <div
            className="absolute inset-y-0 left-0 bg-[#F59E0B] pointer-events-none"
            style={{ width: `${progressPct}%` }}
          />

          {sortedBookmarks.map((bm, i) => {
            const leftPct = Math.min(100, Math.max(0, (bm.offsetMs / safeDuration) * 100));
            return (
              <span
                key={`${bm.label}_${i}`}
                title={formatCopy(strings.replay.playbackBookmarkTooltip, {
                  label: bm.label,
                  time: formatDurationMs(bm.offsetMs),
                })}
                style={{ left: `${leftPct}%` }}
                className="absolute -top-1 -bottom-1 w-0.5 -translate-x-1/2 bg-[#E11D48] pointer-events-none"
              />
            );
          })}

          <div
            style={{ left: `${progressPct}%` }}
            className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-3 h-3.5 bg-[#F59E0B] border-2 border-[#FFFBEB] shadow-[0_0_0_2px_#09080E] pointer-events-none"
          />
        </div>
      </div>

      {/* Cue Indicator + Bookmark Quick Jumps (omitted in Theater Focus; wraps cleanly on mobile) */}
      {!theaterMode && (
        <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 sm:gap-2 text-[11px] font-mono text-[#A39EC2] min-w-0">
          <span className="shrink-0 truncate sm:max-w-[42%]">
            {activeCueLabel ? (
              <>
                <span className="text-[#7E789E]">{strings.replay.activeCuePrefix} </span>
                <span className="text-[#F3EFE6] font-medium">{activeCueLabel}</span>
              </>
            ) : (
              strings.replay.preShowCueLabel
            )}
          </span>

          {sortedBookmarks.length > 0 && (
            <div className="flex items-center gap-1.5 flex-wrap sm:flex-nowrap sm:overflow-x-auto flex-1 min-w-0 justify-start sm:justify-end">
              {sortedBookmarks.map((bm, i) => (
                <button
                  key={`${bm.label}_${i}`}
                  type="button"
                  onClick={() => onJumpBookmark(bm.offsetMs)}
                  className="px-1.5 py-0.5 text-[11px] snes-btn whitespace-nowrap shrink-0"
                >
                  <span className="max-w-[130px] truncate">{bm.label}</span>
                  <span className="tabular-nums text-[#F59E0B]">
                    {formatDurationMs(bm.offsetMs)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
