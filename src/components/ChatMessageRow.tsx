/**
 * Single Discord Message Row (`ChatMessageRow`)
 *
 * Renders an individual normalized Discord chat entry inside `ReplayTheater`:
 * reply snippet bar, avatar + colored display name + `[BOT]` badge, timestamp,
 * formatted markdown (`||spoilers||`, bold, italic, strike, inline code, links,
 * custom emojis), image/GIF/MP4 attachments, and reaction pills.
 */

import { ExternalLink } from 'lucide-react';
import React, { useState } from 'react';
import { decodeHtmlEntities, formatDurationMs } from '../lib/formatters';
import { strings } from '../locales';
import type { NormalizedChatMessage } from '../types';
import { EmojiReactionBadge } from './EmojiReactionBadge';

interface ChatMessageRowProps {
  message: NormalizedChatMessage;
  isHighlighted: boolean;
}

function SpoilerSpan({ text }: { text: string }) {
  const [revealed, setRevealed] = useState(false);
  return (
    <button
      type="button"
      onClick={() => setRevealed((prev) => !prev)}
      className={`px-1.5 py-0.5 text-xs transition-colors cursor-pointer ${
        revealed
          ? 'bg-[#2C2842] text-[#F3EFE6]'
          : 'bg-[#09080E] text-transparent hover:bg-[#191628] select-none'
      }`}
      title={revealed ? strings.replay.hideSpoilerTooltip : strings.replay.revealSpoilerTooltip}
    >
      {text}
    </button>
  );
}

function ChatMediaAttachment({ url, fileName }: { url: string; fileName: string }) {
  const [failed, setFailed] = useState(false);

  const extSource = `${fileName} ${url.split('?')[0]}`;
  const isBlobUrl = url.startsWith('blob:');
  const isVideoGif = /\.(mp4|webm|mov|gifv)(\b|$)/i.test(extSource);
  const isAnimatedImage =
    /\.(gif|webp|apng)(\b|$)/i.test(extSource) ||
    /[?&](?:format=gif|animated=true)/i.test(url);
  const isStaticImage =
    /\.(png|jpe?g|avif|svg)(\b|$)/i.test(extSource) ||
    /^data:image\//i.test(url) ||
    (isBlobUrl && !isVideoGif && !isAnimatedImage);

  if (failed || (!isVideoGif && !isAnimatedImage && !isStaticImage)) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 snes-inset text-xs font-mono text-[#F59E0B] hover:underline"
      >
        <span>{fileName}</span>
        <ExternalLink className="w-3 h-3" aria-hidden="true" />
      </a>
    );
  }

  if (isVideoGif) {
    return (
      <div className="relative border border-[#3C3659] bg-[#0E0D15] max-w-[min(280px,100%)] overflow-hidden">
        <video
          src={url}
          autoPlay
          loop
          muted
          playsInline
          preload="metadata"
          onError={() => setFailed(true)}
          className="max-h-52 w-full object-contain block"
        />
        <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 bg-[#111018]/85 border border-[#3C3659] text-[10px] font-mono text-[#F59E0B]">
          {strings.replay.gifBadge}
        </span>
      </div>
    );
  }

  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="relative block border border-[#3C3659] bg-[#0E0D15] max-w-[min(280px,100%)] overflow-hidden"
    >
      <img
        src={url}
        alt={fileName}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="block object-contain bg-[#0E0D15] max-h-52 max-w-full"
      />
      {isAnimatedImage && (
        <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 bg-[#111018]/85 border border-[#3C3659] text-[10px] font-mono text-[#F59E0B]">
          {strings.replay.gifBadge}
        </span>
      )}
    </a>
  );
}

