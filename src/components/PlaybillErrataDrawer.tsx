/**
 * Compact Playbill & Evening Errata Modal (`PlaybillErrataDrawer`)
 *
 * Displayed as a viewport-contained overlay inside `ReplayTheater` (`Playback` & `Full Log` modes).
 * Uses a two-column side-by-side split on desktop (`lg:grid-cols-12`) so both the
 * film playbill and top Discord reactions remain visible without outer page scrolling:
 *   1. Left column: Compact horizontal film rows (`w-20` thumbnail + metadata + Letterboxd link)
 *   2. Right column: Evening Errata · Discord Reactions (totals, top emojis, and a
 *      clickable ranked list of most-reacted posts that jump to the chat log)
 */

import { ExternalLink, Smile, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { decodeHtmlEntities, formatDurationMs } from '../lib/formatters';
import { formatCopy, formatHostLabel, formatYearRuntime, strings } from '../locales';
import type { NormalizedChatMessage, PosterRenderMode, ScreeningNight } from '../types';
import { EmojiReactionBadge } from './EmojiReactionBadge';
import { PosterModeToggle } from './PosterModeToggle';
import { RetroPoster } from './RetroPoster';

interface PlaybillErrataDrawerProps {
  night: ScreeningNight;
  messages: NormalizedChatMessage[];
  isLoadingMessages: boolean;
  posterMode: PosterRenderMode;
  onChangePosterMode: (mode: PosterRenderMode) => void;
  onJumpToMessage: (msg: NormalizedChatMessage) => void;
  onClose?: () => void;
}

export function PlaybillErrataDrawer({
  night,
  messages,
  isLoadingMessages,
  posterMode,
  onChangePosterMode,
  onJumpToMessage,
  onClose,
}: PlaybillErrataDrawerProps) {
  const [showFilmNotes, setShowFilmNotes] = useState(true);
  const [showAllReacted, setShowAllReacted] = useState(false);

  const reactionErrata = useMemo(() => {
    let totalReactions = 0;
    const emojiTotals = new Map<string, { emoji: string; count: number; emojiUrl?: string }>();
    const reactedPosts: Array<{ msg: NormalizedChatMessage; totalReacts: number }> = [];

    for (const msg of messages) {
      if (!msg.reactions.length) continue;
      let postTotal = 0;
      for (const rx of msg.reactions) {
        const count = Math.max(1, rx.count || 1);
        postTotal += count;
        totalReactions += count;
        const existing = emojiTotals.get(rx.emoji);
        if (existing) {
          existing.count += count;
          if (!existing.emojiUrl && rx.emojiUrl) existing.emojiUrl = rx.emojiUrl;
        } else {
          emojiTotals.set(rx.emoji, { emoji: rx.emoji, count, emojiUrl: rx.emojiUrl });
        }
      }
      if (postTotal > 0) {
        reactedPosts.push({ msg, totalReacts: postTotal });
      }
    }

    reactedPosts.sort((a, b) => b.totalReacts - a.totalReacts || a.msg.offsetMs - b.msg.offsetMs);
    const topEmojis = Array.from(emojiTotals.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);

    return { totalReactions, topEmojis, reactedPosts };
  }, [messages]);

  const hostLabel = formatHostLabel(night.host, strings.replay.hostPrefix);

  return (
    <section
      className="snes-window w-full h-full lg:h-auto lg:max-h-[86dvh] flex flex-col overflow-hidden"
      aria-label={strings.replay.playbillSectionAria}
    >
      {/* Integrated Header: Title + Single Close Button + Display Controls */}
      <div className="shrink-0 px-3.5 py-2.5 sm:px-4 sm:py-3 border-b-2 border-[#2E2A45] bg-[#171524] flex flex-wrap lg:flex-nowrap items-start lg:items-center justify-between gap-2.5">
        <div className="min-w-0 space-y-0.5 flex-1 order-1">
          <div className="text-[11px] sm:text-xs text-[#A39EC2] flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono tabular-nums">
            <span className="text-[#F59E0B] font-semibold">{night.dateISO}</span>
            {hostLabel && (
              <>
                <span aria-hidden="true">·</span>
                <span>{hostLabel}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{formatCopy(strings.replay.featuresCount, { count: night.films.length })}</span>
          </div>
          <h2 className="font-display text-sm sm:text-base text-[#F59E0B] leading-snug line-clamp-2 lg:truncate">
            {night.nightTitle}
          </h2>
        </div>

        <div className="w-full lg:w-auto flex flex-wrap items-center justify-between lg:justify-end gap-2 sm:gap-2.5 shrink-0 order-3 lg:order-2">
          <button
            type="button"
            onClick={() => setShowFilmNotes((v) => !v)}
            className="text-xs text-[#F59E0B] hover:underline cursor-pointer whitespace-nowrap"
          >
            {showFilmNotes ? strings.replay.hideFilmNotes : strings.replay.showFilmNotes}
          </button>
          <PosterModeToggle mode={posterMode} onChange={onChangePosterMode} compact />
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label={strings.replay.closeDrawerAria}
            className="snes-btn px-2.5 py-1 text-xs whitespace-nowrap shrink-0 order-2 lg:order-3"
          >
            <X className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
            <span>{strings.replay.closeDrawerButton}</span>
          </button>
        )}
      </div>

      {/* Responsive Body: Single clean scroll stack on < lg; Side-by-Side Split on >= lg */}
      <div className="flex-[1_1_auto] min-h-0 overflow-y-auto lg:overflow-hidden flex flex-col lg:grid lg:grid-cols-12 lg:grid-rows-[minmax(0,1fr)] divide-y lg:divide-y-0 lg:divide-x divide-[#2E2A45]">
        {/* Left Column: Compact Horizontal Film Cards */}
        <div className="shrink-0 lg:shrink lg:col-span-5 lg:flex lg:flex-col lg:min-h-0 lg:overflow-y-auto p-3.5 sm:p-4 space-y-2.5">
          {night.films.map((film, idx) => {
            const yearRuntime = formatYearRuntime(
              film.year,
              film.runtimeMinutes,
              strings.replay.runtimeMinutes
            );
            return (
              <div
                key={`${film.title}_${idx}`}
                className="snes-inset p-2.5 flex items-start gap-3 min-w-0"
              >
                <RetroPoster
                  src={film.posterUrl}
                  title={film.title}
                  year={film.year}
                  mode={posterMode}
                  className="w-[64px] sm:w-[80px] aspect-[2/3] shrink-0 border border-[#3C3659]"
                />

                <div className="flex-1 min-w-0 space-y-1 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono tabular-nums">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[11px] font-semibold text-[#F59E0B] shrink-0">
                        {formatCopy(strings.replay.featureLabel, { number: idx + 1 })}
                      </span>
                      {yearRuntime && (
                        <span className="text-[11px] text-[#A39EC2] truncate">{yearRuntime}</span>
                      )}
                    </div>

                    {film.letterboxdUrl && (
                      <a
                        href={film.letterboxdUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[#F59E0B] hover:underline shrink-0"
                      >
                        <span>{strings.replay.letterboxdLink}</span>
                        <ExternalLink className="w-3 h-3" aria-hidden="true" />
                      </a>
                    )}
                  </div>

                  <h3 className="text-sm font-semibold text-[#F3EFE6] leading-snug line-clamp-2">
                    {film.title}
                  </h3>

                  {film.director && (
                    <p className="text-[11px] text-[#A39EC2] truncate">
                      {formatCopy(strings.replay.directorPrefix, { director: film.director })}
                    </p>
                  )}

                  {showFilmNotes && film.tagline && (
                    <p className="text-[11px] text-[#DDD6FE]/80 italic line-clamp-2 leading-snug">
                      &ldquo;{film.tagline}&rdquo;
                    </p>
                  )}

                  {showFilmNotes && film.overview && (
                    <p className="text-[11px] text-[#A39EC2] line-clamp-2 leading-relaxed">
                      {film.overview}
                    </p>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Right Column: Evening Errata (Summary, Top Emojis & Ranked Posts) */}
        <div className="shrink-0 lg:shrink lg:col-span-7 flex flex-col lg:min-h-0 p-3.5 sm:p-4 space-y-2.5">
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Smile className="w-4 h-4 text-[#F59E0B]" aria-hidden="true" />
              <h3 className="font-display text-xs sm:text-sm text-[#F59E0B]">
                {strings.replay.errataHeading}
              </h3>
            </div>
            {!isLoadingMessages && reactionErrata.reactedPosts.length > 0 && (
              <span className="text-xs font-mono tabular-nums text-[#A39EC2]">
                {formatCopy(strings.replay.errataSummary, {
                  totalReactions: reactionErrata.totalReactions.toLocaleString(),
                  reactedPosts: reactionErrata.reactedPosts.length.toLocaleString(),
                })}
              </span>
            )}
          </div>

          {isLoadingMessages ? (
            <p className="text-xs font-mono text-[#A39EC2]">{strings.replay.errataLoading}</p>
          ) : reactionErrata.reactedPosts.length === 0 ? (
            <p className="text-xs font-mono text-[#A39EC2]">{strings.replay.errataEmpty}</p>
          ) : (
            <div className="flex flex-col gap-2.5 lg:flex-[1_1_auto] lg:min-h-0">
              {reactionErrata.topEmojis.length > 0 && (
                <div className="shrink-0 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-mono text-[#A39EC2] mr-0.5">
                    {strings.replay.errataTopEmojisLabel}
                  </span>
                  {reactionErrata.topEmojis.map((rx) => (
                    <EmojiReactionBadge
                      key={rx.emoji}
                      emoji={rx.emoji}
                      emojiUrl={rx.emojiUrl}
                      count={rx.count}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] snes-inset font-mono tabular-nums text-[#DDD6FE]"
                      countClassName="text-[#F59E0B] font-semibold"
                    />
                  ))}
                </div>
              )}

              <div className="shrink-0 flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-[#DDD6FE]">
                  {strings.replay.errataTopPostsHeading}
                </span>
                {reactionErrata.reactedPosts.length > 6 && (
                  <button
                    type="button"
                    onClick={() => setShowAllReacted((v) => !v)}
                    className="text-xs text-[#F59E0B] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    {showAllReacted
                      ? formatCopy(strings.replay.errataShowTopPosts, { count: 6 })
                      : formatCopy(strings.replay.errataShowAllPosts, {
                          count: reactionErrata.reactedPosts.length,
                        })}
                  </button>
                )}
              </div>

              <div className="lg:flex-[1_1_auto] lg:min-h-0 lg:overflow-y-auto lg:pr-0.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(showAllReacted
                    ? reactionErrata.reactedPosts
                    : reactionErrata.reactedPosts.slice(0, 6)
                  ).map(({ msg, totalReacts }, rankIdx) => {
                    const snippet = msg.content
                      ? decodeHtmlEntities(msg.content)
                      : strings.replay.errataMediaOnly;
                    const reactCountText =
                      totalReacts === 1
                        ? strings.replay.errataReactSingle
                        : formatCopy(strings.replay.errataReactPlural, { count: totalReacts });

                    return (
                      <button
                        key={msg.id}
                        type="button"
                        onClick={() => onJumpToMessage(msg)}
                        title={strings.replay.errataJumpTooltip}
                        className="text-left snes-inset p-2.5 hover:border-[#F59E0B] transition-colors space-y-1 cursor-pointer flex flex-col justify-between"
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-[#F59E0B] font-semibold shrink-0">
                                #{rankIdx + 1}
                              </span>
                              <span
                                className="font-semibold truncate"
                                style={{ color: msg.authorColor }}
                              >
                                {decodeHtmlEntities(msg.authorName)}
                              </span>
                            </div>
                            <span className="text-[#A39EC2] shrink-0">
                              {formatDurationMs(msg.offsetMs)} ·{' '}
                              <span className="text-[#F59E0B] font-semibold">{reactCountText}</span>
                            </span>
                          </div>

                          <p className="text-xs font-mono text-[#F3EFE6] line-clamp-2 leading-snug">
                            {snippet}
                          </p>
                        </div>

                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {msg.reactions.map((rx, rIdx) => (
                            <EmojiReactionBadge
                              key={rIdx}
                              emoji={rx.emoji}
                              emojiUrl={rx.emojiUrl}
                              count={rx.count}
                            />
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
