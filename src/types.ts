/**
 * Core Domain Types for Nightmare Cinema
 *
 * Shared across calendar views, the chat replay theater, the archivist importer,
 * and Firestore persistence helpers (`src/lib/firebase.ts`).
 */

export const HOST_OPTIONS = [
  'Jeff',
  'Matt',
  'Evan',
  'KT',
  'Ron',
  'Guest Spot',
  'April Fools',
  'Blank',
] as const;

export type HostOption = (typeof HOST_OPTIONS)[number];

export type PosterRenderMode = 'snes_16bit' | 'original';

export type ReplayViewMode = 'log' | 'playback';

export interface FilmEntry {
  title: string;
  year: number | null;
  director: string;
  runtimeMinutes: number | null;
  tagline: string;
  overview: string;
  posterUrl: string;
  letterboxdUrl: string;
  source?: string;
}

export interface EveningBookmark {
  label: string;
  offsetMs: number;
}

export interface ChatReaction {
  emoji: string;
  count: number;
  emojiUrl?: string;
}

export interface ChatAttachment {
  url: string;
  fileName: string;
}

export interface ChatReplyRef {
  authorName: string;
  snippet: string;
}

export interface NormalizedChatMessage {
  id: string;
  tsMs: number;
  offsetMs: number;
  authorName: string;
  authorColor: string;
  authorAvatarUrl?: string;
  isBot: boolean;
  content: string;
  customEmojis?: Record<string, string>;
  replyTo?: ChatReplyRef | null;
  attachments: ChatAttachment[];
  reactions: ChatReaction[];
}

export interface ScreeningNight {
  id: string;
  dateISO: string; // YYYY-MM-DD
  year: number;
  month: number; // 1-12
  nightTitle: string;
  host: HostOption;
  films: FilmEntry[];
  filmTitlesSearch: string;
  bookmarks: EveningBookmark[];
  totalMessages: number;
  durationMs: number;
  chunkCount: number;
  activityBins: number[]; // 60 buckets
  hasChatLog: boolean;
  driveFileId?: string;
  hostUid: string;
  hostName: string;
  isPublished: boolean;
  origin: 'cloud' | 'archive';
}

export interface MovieLookupCandidate {
  id: string;
  title: string;
  year: number | null;
  director: string;
  runtimeMinutes: number | null;
  tagline: string;
  overview: string;
  posterUrl: string;
  letterboxdUrl: string;
  source: 'tmdb' | 'itunes' | 'wikipedia' | 'letterboxd';
}

export interface ParsedDiscordLog {
  format: 'discrub_zip_html';
  channelName: string;
  guildName: string;
  messages: NormalizedChatMessage[];
  durationMs: number;
  activityBins: number[];
  firstTimestampMs: number;
  lastTimestampMs: number;
  bundledAssetCount?: number;
}