function renderDiscordContent(
  content: string,
  customEmojis?: Record<string, string>
): React.ReactNode {
  const decodedContent = decodeHtmlEntities(content);
  const tokens = decodedContent.split(
    /(\|\|[^|]+\|\||\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*|~~[^~]+~~|https?:\/\/[^\s]+|:[a-zA-Z0-9_~-]+:)/g
  );
  return tokens.map((part, idx) => {
    if (!part) return null;
    if (customEmojis && /^:[a-zA-Z0-9_~-]+:$/.test(part) && customEmojis[part]) {
      return (
        <img
          key={idx}
          src={customEmojis[part]}
          alt={part}
          title={part}
          loading="lazy"
          className="inline-block w-5 h-5 object-contain align-text-bottom mx-0.5"
        />
      );
    }
    if (part.startsWith('||') && part.endsWith('||') && part.length > 4) {
      return <SpoilerSpan key={idx} text={part.slice(2, -2)} />;
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#FFFBEB]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={idx} className="italic text-[#DDD6FE]">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith('~~') && part.endsWith('~~') && part.length > 4) {
      return (
        <del key={idx} className="line-through text-[#A39EC2]">
          {part.slice(2, -2)}
        </del>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code key={idx} className="px-1 py-0.5 bg-[#0F0E17] font-mono text-xs text-[#FBBF24]">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('http://') || part.startsWith('https://')) {
      const match = part.match(/^(https?:\/\/[^\s]+?)([.,!?;:)\]]+)?$/);
      const href = match?.[1] ?? part;
      const trailing = match?.[2] ?? '';
      return (
        <React.Fragment key={idx}>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#F59E0B] underline hover:text-[#FDE68A] break-all"
          >
            {href}
          </a>
          {trailing}
        </React.Fragment>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const ChatMessageRow = React.memo(function ChatMessageRow({
  message,
  isHighlighted,
}: ChatMessageRowProps) {
  return (
    <article
      data-msg-id={message.id}
      data-offset-ms={message.offsetMs}
      className={`px-3 py-2 border transition-colors space-y-1 ${
        isHighlighted
          ? 'bg-[#251E38] border-[#F59E0B]'
          : 'bg-[#1A1727]/85 border-[#2B2640] hover:border-[#4B456E]'
      }`}
    >
      {message.replyTo && (
        <div className="text-[11px] text-[#A39EC2] pl-2 border-b border-[#29243D] pb-1 mb-1 truncate">
          {strings.replay.replyingToPrefix}{' '}
          <span className="font-semibold text-[#DDD6FE]">
            {decodeHtmlEntities(message.replyTo.authorName)}
          </span>
          : {decodeHtmlEntities(message.replyTo.snippet)}
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {message.authorAvatarUrl && (
            <img
              src={message.authorAvatarUrl}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              className="w-5 h-5 rounded-sm object-cover border border-[#3C3659] shrink-0"
            />
          )}
          <span className="text-sm font-semibold truncate" style={{ color: message.authorColor }}>
            {decodeHtmlEntities(message.authorName)}
          </span>
          {message.isBot && (
            <span className="text-[10px] font-mono text-[#A39EC2]">{strings.replay.botTag}</span>
          )}
        </div>
        <span className="text-[11px] font-mono tabular-nums text-[#7E789E] shrink-0">
          {formatDurationMs(message.offsetMs)}
        </span>
      </div>

      {message.content && (
        <p className="text-sm text-[#F3EFE6] leading-relaxed break-words whitespace-pre-wrap">
          {renderDiscordContent(message.content, message.customEmojis)}
        </p>
      )}

      {message.attachments.length > 0 && (
        <div className="pt-1 flex flex-wrap gap-2">
          {message.attachments.map((att, idx) => (
            <ChatMediaAttachment key={`${att.url}_${idx}`} url={att.url} fileName={att.fileName} />
          ))}
        </div>
      )}

      {message.reactions.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {message.reactions.map((rx, idx) => (
            <EmojiReactionBadge
              key={idx}
              emoji={rx.emoji}
              emojiUrl={rx.emojiUrl}
              count={rx.count}
              iconSizeClass="w-4 h-4"
              className="inline-flex items-center gap-1 px-1.5 py-0.5 text-xs bg-[#262338] border border-[#3D3759] font-mono tabular-nums text-[#DDD6FE]"
            />
          ))}
        </div>
      )}
    </article>
  );
});
