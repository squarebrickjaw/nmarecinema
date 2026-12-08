/**
 * Shared Discord Emoji Reaction Badge (`EmojiReactionBadge`)
 *
 * Renders either a custom Discord emoji image or a Unicode emoji alongside its
 * reaction tally in both `ChatMessageRow` and `PlaybillErrataDrawer`.
 */

interface EmojiReactionBadgeProps {
  emoji: string;
  emojiUrl?: string;
  count: number;
  iconSizeClass?: string;
  className?: string;
  countClassName?: string;
}

export function EmojiReactionBadge({
  emoji,
  emojiUrl,
  count,
  iconSizeClass = 'w-3.5 h-3.5',
  className = 'inline-flex items-center gap-1 px-1.5 py-0.5 text-[11px] bg-[#1E1A2F] border border-[#363052] font-mono tabular-nums text-[#DDD6FE]',
  countClassName = '',
}: EmojiReactionBadgeProps) {
  return (
    <span className={className}>
      {emojiUrl ? (
        <img
          src={emojiUrl}
          alt={emoji}
          title={emoji}
          loading="lazy"
          className={`${iconSizeClass} object-contain`}
        />
      ) : (
        <span>{emoji}</span>
      )}
      <span className={countClassName}>{count}</span>
    </span>
  );
}
