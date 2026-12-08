/**
 * Server-Side Google Drive Discrub HTML `.zip` Cache & Parser
 *
 * Downloads Discrub HTML `.zip` exports from Google Drive (via public link or an
 * Archivist's read-only Drive OAuth token), extracts bundled images/videos/avatars/emojis
 * into `archive_data/drive_cache/<fileId>/`, and writes normalized chat JSON + metadata.
 *
 * Bump `CURRENT_PARSER_VERSION` whenever message parsing changes so stale disk caches
 * are transparently rebuilt on the next request.
 */

import fs from 'fs';
import path from 'path';
import JSZip from 'jszip';
import { parse as parseHtml } from 'node-html-parser';
import type { HTMLElement as HtmlNode } from 'node-html-parser';
import {
  computeActivityBins,
  decodeHtmlEntities,
  pickColorForAuthor,
} from '../src/lib/formatters.ts';
import type {
  ChatAttachment,
  ChatReaction,
  NormalizedChatMessage,
} from '../src/types.ts';

export interface DriveArchiveMeta {
  parserVersion?: number;
  fileId: string;
  channelName: string;
  totalMessages: number;
  durationMs: number;
  firstTimestampMs: number;
  lastTimestampMs: number;
  activityBins: number[];
  extractedAssetCount: number;
}

const CURRENT_PARSER_VERSION = 2;

interface DiscrubUserInfo {
  username?: string;
  displayName?: string;
  avatarUrl?: string;
  roleColor?: string;
  bot?: boolean;
}

interface DiscrubExportData {
  page?: {
    current?: number;
    total?: number;
    baseFilename?: string;
  };
  users?: Record<string, DiscrubUserInfo>;
}

const MAX_DRIVE_ZIP_BYTES = 250 * 1024 * 1024;
const inFlightExtractions = new Map<string, Promise<DriveArchiveMeta>>();

export function isValidDriveFileId(rawId: string): boolean {
  return /^[a-zA-Z0-9_-]{15,80}$/.test(rawId);
}

function parseDiscordSnowflakeMs(id: string): number | null {
  if (!/^\d{17,20}$/.test(id)) return null;
  try {
    const ms = Number((BigInt(id) >> 22n) + 1420070400000n);
    if (ms >= 1420070400000 && ms <= 2208988800000) {
      return ms;
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeZipPath(baseDir: string, relPath: string): string {
  const cleaned = relPath.replace(/\\/g, '/').split('#')[0].split('?')[0].trim();
  const segments = (baseDir ? `${baseDir}/${cleaned}` : cleaned).split('/');
  const resolved: string[] = [];
  for (const seg of segments) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      resolved.pop();
    } else {
      resolved.push(seg);
    }
  }
  return resolved.join('/');
}

function getDirName(p: string): string {
  const idx = p.lastIndexOf('/');
  return idx >= 0 ? p.slice(0, idx) : '';
}

function sortDiscrubHtmlEntries(paths: string[]): string[] {
  return [...paths].sort((a, b) => {
    const pageA = a.match(/-page-(\d+)\.html$/i);
    const pageB = b.match(/-page-(\d+)\.html$/i);
    if (pageA && pageB) {
      return Number.parseInt(pageA[1], 10) - Number.parseInt(pageB[1], 10);
    }
    return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
  });
}

function normalizeEmojiCode(rawAlt: string, fallbackIndex: number): string {
  const cleaned = rawAlt.trim().replace(/\s+/g, '_');
  if (!cleaned) return `:emoji_${fallbackIndex}:`;
  if (cleaned.startsWith(':') && cleaned.endsWith(':') && cleaned.length >= 3) {
    return cleaned;
  }
  return `:${cleaned.replace(/^:+|:+$/g, '') || `emoji_${fallbackIndex}`}:`;
}

function isZipBuffer(buf: Buffer): boolean {
  return buf.byteLength >= 4 && buf[0] === 0x50 && buf[1] === 0x4b;
}

async function fetchDriveZipBuffer(fileId: string, driveAccessToken?: string): Promise<Buffer> {
  if (driveAccessToken) {
    const authRes = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
      {
        headers: { Authorization: `Bearer ${driveAccessToken}` },
        signal: AbortSignal.timeout(120000),
      }
    );
    if (authRes.ok) {
      const arr = await authRes.arrayBuffer();
      if (arr.byteLength > MAX_DRIVE_ZIP_BYTES) {
        throw new Error('Archive exceeds 250 MB limit.');
      }
      const buf = Buffer.from(arr);
      if (isZipBuffer(buf)) return buf;
    }
  }

  const publicUrl = `https://drive.usercontent.google.com/download?id=${encodeURIComponent(fileId)}&export=download&confirm=t`;
  const res = await fetch(publicUrl, {
    redirect: 'follow',
    headers: { 'User-Agent': 'NightmareCinemaArchive/1.0' },
    signal: AbortSignal.timeout(120000),
  });
  if (!res.ok) {
    throw new Error(
      `Google Drive returned HTTP ${res.status}. Make sure this .zip file is shared as "Anyone with the link can view".`
    );
  }
  const contentLength = Number(res.headers.get('content-length') ?? 0);
  if (contentLength > MAX_DRIVE_ZIP_BYTES) {
    throw new Error('Archive exceeds 250 MB limit.');
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.byteLength > MAX_DRIVE_ZIP_BYTES) {
    throw new Error('Archive exceeds 250 MB limit.');
  }
  if (!isZipBuffer(buf)) {
    throw new Error(
      'Google Drive did not return a valid .zip file. Confirm the file is a Discrub HTML .zip archive shared with "Anyone with the link can view".'
    );
  }
  return buf;
}

