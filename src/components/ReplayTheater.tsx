/**
 * Chat Log Replay Theater (`ReplayTheater`)
 *
 * Interactive full-evening Discord chat viewer locked inside the visible viewport (`100dvh`).
 * Both `Playback` (default) and `Full Log` share one continuous movie clock (`playbackMs`),
 * waveform scrubber, Play/Pause/Restart/-10s/+10s deck, bookmark jumps, and Theater Focus HUD:
 *   1. `Playback` (Default) — Spoiler-free watch-along pre-loaded up to the first movie cue
 *      (`bookmarks[0].offsetMs`, or `00:00:00` if none), revealing messages as `playbackMs` advances.
 *   2. `Full Log` — Complete evening chat immediately visible while the scrubber and Play/Pause
 *      maintain the same ongoing movie timestamp and vertical scrolling browses history or future.
 */

import {
  ArrowDownToLine,
  ArrowLeft,
  ArrowUpToLine,
  ChevronDown,
  ChevronUp,
  Film,
  Maximize2,
  Play,
  Search,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatDurationMs } from '../lib/formatters';
import { formatCopy, formatHostLabel, strings } from '../locales';
import type {
  NormalizedChatMessage,
  PosterRenderMode,
  ReplayViewMode,
  ScreeningNight,
} from '../types';
import { ChatMessageRow } from './ChatMessageRow';
import { PlaybillErrataDrawer } from './PlaybillErrataDrawer';
import { ReplayPlaybackBar } from './ReplayPlaybackBar';

interface ReplayTheaterProps {
  night: ScreeningNight | null;
  messages: NormalizedChatMessage[];
  isLoadingMessages: boolean;
  logLoadError?: boolean;
  onRetryLoadLog?: () => void;
  posterMode: PosterRenderMode;
  onChangePosterMode: (mode: PosterRenderMode) => void;
  theaterMode: boolean;
  viewMode: ReplayViewMode;
  onChangeViewMode: (mode: ReplayViewMode) => void;
  isAdmin?: boolean;
  onToggleTheaterMode: () => void;
  onOpenCalendar: () => void;
  onOpenImporter: () => void;
}