function parseSingleDiscrubHtmlPage(
  htmlText: string,
  baseDir: string,
  resolveAsset: (rawPath: string | null | undefined, pageDir: string) => string | null
): {
  messages: Array<Omit<NormalizedChatMessage, 'offsetMs'>>;
  channelName: string;
} {
  const root = parseHtml(htmlText, {
    blockTextElements: { script: true, noscript: true, style: true, pre: true },
  });

  let exportData: DiscrubExportData = {};
  const exportScript = root.getElementById('export-data');
  if (exportScript?.textContent) {
    try {
      exportData = JSON.parse(exportScript.textContent) as DiscrubExportData;
    } catch {
      // Ignore malformed export-data block
    }
  }

  const users = exportData.users ?? {};
  const titleText = decodeHtmlEntities(root.querySelector('title')?.textContent ?? '');
  const channelName =
    exportData.page?.baseFilename?.replace(/_/g, '-') ||
    titleText.replace(/\s*-\s*Page\s+\d+.*$/i, '').trim() ||
    'movie-night';

  const messageEls = root.querySelectorAll('.message');
  const results: Array<Omit<NormalizedChatMessage, 'offsetMs'>> = [];

  let lastAuthor: {
    name: string;
    color: string;
    avatarUrl?: string;
    isBot: boolean;
  } = {
    name: 'Drive-In Guest',
    color: pickColorForAuthor('Drive-In Guest'),
    isBot: false,
  };

  for (let i = 0; i < messageEls.length; i += 1) {
    const el = messageEls[i];
    const msgId =
      el.getAttribute('data-message-id') ||
      (el.id || '').replace(/^msg-/, '') ||
      `html_${baseDir}_${i}`;

    const snowflakeMs = parseDiscordSnowflakeMs(msgId);
    const tsText =
      el.querySelector('.message-header .timestamp')?.textContent?.trim() ||
      el.querySelector('.grouped-timestamp')?.textContent?.trim() ||
      el.querySelector('.timestamp')?.textContent?.trim() ||
      '';
    const parsedTs = tsText ? Date.parse(tsText) : Number.NaN;
    const visibleTsMs = Number.isFinite(parsedTs) ? parsedTs : null;
    const tsMs = snowflakeMs ?? visibleTsMs;
    if (tsMs === null) continue;

    const authorEl = el.querySelector('.message-header .author');
    const isGrouped = el.classList.contains('message-grouped') && !authorEl;

    let authorName = lastAuthor.name;
    let authorColor = lastAuthor.color;
    let authorAvatarUrl = lastAuthor.avatarUrl;
    let isBot = lastAuthor.isBot;

    if (!isGrouped && authorEl) {
      const userId = authorEl.getAttribute('data-user-id') ?? '';
      const userInfo = userId ? users[userId] : undefined;
      const rawName = decodeHtmlEntities(
        authorEl.textContent?.trim() ||
          userInfo?.displayName ||
          userInfo?.username ||
          'Drive-In Guest'
      );
      authorName = rawName.slice(0, 60);

      const styleAttr = authorEl.getAttribute('style') ?? '';
      const styleColorMatch = styleAttr.match(/color\s*:\s*(#[0-9a-fA-F]{6})/);
      const rawColor = userInfo?.roleColor || styleColorMatch?.[1] || '';
      authorColor =
        rawColor && /^#[0-9a-f]{6}$/i.test(rawColor.trim())
          ? rawColor.trim()
          : pickColorForAuthor(authorName);

      const avatarImgSrc =
        el.querySelector('.message-left img.avatar')?.getAttribute('src') || userInfo?.avatarUrl;
      authorAvatarUrl = resolveAsset(avatarImgSrc, baseDir) ?? undefined;
      isBot = Boolean(
        userInfo?.bot || el.querySelector('.message-header .bot-tag, .message-header .badge-bot')
      );

      lastAuthor = { name: authorName, color: authorColor, avatarUrl: authorAvatarUrl, isBot };
    }

    let replyTo: { authorName: string; snippet: string } | null = null;
    const replyBar = el.querySelector('.reply-bar');
    if (replyBar) {
      const replyAuthor = decodeHtmlEntities(
        replyBar.querySelector('.reply-author')?.textContent?.trim() || 'Member'
      );
      const replySnippet = decodeHtmlEntities(
        replyBar.querySelector('.reply-content')?.textContent?.trim() || '[attachment]'
      );
      replyTo = {
        authorName: replyAuthor.slice(0, 60),
        snippet: replySnippet.slice(0, 100),
      };
    }

    const customEmojis: Record<string, string> = {};
    let emojiCounter = 0;

    const serializeNode = (node: unknown): string => {
      if (!node || typeof node !== 'object') return '';
      const n = node as { nodeType?: number; rawText?: string; tagName?: string; childNodes?: unknown[] };
      // Text node (nodeType 3 in node-html-parser)
      if (n.nodeType === 3) {
        return decodeHtmlEntities(n.rawText ?? '');
      }
      if (n.nodeType !== 1) return '';

      const elem = node as HtmlNode;
      const tag = (elem.tagName ?? '').toLowerCase();

      if (tag === 'br') return '\n';

      if (tag === 'img') {
        const src = elem.getAttribute('src');
        const resolved = resolveAsset(src, baseDir);
        const alt = elem.getAttribute('alt') || elem.getAttribute('title') || '';
        if (resolved) {
          emojiCounter += 1;
          const code = normalizeEmojiCode(alt, emojiCounter);
          customEmojis[code] = resolved;
          return ` ${code} `;
        }
        return alt;
      }

      const inner = (elem.childNodes ?? []).map((child) => serializeNode(child)).join('');

      if (elem.classList.contains('spoiler') || elem.classList.contains('spoiler-revealed')) {
        return inner.trim() ? `||${inner.trim()}||` : '';
      }
      if (tag === 'strong' || tag === 'b') {
        return inner.trim() ? `**${inner}**` : '';
      }
      if (tag === 'em' || tag === 'i') {
        return inner.trim() ? `*${inner}*` : '';
      }
      if (tag === 'del' || tag === 's') {
        return inner.trim() ? `~~${inner}~~` : '';
      }
      if (tag === 'code') {
        return inner ? `\`${inner}\`` : '';
      }
      if (tag === 'a') {
        const href = elem.getAttribute('href') ?? '';
        if (href.startsWith('http://') || href.startsWith('https://')) {
          return href;
        }
        return inner;
      }
      return inner;
    };

    const textEl = el.querySelector('.message-text');
    let content = textEl ? serializeNode(textEl).replace(/[ \t]+\n/g, '\n').trim() : '';
    if (content === '(no content)') {
      content = '';
    }

    const attachments: ChatAttachment[] = [];
    const seenUrls = new Set<string>();
    const pushAttachment = (rawSrc: string | null | undefined, fileNameHint: string) => {
      const resolved = resolveAsset(rawSrc, baseDir);
      if (!resolved || seenUrls.has(resolved)) return;
      seenUrls.add(resolved);
      const cleanName =
        fileNameHint.trim() || rawSrc?.split('/').pop()?.split('?')[0] || 'media';
      attachments.push({ url: resolved, fileName: cleanName.slice(0, 80) });
    };

    const attContainer = el.querySelector('.attachments');
    if (attContainer) {
      for (const img of attContainer.querySelectorAll('img')) {
        pushAttachment(img.getAttribute('src'), img.getAttribute('alt') || 'attachment.jpg');
      }
      for (const vid of attContainer.querySelectorAll('video')) {
        const src = vid.getAttribute('src') || vid.querySelector('source')?.getAttribute('src');
        pushAttachment(src, src?.split('/').pop() || 'attachment.mp4');
      }
      for (const link of attContainer.querySelectorAll('a.attachment-name')) {
        const href = link.getAttribute('href');
        const label = link.textContent?.trim() || 'attachment';
        pushAttachment(href, label);
      }
    }

    const embedContainer = el.querySelector('.embeds');
    if (embedContainer) {
      for (const vid of embedContainer.querySelectorAll('video')) {
        const src = vid.getAttribute('src') || vid.querySelector('source')?.getAttribute('src');
        pushAttachment(src, src?.split('/').pop() || 'embed.mp4');
      }
      for (const img of embedContainer.querySelectorAll('img')) {
        if (!img.classList.contains('embed-author-icon')) {
          pushAttachment(
            img.getAttribute('src'),
            img.getAttribute('alt') || img.getAttribute('src')?.split('/').pop() || 'embed.jpg'
          );
        }
      }
      if (!content && attachments.length === 0) {
        const link = embedContainer.querySelector('.embed-title a');
        const title = decodeHtmlEntities(
          link?.textContent?.trim() ||
            embedContainer.querySelector('.embed-title')?.textContent?.trim() ||
            ''
        );
        const href = link?.getAttribute('href') || '';
        content = [title, href].filter(Boolean).join(' — ');
      }
    }

    const reactions: ChatReaction[] = [];
    for (const rxEl of el.querySelectorAll('.reactions .reaction')) {
      const countEl = rxEl.querySelector('.reaction-count');
      const countText = countEl?.textContent?.trim() || '1';
      const count = Math.max(1, Number.parseInt(countText, 10) || 1);
      const rxImg = rxEl.querySelector('img');
      if (rxImg) {
        const label = normalizeEmojiCode(
          rxImg.getAttribute('alt') || rxImg.getAttribute('title') || 'emoji',
          reactions.length + 1
        );
        const emojiUrl = resolveAsset(rxImg.getAttribute('src'), baseDir) ?? undefined;
        reactions.push({ emoji: label, count, emojiUrl });
      } else {
        const emojiKey = rxEl.getAttribute('data-emoji-key')?.trim();
        let emoji = emojiKey || '';
        if (!emoji) {
          const rawText = rxEl.textContent ?? '';
          emoji = rawText.replace(countText, '').trim() || '👍';
        }
        reactions.push({ emoji: emoji.slice(0, 32), count });
      }
    }

    if (!content && attachments.length === 0 && reactions.length === 0) {
      continue;
    }

    results.push({
      id: msgId,
      tsMs,
      authorName,
      authorColor,
      authorAvatarUrl,
      isBot,
      content: content.slice(0, 2000),
      customEmojis: Object.keys(customEmojis).length > 0 ? customEmojis : undefined,
      replyTo,
      attachments: attachments.slice(0, 6),
      reactions: reactions.slice(0, 8),
    });
  }

  return { messages: results, channelName };
}

export async function ensureDriveArchiveCached(
  archiveRootDir: string,
  fileId: string,
  driveAccessToken?: string
): Promise<DriveArchiveMeta> {
  if (!isValidDriveFileId(fileId)) {
    throw new Error('Invalid Google Drive file ID.');
  }

  const cacheDir = path.resolve(archiveRootDir, 'drive_cache', fileId);
  const metaPath = path.resolve(cacheDir, 'meta.json');
  const messagesPath = path.resolve(cacheDir, 'messages.json');

  if (fs.existsSync(metaPath) && fs.existsSync(messagesPath)) {
    try {
      const cachedMeta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as DriveArchiveMeta;
      if (cachedMeta.parserVersion === CURRENT_PARSER_VERSION) {
        return cachedMeta;
      }
    } catch {
      // Re-extract if corrupted
    }
  }

  const existingPromise = inFlightExtractions.get(fileId);
  if (existingPromise) {
    return existingPromise;
  }

  const work = (async (): Promise<DriveArchiveMeta> => {
    const zipBuffer = await fetchDriveZipBuffer(fileId, driveAccessToken);
    const zip = await JSZip.loadAsync(zipBuffer);

    const entries = Object.values(zip.files).filter(
      (entry) =>
        !entry.dir &&
        !entry.name.startsWith('__MACOSX/') &&
        !entry.name.split('/').pop()?.startsWith('.')
    );

    const htmlPaths = sortDiscrubHtmlEntries(
      entries
        .map((e) => e.name)
        .filter((name) => {
          const lower = name.toLowerCase();
          const base = lower.split('/').pop() ?? '';
          return (lower.endsWith('.html') || lower.endsWith('.htm')) && base !== 'readme.html';
        })
    );

    if (htmlPaths.length === 0) {
      throw new Error(
        'No Discrub HTML pages were found inside this .zip file. Only Discrub HTML .zip archives are supported.'
      );
    }

    const filesDir = path.resolve(cacheDir, 'files');
    fs.mkdirSync(filesDir, { recursive: true });

    const assetPathLookup = new Map<string, string>();
    let extractedAssetCount = 0;

    for (const entry of entries) {
      const lower = entry.name.toLowerCase();
      if (lower.endsWith('.html') || lower.endsWith('.htm')) continue;

      const normalized = normalizeZipPath('', entry.name);
      if (!normalized) continue;

      const destPath = path.resolve(filesDir, normalized);
      if (!destPath.startsWith(filesDir + path.sep)) continue;

      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      const data = await entry.async('nodebuffer');
      fs.writeFileSync(destPath, data);
      extractedAssetCount += 1;

      const publicUrl = `/api/drive-archive/${encodeURIComponent(fileId)}/media/${normalized
        .split('/')
        .map((seg) => encodeURIComponent(seg))
        .join('/')}`;
      assetPathLookup.set(normalized, publicUrl);
      try {
        const decoded = decodeURIComponent(normalized);
        if (decoded !== normalized) assetPathLookup.set(decoded, publicUrl);
      } catch {
        // Ignore invalid URI encoding in zip entry names
      }
    }

    const resolveAsset = (rawPath: string | null | undefined, pageDir: string): string | null => {
      if (!rawPath) return null;
      const trimmed = rawPath.trim();
      if (!trimmed) return null;
      if (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('data:image/')) {
        return trimmed;
      }

      const candidates = [normalizeZipPath(pageDir, trimmed), normalizeZipPath('', trimmed)];
      try {
        const dec = decodeURIComponent(trimmed);
        if (dec !== trimmed) {
          candidates.push(normalizeZipPath(pageDir, dec), normalizeZipPath('', dec));
        }
      } catch {
        // Ignore invalid URI sequence
      }

      for (const c of candidates) {
        const hit = assetPathLookup.get(c);
        if (hit) return hit;
      }
      return null;
    };

    const rawMessages: Array<Omit<NormalizedChatMessage, 'offsetMs'>> = [];
    let channelName = 'movie-night';

    for (const htmlPath of htmlPaths) {
      const entry = zip.file(htmlPath);
      if (!entry) continue;
      const htmlText = await entry.async('string');
      const parsedPage = parseSingleDiscrubHtmlPage(htmlText, getDirName(htmlPath), resolveAsset);
      if (parsedPage.channelName && channelName === 'movie-night') {
        channelName = parsedPage.channelName;
      }
      rawMessages.push(...parsedPage.messages);
    }

    if (rawMessages.length === 0) {
      throw new Error(`Parsed ${htmlPaths.length} Discrub HTML page(s), but found no chat messages.`);
    }

    const uniqueById = new Map<string, Omit<NormalizedChatMessage, 'offsetMs'>>();
    for (const msg of rawMessages) {
      if (!uniqueById.has(msg.id)) {
        uniqueById.set(msg.id, msg);
      }
    }

    const sorted = Array.from(uniqueById.values()).sort((a, b) => a.tsMs - b.tsMs);
    const firstTimestampMs = sorted[0].tsMs;
    const lastTimestampMs = sorted[sorted.length - 1].tsMs;
    const durationMs = Math.max(0, lastTimestampMs - firstTimestampMs);

    const messages: NormalizedChatMessage[] = sorted.map((m) => ({
      ...m,
      offsetMs: Math.max(0, m.tsMs - firstTimestampMs),
    }));

    const meta: DriveArchiveMeta = {
      parserVersion: CURRENT_PARSER_VERSION,
      fileId,
      channelName,
      totalMessages: messages.length,
      durationMs,
      firstTimestampMs,
      lastTimestampMs,
      activityBins: computeActivityBins(messages, durationMs),
      extractedAssetCount,
    };

    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(messagesPath, JSON.stringify(messages));
    fs.writeFileSync(metaPath, JSON.stringify(meta));
    return meta;
  })();

  inFlightExtractions.set(fileId, work);
  try {
    return await work;
  } finally {
    inFlightExtractions.delete(fileId);
  }
}

export function getCachedDriveArchiveMessagesPath(archiveRootDir: string, fileId: string): string {
  return path.resolve(archiveRootDir, 'drive_cache', fileId, 'messages.json');
}

export function getCachedDriveMediaPath(
  archiveRootDir: string,
  fileId: string,
  relPath: string
): string | null {
  if (!isValidDriveFileId(fileId)) return null;
  const filesDir = path.resolve(archiveRootDir, 'drive_cache', fileId, 'files');
  const cleaned = relPath
    .split('/')
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    })
    .join('/');
  const resolved = path.resolve(filesDir, cleaned);
  if (!resolved.startsWith(filesDir + path.sep)) return null;
  return resolved;
}