export function ReplayTheater({
  night,
  messages,
  isLoadingMessages,
  logLoadError = false,
  onRetryLoadLog,
  posterMode,
  onChangePosterMode,
  theaterMode,
  viewMode,
  onChangeViewMode,
  isAdmin = false,
  onToggleTheaterMode,
  onOpenCalendar,
  onOpenImporter,
}: ReplayTheaterProps) {
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [chatFilter, setChatFilter] = useState('');
  const [showPlaybill, setShowPlaybill] = useState(false);
  const [showSearch, setShowSearch] = useState(false);

  const durationMs = useMemo(() => {
    if (night && night.durationMs > 0) return night.durationMs;
    if (messages.length > 0) return messages[messages.length - 1].offsetMs;
    return 60000;
  }, [night, messages]);

  const initialPlaybackMs = useMemo(() => {
    if (!night?.bookmarks?.length) return 0;
    const earliest = [...night.bookmarks].sort((a, b) => a.offsetMs - b.offsetMs)[0];
    return Math.min(durationMs, Math.max(0, earliest?.offsetMs ?? 0));
  }, [night?.bookmarks, durationMs]);

  const [playbackMs, setPlaybackMs] = useState(initialPlaybackMs);
  const [isPlaying, setIsPlaying] = useState(false);
  const [showJumpToCurrent, setShowJumpToCurrent] = useState(false);

  const feedRef = useRef<HTMLDivElement | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const isFollowingRef = useRef(true);
  const forceScrollOnSeekRef = useRef(true);
  const ignoreScrollSyncUntilRef = useRef(0);

  // Reset viewer state when switching between screening nights
  useEffect(() => {
    setIsPlaying(false);
    setHighlightedMsgId(null);
    setChatFilter('');
    setShowPlaybill(false);
    setShowSearch(false);
    setShowJumpToCurrent(false);
    isFollowingRef.current = true;
    forceScrollOnSeekRef.current = true;
    ignoreScrollSyncUntilRef.current = 0;
  }, [night?.id]);

  // Keep queued start aligned to the first movie cue when night or bookmarks resolve
  useEffect(() => {
    setIsPlaying(false);
    isFollowingRef.current = true;
    forceScrollOnSeekRef.current = true;
    setShowJumpToCurrent(false);
    setPlaybackMs(initialPlaybackMs);
  }, [night?.id, initialPlaybackMs]);

  // Close the overlay playbill drawer or exit Theater Focus with Escape
  useEffect(() => {
    if (showPlaybill && !theaterMode) {
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          setShowPlaybill(false);
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }

    if (theaterMode) {
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          onToggleTheaterMode();
        }
      };
      window.addEventListener('keydown', handleKeyDown);
      return () => window.removeEventListener('keydown', handleKeyDown);
    }
  }, [showPlaybill, theaterMode, onToggleTheaterMode]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  // Wall-clock playback ticker (runs across both Playback and Full Log)
  useEffect(() => {
    if (!isPlaying) return;

    let lastTick = performance.now();
    const timer = window.setInterval(() => {
      const now = performance.now();
      const delta = Math.max(0, now - lastTick);
      lastTick = now;

      setPlaybackMs((prev) => {
        const next = Math.min(durationMs, prev + delta);
        if (next >= durationMs) {
          setIsPlaying(false);
        }
        return next;
      });
    }, 200);

    return () => window.clearInterval(timer);
  }, [isPlaying, durationMs]);

  const modeMessages = useMemo(() => {
    if (viewMode !== 'playback') return messages;
    return messages.filter((m) => m.offsetMs <= playbackMs);
  }, [viewMode, messages, playbackMs]);

  const filteredMessages = useMemo(() => {
    const q = chatFilter.trim().toLowerCase();
    if (!q) return modeMessages;
    return modeMessages.filter(
      (m) =>
        m.content.toLowerCase().includes(q) ||
        m.authorName.toLowerCase().includes(q) ||
        (m.replyTo &&
          (m.replyTo.authorName.toLowerCase().includes(q) ||
            m.replyTo.snippet.toLowerCase().includes(q)))
    );
  }, [modeMessages, chatFilter]);

  // Latest message at or before the current movie clock (used to align Full Log view)
  const currentPlaybackMsgId = useMemo(() => {
    let latestId: string | null = null;
    for (let i = 0; i < filteredMessages.length; i += 1) {
      if (filteredMessages[i].offsetMs <= playbackMs) {
        latestId = filteredMessages[i].id;
      } else {
        break;
      }
    }
    return latestId;
  }, [filteredMessages, playbackMs]);

  const scrollToCurrentPlayback = useCallback(
    (behavior: ScrollBehavior = 'auto') => {
      const container = feedRef.current;
      if (!container) return;

      ignoreScrollSyncUntilRef.current = performance.now() + (behavior === 'smooth' ? 450 : 120);

      if (viewMode === 'playback') {
        container.scrollTo({ top: container.scrollHeight, behavior });
        return;
      }

      if (!currentPlaybackMsgId) {
        container.scrollTo({ top: 0, behavior });
        return;
      }

      const msgEl = container.querySelector<HTMLElement>(
        `[data-msg-id="${CSS.escape(currentPlaybackMsgId)}"]`
      );
      if (!msgEl) return;

      const containerRect = container.getBoundingClientRect();
      const msgRect = msgEl.getBoundingClientRect();
      const nextTop = Math.max(0, container.scrollTop + (msgRect.bottom - containerRect.bottom) + 12);
      container.scrollTo({ top: nextTop, behavior });
    },
    [viewMode, currentPlaybackMsgId]
  );

  // Follow the live playback clock in whichever mode is active unless the user scrolled away
  useEffect(() => {
    const container = feedRef.current;
    if (!container) return;

    if (forceScrollOnSeekRef.current || isFollowingRef.current) {
      forceScrollOnSeekRef.current = false;
      isFollowingRef.current = true;
      setShowJumpToCurrent(false);
      window.requestAnimationFrame(() => {
        scrollToCurrentPlayback('auto');
      });
    }
  }, [viewMode, filteredMessages.length, playbackMs, scrollToCurrentPlayback]);

  const highlightMessage = useCallback((msgId: string) => {
    const container = feedRef.current;
    if (container) {
      const msgEl = container.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(msgId)}"]`);
      if (msgEl) {
        const containerTop = container.getBoundingClientRect().top;
        const msgTop = msgEl.getBoundingClientRect().top;
        const nextTop = container.scrollTop + (msgTop - containerTop) - 24;
        ignoreScrollSyncUntilRef.current = performance.now() + 450;
        container.scrollTo({ top: Math.max(0, nextTop), behavior: 'smooth' });
      }
    }

    setHighlightedMsgId(msgId);
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedMsgId(null);
    }, 2200);
  }, []);

  const scrollToMessage = useCallback(
    (targetMsg: NormalizedChatMessage) => {
      const needsClockAdvance = viewMode === 'playback' && targetMsg.offsetMs > playbackMs;
      const isCurrentlyVisible =
        !needsClockAdvance && filteredMessages.some((m) => m.id === targetMsg.id);

      if (needsClockAdvance) {
        isFollowingRef.current = true;
        setShowJumpToCurrent(false);
        setPlaybackMs(targetMsg.offsetMs);
      } else if (viewMode === 'log') {
        isFollowingRef.current = false;
        setShowJumpToCurrent(filteredMessages.length > 0);
      }

      if (!isCurrentlyVisible && chatFilter.trim()) {
        setChatFilter('');
      }

      if (needsClockAdvance || (!isCurrentlyVisible && chatFilter.trim())) {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            highlightMessage(targetMsg.id);
          });
        });
        return;
      }
      highlightMessage(targetMsg.id);
    },
    [viewMode, playbackMs, filteredMessages, chatFilter, highlightMessage]
  );

  const handleFeedScroll = useCallback(() => {
    const container = feedRef.current;
    if (!container) return;
    if (performance.now() < ignoreScrollSyncUntilRef.current) return;

    if (viewMode === 'playback') {
      const distanceFromBottom =
        container.scrollHeight - container.clientHeight - container.scrollTop;
      const nearBottom = distanceFromBottom <= 64;
      isFollowingRef.current = nearBottom;
      setShowJumpToCurrent(!nearBottom && filteredMessages.length > 0);
      return;
    }

    if (filteredMessages.length === 0) return;

    let atCurrent = false;
    if (!currentPlaybackMsgId) {
      atCurrent = container.scrollTop <= 64;
    } else {
      const msgEl = container.querySelector<HTMLElement>(
        `[data-msg-id="${CSS.escape(currentPlaybackMsgId)}"]`
      );
      if (msgEl) {
        const containerRect = container.getBoundingClientRect();
        const msgRect = msgEl.getBoundingClientRect();
        const visibleBottomGap = msgRect.bottom - containerRect.bottom;
        atCurrent =
          visibleBottomGap <= 80 &&
          msgRect.bottom >= containerRect.top + 24 &&
          (visibleBottomGap >= -120 || container.scrollTop <= 32);
      }
    }

    isFollowingRef.current = atCurrent;
    setShowJumpToCurrent(!atCurrent);
  }, [viewMode, filteredMessages.length, currentPlaybackMsgId]);

  const handleSwitchMode = (nextMode: ReplayViewMode) => {
    if (nextMode === viewMode) return;
    forceScrollOnSeekRef.current = true;
    isFollowingRef.current = true;
    setShowJumpToCurrent(false);
    onChangeViewMode(nextMode);
  };

  const handleSeekPlayback = useCallback(
    (targetMs: number) => {
      const clamped = Math.min(durationMs, Math.max(0, targetMs));
      forceScrollOnSeekRef.current = true;
      isFollowingRef.current = true;
      setShowJumpToCurrent(false);
      setPlaybackMs(clamped);
      if (clamped >= durationMs) {
        setIsPlaying(false);
      }
    },
    [durationMs]
  );

  const handleRestartPlayback = useCallback(() => {
    setIsPlaying(false);
    forceScrollOnSeekRef.current = true;
    isFollowingRef.current = true;
    setShowJumpToCurrent(false);
    setPlaybackMs(initialPlaybackMs);
  }, [initialPlaybackMs]);

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => {
      if (!prev && playbackMs >= durationMs) {
        forceScrollOnSeekRef.current = true;
        isFollowingRef.current = true;
        setShowJumpToCurrent(false);
        setPlaybackMs(initialPlaybackMs);
      } else if (!prev) {
        forceScrollOnSeekRef.current = true;
        isFollowingRef.current = true;
        setShowJumpToCurrent(false);
        window.requestAnimationFrame(() => {
          scrollToCurrentPlayback('smooth');
        });
      }
      return !prev;
    });
  }, [playbackMs, durationMs, initialPlaybackMs, scrollToCurrentPlayback]);

  const handleNudgePlayback = useCallback(
    (deltaMs: number) => {
      handleSeekPlayback(playbackMs + deltaMs);
    },
    [handleSeekPlayback, playbackMs]
  );

  const handleScrollTop = useCallback(() => {
    ignoreScrollSyncUntilRef.current = performance.now() + 450;
    const alreadyAtTop = viewMode === 'log' && !currentPlaybackMsgId;
    isFollowingRef.current = alreadyAtTop;
    setShowJumpToCurrent(!alreadyAtTop && filteredMessages.length > 0);
    feedRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [viewMode, currentPlaybackMsgId, filteredMessages.length]);

  const handleScrollBottom = useCallback(() => {
    ignoreScrollSyncUntilRef.current = performance.now() + 450;
    const lastOffset = filteredMessages[filteredMessages.length - 1]?.offsetMs ?? 0;
    const isAtCurrent = viewMode === 'playback' || playbackMs >= lastOffset;
    isFollowingRef.current = isAtCurrent;
    setShowJumpToCurrent(!isAtCurrent && filteredMessages.length > 0);
    if (feedRef.current) {
      feedRef.current.scrollTo({ top: feedRef.current.scrollHeight, behavior: 'smooth' });
    }
  }, [viewMode, filteredMessages, playbackMs]);

  const handleJumpToCurrent = useCallback(() => {
    isFollowingRef.current = true;
    setShowJumpToCurrent(false);
    scrollToCurrentPlayback('smooth');
  }, [scrollToCurrentPlayback]);

  if (!night) {
    return (
      <div className="snes-window p-8 text-center space-y-4">
        <h2 className="font-display text-xl text-[#F59E0B]">{strings.replay.noSelectionTitle}</h2>
        <p className="text-sm text-[#A39EC2] max-w-md mx-auto">
          {strings.replay.noSelectionSubtitle}
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={onOpenCalendar}
            className="snes-btn snes-btn-primary px-4 py-2 text-sm whitespace-nowrap shrink-0"
          >
            {strings.replay.browseCalendarButton}
          </button>
          {isAdmin && (
            <button
              type="button"
              onClick={onOpenImporter}
              className="snes-btn px-4 py-2 text-sm whitespace-nowrap shrink-0"
            >
              {strings.replay.importDriveArchiveButton}
            </button>
          )}
        </div>
      </div>
    );
  }

  const bins = night.activityBins.length > 0 ? night.activityBins : new Array(60).fill(1);
  const hostLabel = formatHostLabel(night.host, strings.replay.hostPrefix);

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2.5">
      {!theaterMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenCalendar}
            className="snes-btn px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
            <span>{strings.replay.backToCalendar}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowPlaybill((v) => !v)}
            aria-expanded={showPlaybill}
            className="snes-btn px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
          >
            <Film className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
            <span>
              {showPlaybill
                ? strings.replay.hidePlaybillErrata
                : formatCopy(strings.replay.showPlaybillErrata, { count: night.films.length })}
            </span>
            {showPlaybill ? (
              <ChevronUp className="w-3.5 h-3.5 text-[#A39EC2]" aria-hidden="true" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 text-[#A39EC2]" aria-hidden="true" />
            )}
          </button>
        </div>
      )}

      {!theaterMode && showPlaybill && (
        <div
          className="fixed inset-0 z-50 bg-black/80 flex items-stretch lg:items-center justify-center p-0 lg:p-5"
          role="dialog"
          aria-modal="true"
          aria-label={strings.replay.playbillSectionAria}
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowPlaybill(false);
          }}
        >
          <div className="w-full h-[100dvh] lg:h-auto lg:max-h-[86dvh] lg:max-w-[1160px] flex flex-col min-h-0">
            <PlaybillErrataDrawer
              night={night}
              messages={messages}
              isLoadingMessages={isLoadingMessages}
              posterMode={posterMode}
              onChangePosterMode={onChangePosterMode}
              onClose={() => setShowPlaybill(false)}
              onJumpToMessage={(msg) => {
                setShowPlaybill(false);
                scrollToMessage(msg);
              }}
            />
          </div>
        </div>
      )}

      {/* Primary Focus: Viewport-Locked Unified Chat Theater */}
      <section
        className={`${
          theaterMode ? 'max-w-3xl mx-auto w-full' : 'w-full'
        } flex-1 min-h-0 flex flex-col`}
      >
        <div className="snes-window flex-1 min-h-0 flex flex-col overflow-hidden">
          <div className="p-2.5 sm:p-3 space-y-2 border-b-2 border-[#2E2A45] bg-[#171524] shrink-0">
            {/* Unified Mode Bar (Row 1) + Full-Width Evening Title (Row 2) */}
            {!theaterMode && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div
                    role="tablist"
                    aria-label={strings.replay.tabsAriaLabel}
                    className="flex items-center snes-inset p-1 gap-1"
                  >
                    {(
                      [
                        { id: 'playback', label: strings.replay.tabPlayback },
                        { id: 'log', label: strings.replay.tabFullLog },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={viewMode === tab.id}
                        onClick={() => handleSwitchMode(tab.id)}
                        className={`px-2.5 py-1 text-xs cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                          viewMode === tab.id
                            ? 'bg-[#F59E0B] text-[#111018] font-bold'
                            : 'text-[#A39EC2] hover:text-[#F3EFE6]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (showSearch && chatFilter.trim()) {
                          setChatFilter('');
                        }
                        setShowSearch((v) => !v);
                      }}
                      aria-expanded={showSearch || Boolean(chatFilter.trim())}
                      aria-label={strings.replay.searchToggleAria}
                      title={strings.replay.searchToggleTooltip}
                      className={`snes-btn px-2.5 py-1.5 text-xs whitespace-nowrap shrink-0 ${
                        showSearch || chatFilter.trim() ? 'border-[#F59E0B] text-[#F59E0B]' : ''
                      }`}
                    >
                      <Search className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>

                    <button
                      type="button"
                      onClick={onToggleTheaterMode}
                      aria-label={strings.replay.theaterFocus}
                      title={strings.replay.theaterFocus}
                      className="snes-btn px-2.5 py-1.5 text-xs whitespace-nowrap shrink-0"
                    >
                      <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  </div>
                </div>

                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#A39EC2] font-mono tabular-nums">
                    <span className="text-[#F59E0B] font-semibold">{night.dateISO}</span>
                    {hostLabel && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{hostLabel}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span>
                      {chatFilter.trim() || viewMode === 'playback'
                        ? formatCopy(strings.replay.msgsFiltered, {
                            filtered: filteredMessages.length.toLocaleString(),
                            total: messages.length.toLocaleString(),
                          })
                        : formatCopy(strings.replay.msgsTotal, {
                            total: messages.length.toLocaleString(),
                          })}
                    </span>
                  </div>
                  <h2 className="font-mono font-semibold text-sm sm:text-base text-[#F3EFE6] truncate">
                    {night.nightTitle}
                  </h2>
                </div>
              </div>
            )}

            {/* Unified Timeline & Scrubber Deck */}
            <ReplayPlaybackBar
              mode={viewMode}
              theaterMode={theaterMode}
              isPlaying={isPlaying}
              canPlayback={!isLoadingMessages && messages.length > 0}
              currentMs={playbackMs}
              durationMs={durationMs}
              initialPlaybackMs={initialPlaybackMs}
              bins={bins}
              bookmarks={night.bookmarks}
              onTogglePlay={handleTogglePlay}
              onRestart={handleRestartPlayback}
              onNudge={handleNudgePlayback}
              onSeek={handleSeekPlayback}
              onJumpBookmark={handleSeekPlayback}
              onExitTheaterMode={onToggleTheaterMode}
            />

            {/* Collapsible In-Chat Search Row */}
            {!theaterMode && (showSearch || Boolean(chatFilter.trim())) && (
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search
                    className="w-3.5 h-3.5 text-[#A39EC2] absolute left-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={chatFilter}
                    onChange={(e) => setChatFilter(e.target.value)}
                    placeholder={strings.replay.chatSearchPlaceholder}
                    className="w-full snes-inset pl-8 pr-3 py-1.5 text-xs text-[#F3EFE6] placeholder:text-[#7E789E]"
                  />
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={filteredMessages.length === 0}
                    onClick={handleScrollTop}
                    className="snes-btn px-2.5 py-1.5 text-xs whitespace-nowrap"
                    title={strings.replay.topButtonTooltip}
                  >
                    <ArrowUpToLine className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                    <span>{strings.replay.topButton}</span>
                  </button>
                  <button
                    type="button"
                    disabled={filteredMessages.length === 0}
                    onClick={handleScrollBottom}
                    className="snes-btn px-2.5 py-1.5 text-xs whitespace-nowrap"
                    title={strings.replay.bottomButtonTooltip}
                  >
                    <ArrowDownToLine className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
                    <span>{strings.replay.bottomButton}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Scrollable Message Feed + Floating Jump-to-Current Button */}
          <div className="relative flex flex-col flex-1 min-h-0">
            <div
              ref={feedRef}
              onScroll={handleFeedScroll}
              className="flex-1 min-h-0 overflow-y-auto p-2.5 sm:p-4 space-y-2.5 bg-[#12101B] font-mono"
            >
              {isLoadingMessages ? (
                <div className="h-full flex flex-col items-center justify-center text-center space-y-2 text-[#A39EC2]">
                  <p className="font-display text-sm text-[#F59E0B]">
                    {strings.replay.loadingLogTitle}
                  </p>
                  <p className="text-xs">{strings.replay.loadingLogSubtitle}</p>
                </div>
              ) : logLoadError && messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center space-y-3 p-6">
                  <p className="font-display text-base text-[#F59E0B]">
                    {strings.replay.loadErrorTitle}
                  </p>
                  <p className="text-sm text-[#A39EC2] max-w-md">
                    {strings.replay.loadErrorSubtitle}
                  </p>
                  {onRetryLoadLog && (
                    <button
                      type="button"
                      onClick={onRetryLoadLog}
                      className="snes-btn snes-btn-primary px-4 py-2 text-xs"
                    >
                      {strings.replay.retryLoadButton}
                    </button>
                  )}
                </div>
              ) : messages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center space-y-3 p-6">
                  <p className="font-display text-base text-[#F59E0B]">{strings.replay.noLogTitle}</p>
                  <p className="text-sm text-[#A39EC2] max-w-md">{strings.replay.noLogSubtitle}</p>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={onOpenImporter}
                      className="snes-btn snes-btn-primary px-4 py-2 text-xs"
                    >
                      {strings.replay.attachDriveZipButton}
                    </button>
                  )}
                </div>
              ) : modeMessages.length === 0 && viewMode === 'playback' ? (
                <div className="h-full flex flex-col items-center justify-center text-center space-y-3 p-6">
                  <p className="font-display text-base text-[#F59E0B]">
                    {formatCopy(strings.replay.playbackWaitingTitle, {
                      time: formatDurationMs(playbackMs),
                    })}
                  </p>
                  <p className="text-sm text-[#A39EC2] max-w-md">
                    {strings.replay.playbackWaitingSubtitle}
                  </p>
                  {!isPlaying && (
                    <button
                      type="button"
                      onClick={handleTogglePlay}
                      className="snes-btn snes-btn-primary px-4 py-2 text-xs"
                    >
                      <Play className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{strings.replay.playButton}</span>
                    </button>
                  )}
                </div>
              ) : filteredMessages.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center space-y-2 p-6 text-[#A39EC2]">
                  <p className="font-display text-sm text-[#F3EFE6]">
                    {strings.replay.noMatchingMessagesTitle}
                  </p>
                  <p className="text-xs max-w-sm">
                    {formatCopy(strings.replay.noMatchingMessagesSubtitle, {
                      total: modeMessages.length.toLocaleString(),
                    })}
                  </p>
                  <button
                    type="button"
                    onClick={() => setChatFilter('')}
                    className="snes-btn px-3 py-1.5 text-xs"
                  >
                    {strings.replay.clearFilterButton}
                  </button>
                </div>
              ) : (
                filteredMessages.map((msg) => (
                  <ChatMessageRow
                    key={msg.id}
                    message={msg}
                    isHighlighted={highlightedMsgId === msg.id}
                  />
                ))
              )}
            </div>

            {showJumpToCurrent && (
              <button
                type="button"
                onClick={handleJumpToCurrent}
                className="snes-btn snes-btn-primary px-3 py-1.5 text-xs whitespace-nowrap absolute bottom-3 right-3 z-10 shadow-lg"
              >
                <ArrowDownToLine className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{strings.replay.jumpToCurrentButton}</span>
              </button>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
