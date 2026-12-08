/**
 * Firebase Client, Google Auth, and Firestore Persistence Helpers
 *
 * Manages:
 *   - Firebase Auth (Google sign-in + optional in-memory Drive read-only OAuth token)
 *   - Reading published screening nights (`nights`) and fallback text chunks (`nights/{id}/chunks`)
 *   - Publishing, updating, and deleting screening nights for the verified Archivist account
 *
 * Payload sanitization matches the length and array limits enforced in `firestore.rules`.
 */

import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDocFromServer,
  getDocs,
  getFirestore,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import {
  HOST_OPTIONS,
  type EveningBookmark,
  type FilmEntry,
  type HostOption,
  type NormalizedChatMessage,
  type ScreeningNight,
} from '../types';

const NIGHT_CHUNK_SIZE = 200;

const app = initializeApp(firebaseConfig);
const firestoreDatabaseId = (firebaseConfig as { firestoreDatabaseId?: string }).firestoreDatabaseId;
export const db = firestoreDatabaseId ? getFirestore(app, firestoreDatabaseId) : getFirestore(app);
export const auth = getAuth(app);

export const GOOGLE_DRIVE_SCOPES = ['https://www.googleapis.com/auth/drive.readonly'];

// Strict in-memory cache for Google Drive OAuth access token (never persisted to browser storage)
let cachedDriveAccessToken: string | null = null;
let isDriveSigningIn = false;

onAuthStateChanged(auth, (user) => {
  if (!user && !isDriveSigningIn) {
    cachedDriveAccessToken = null;
  }
});

// --- Connection Check & Structured Firestore Error Reporting -----------------

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return false;
    }
    return true;
  }
}

// --- Authentication ----------------------------------------------------------

export async function signInWithGoogle(): Promise<User> {
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const cred = await signInWithPopup(auth, provider);
  return cred.user;
}

export async function signInWithGoogleDrive(): Promise<{ user: User; accessToken: string }> {
  const provider = new GoogleAuthProvider();
  for (const scope of GOOGLE_DRIVE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({ prompt: 'select_account' });
  isDriveSigningIn = true;
  try {
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Drive read access token.');
    }
    cachedDriveAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedDriveAccessToken };
  } finally {
    isDriveSigningIn = false;
  }
}

export function getDriveAccessToken(): string | null {
  return cachedDriveAccessToken;
}

export function clearDriveAccessToken(): void {
  cachedDriveAccessToken = null;
}

export async function signOutUser(): Promise<void> {
  cachedDriveAccessToken = null;
  await firebaseSignOut(auth);
}

// --- Payload Normalization & Sanitization Helpers ----------------------------

function normalizeHostOption(raw: unknown): HostOption {
  if (typeof raw === 'string' && (HOST_OPTIONS as readonly string[]).includes(raw)) {
    return raw as HostOption;
  }
  return 'Blank';
}

function sanitizeDocumentId(rawId: string): string {
  return rawId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
}

function sanitizeDriveFileId(rawId?: string): string {
  return (rawId ?? '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 128);
}

function sanitizeFilmsForFirestore(films: FilmEntry[]): FilmEntry[] {
  return films.slice(0, 6).map((f) => ({
    title: (f.title || 'Untitled Feature').slice(0, 120),
    year: f.year && Number.isFinite(f.year) ? Math.round(f.year) : null,
    director: (f.director || '').slice(0, 80),
    runtimeMinutes:
      f.runtimeMinutes && Number.isFinite(f.runtimeMinutes) ? Math.round(f.runtimeMinutes) : null,
    tagline: (f.tagline || '').slice(0, 180),
    overview: (f.overview || '').slice(0, 500),
    posterUrl: (f.posterUrl || '').slice(0, 400),
    letterboxdUrl: (f.letterboxdUrl || '').slice(0, 240),
    source: (f.source || 'manual').slice(0, 24),
  }));
}

function sanitizeBookmarks(bookmarks: EveningBookmark[]): EveningBookmark[] {
  return bookmarks.slice(0, 12).map((b) => ({
    label: (b.label || 'Marker').slice(0, 60),
    offsetMs: Math.max(0, Math.round(b.offsetMs || 0)),
  }));
}

function buildFilmTitlesSearch(nightTitle: string, host: HostOption, films: FilmEntry[]): string {
  return [
    nightTitle,
    host !== 'Blank' ? host : '',
    ...films.map((f) => `${f.title} ${f.year ?? ''} ${f.director}`),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
    .slice(0, 600);
}

function normalizeActivityBins(bins: number[]): number[] {
  const source = bins.length > 0 ? bins : new Array<number>(60).fill(0);
  return source.slice(0, 60).map((n) => Math.max(0, Math.round(n)));
}

function serializeMessageForFirestore(m: NormalizedChatMessage): Record<string, unknown> {
  const item: Record<string, unknown> = {
    id: String(m.id).slice(0, 64),
    tsMs: Math.round(m.tsMs),
    offsetMs: Math.max(0, Math.round(m.offsetMs)),
    authorName: m.authorName.slice(0, 60),
    authorColor: m.authorColor.slice(0, 16),
    isBot: Boolean(m.isBot),
    content: m.content.slice(0, 1600),
    replyTo: m.replyTo
      ? {
          authorName: m.replyTo.authorName.slice(0, 60),
          snippet: m.replyTo.snippet.slice(0, 100),
        }
      : null,
    attachments: m.attachments
      .filter((a) => a.url && !a.url.startsWith('blob:'))
      .slice(0, 4)
      .map((a) => ({
        url: a.url.slice(0, 400),
        fileName: a.fileName.slice(0, 80),
      })),
    reactions: m.reactions.slice(0, 8).map((r) => ({
      emoji: r.emoji.slice(0, 32),
      count: Math.max(1, Math.round(r.count)),
      ...(r.emojiUrl && !r.emojiUrl.startsWith('blob:')
        ? { emojiUrl: r.emojiUrl.slice(0, 400) }
        : {}),
    })),
  };

  if (m.authorAvatarUrl && !m.authorAvatarUrl.startsWith('blob:')) {
    item.authorAvatarUrl = m.authorAvatarUrl.slice(0, 400);
  }
  if (m.customEmojis) {
    const cleanEmojis: Record<string, string> = {};
    for (const [k, v] of Object.entries(m.customEmojis)) {
      if (v && !v.startsWith('blob:')) {
        cleanEmojis[k.slice(0, 48)] = v.slice(0, 400);
      }
    }
    if (Object.keys(cleanEmojis).length > 0) {
      item.customEmojis = cleanEmojis;
    }
  }
  return item;
}

// --- Screening Night Queries & Mutations -------------------------------------

/** Fetches all published screening nights for the calendar index. */
export async function fetchPublishedNights(): Promise<ScreeningNight[]> {
  const path = 'nights';
  try {
    const q = query(collection(db, path), where('isPublished', '==', true));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        dateISO: String(data.dateISO ?? ''),
        year: Number(data.year ?? 2025),
        month: Number(data.month ?? 1),
        nightTitle: String(data.nightTitle ?? 'Friday Weekly Billing'),
        host: normalizeHostOption(data.nightType),
        films: Array.isArray(data.films) ? (data.films as FilmEntry[]) : [],
        filmTitlesSearch: String(data.filmTitlesSearch ?? ''),
        bookmarks: Array.isArray(data.bookmarks) ? (data.bookmarks as EveningBookmark[]) : [],
        totalMessages: Number(data.totalMessages ?? 0),
        durationMs: Number(data.durationMs ?? 0),
        chunkCount: Number(data.chunkCount ?? 0),
        activityBins: Array.isArray(data.activityBins) ? (data.activityBins as number[]) : [],
        hasChatLog: Boolean(data.hasChatLog),
        driveFileId: typeof data.driveFileId === 'string' && data.driveFileId ? data.driveFileId : undefined,
        hostUid: String(data.hostUid ?? ''),
        hostName: String(data.hostName ?? 'Host'),
        isPublished: Boolean(data.isPublished),
        origin: 'cloud',
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

/** Fallback loader that reads portable text message chunks from Firestore. */
export async function fetchNightChunks(nightId: string): Promise<NormalizedChatMessage[]> {
  const path = `nights/${nightId}/chunks`;
  try {
    const q = query(collection(db, path), where('isPublished', '==', true));
    const snap = await getDocs(q);
    const sortedDocs = [...snap.docs].sort(
      (a, b) => Number(a.data().chunkIndex ?? 0) - Number(b.data().chunkIndex ?? 0)
    );
    const allMessages: NormalizedChatMessage[] = [];
    for (const d of sortedDocs) {
      const data = d.data();
      if (Array.isArray(data.messages)) {
        allMessages.push(...(data.messages as NormalizedChatMessage[]));
      }
    }
    return allMessages.sort((a, b) => a.offsetMs - b.offsetMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface PublishNightInput {
  id: string;
  dateISO: string;
  nightTitle: string;
  host: HostOption;
  films: FilmEntry[];
  bookmarks: EveningBookmark[];
  activityBins: number[];
  durationMs: number;
  driveFileId?: string;
  messages: NormalizedChatMessage[];
}

export async function publishScreeningNight(
  input: PublishNightInput,
  user: User
): Promise<ScreeningNight> {
  const safeId = sanitizeDocumentId(input.id);
  const [yearStr, monthStr] = input.dateISO.split('-');
  const year = Number.parseInt(yearStr, 10);
  const month = Number.parseInt(monthStr, 10);
  const films = sanitizeFilmsForFirestore(input.films);
  const bookmarks = sanitizeBookmarks(input.bookmarks);
  const cleanDriveFileId = sanitizeDriveFileId(input.driveFileId);
  const filmTitlesSearch = buildFilmTitlesSearch(input.nightTitle, input.host, films);

  const totalMessages = input.messages.length;
  const chunkCount = totalMessages > 0 ? Math.ceil(totalMessages / NIGHT_CHUNK_SIZE) : 0;
  const durationMs = Math.max(0, Math.round(input.durationMs));
  const bins = normalizeActivityBins(input.activityBins);
  const hostName = (user.displayName || user.email || 'Club Archivist').slice(0, 80);

  const nightPath = `nights/${safeId}`;
  try {
    const docPayload: Record<string, unknown> = {
      dateISO: input.dateISO,
      year,
      month,
      nightTitle: input.nightTitle.slice(0, 140),
      nightType: input.host,
      films,
      filmTitlesSearch,
      bookmarks,
      totalMessages,
      durationMs,
      chunkCount,
      activityBins: bins,
      hasChatLog: totalMessages > 0,
      hostUid: user.uid,
      hostName,
      isPublished: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanDriveFileId) {
      docPayload.driveFileId = cleanDriveFileId;
    }
    await setDoc(doc(db, 'nights', safeId), docPayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, nightPath);
  }

  for (let i = 0; i < chunkCount; i += 1) {
    const slice = input.messages
      .slice(i * NIGHT_CHUNK_SIZE, (i + 1) * NIGHT_CHUNK_SIZE)
      .map(serializeMessageForFirestore);

    const chunkPath = `nights/${safeId}/chunks/${i}`;
    try {
      await setDoc(doc(db, 'nights', safeId, 'chunks', String(i)), {
        nightId: safeId,
        hostUid: user.uid,
        isPublished: true,
        chunkIndex: i,
        startMs: slice[0].offsetMs,
        endMs: slice[slice.length - 1].offsetMs,
        messages: slice,
        createdAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, chunkPath);
    }
  }

  return {
    id: safeId,
    dateISO: input.dateISO,
    year,
    month,
    nightTitle: input.nightTitle,
    host: input.host,
    films,
    filmTitlesSearch,
    bookmarks,
    totalMessages,
    durationMs,
    chunkCount,
    activityBins: bins,
    hasChatLog: totalMessages > 0,
    driveFileId: cleanDriveFileId || undefined,
    hostUid: user.uid,
    hostName,
    isPublished: true,
    origin: 'cloud',
  };
}

export interface UpdateNightInput {
  dateISO: string;
  nightTitle: string;
  host: HostOption;
  films: FilmEntry[];
  bookmarks: EveningBookmark[];
  driveFileId?: string;
  parsed?: {
    activityBins: number[];
    durationMs: number;
    messages: NormalizedChatMessage[];
  };
}

export async function updateScreeningNight(
  existingNight: ScreeningNight,
  input: UpdateNightInput,
  user: User
): Promise<ScreeningNight> {
  const safeId = sanitizeDocumentId(existingNight.id);
  const [yearStr, monthStr] = input.dateISO.split('-');
  const year = Number.parseInt(yearStr, 10);
  const month = Number.parseInt(monthStr, 10);
  const films = sanitizeFilmsForFirestore(input.films);
  const bookmarks = sanitizeBookmarks(input.bookmarks);
  const cleanDriveFileId = sanitizeDriveFileId(input.driveFileId ?? existingNight.driveFileId);
  const filmTitlesSearch = buildFilmTitlesSearch(input.nightTitle, input.host, films);

  const parsedLog = input.parsed;
  const totalMessages = parsedLog ? parsedLog.messages.length : existingNight.totalMessages;
  const durationMs = parsedLog
    ? Math.max(0, Math.round(parsedLog.durationMs))
    : existingNight.durationMs;
  const chunkCount = parsedLog
    ? totalMessages > 0
      ? Math.ceil(totalMessages / NIGHT_CHUNK_SIZE)
      : 0
    : existingNight.chunkCount;
  const bins = parsedLog
    ? normalizeActivityBins(parsedLog.activityBins)
    : existingNight.activityBins;
  const hasChatLog = parsedLog ? totalMessages > 0 : existingNight.hasChatLog;
  const hostName = (user.displayName || user.email || existingNight.hostName || 'Club Archivist').slice(
    0,
    80
  );

  const nightPath = `nights/${safeId}`;
  try {
    const updatePayload: Record<string, unknown> = {
      dateISO: input.dateISO,
      year,
      month,
      nightTitle: input.nightTitle.slice(0, 140),
      nightType: input.host,
      films,
      filmTitlesSearch,
      bookmarks,
      totalMessages,
      durationMs,
      chunkCount,
      activityBins: bins,
      hasChatLog,
      hostName,
      isPublished: true,
      updatedAt: serverTimestamp(),
    };
    if (cleanDriveFileId) {
      updatePayload.driveFileId = cleanDriveFileId;
    }
    await updateDoc(doc(db, 'nights', safeId), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, nightPath);
  }

  if (parsedLog) {
    for (let i = 0; i < chunkCount; i += 1) {
      const slice = parsedLog.messages
        .slice(i * NIGHT_CHUNK_SIZE, (i + 1) * NIGHT_CHUNK_SIZE)
        .map(serializeMessageForFirestore);

      const chunkPath = `nights/${safeId}/chunks/${i}`;
      if (i < existingNight.chunkCount) {
        try {
          await updateDoc(doc(db, 'nights', safeId, 'chunks', String(i)), {
            isPublished: true,
            startMs: slice[0].offsetMs,
            endMs: slice[slice.length - 1].offsetMs,
            messages: slice,
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, chunkPath);
        }
      } else {
        try {
          await setDoc(doc(db, 'nights', safeId, 'chunks', String(i)), {
            nightId: safeId,
            hostUid: existingNight.hostUid,
            isPublished: true,
            chunkIndex: i,
            startMs: slice[0].offsetMs,
            endMs: slice[slice.length - 1].offsetMs,
            messages: slice,
            createdAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, chunkPath);
        }
      }
    }

    for (let i = chunkCount; i < existingNight.chunkCount; i += 1) {
      const chunkPath = `nights/${safeId}/chunks/${i}`;
      try {
        await deleteDoc(doc(db, 'nights', safeId, 'chunks', String(i)));
      } catch (error) {
        handleFirestoreError(error, OperationType.DELETE, chunkPath);
      }
    }
  }

  return {
    ...existingNight,
    id: safeId,
    dateISO: input.dateISO,
    year,
    month,
    nightTitle: input.nightTitle,
    host: input.host,
    films,
    filmTitlesSearch,
    bookmarks,
    totalMessages,
    durationMs,
    chunkCount,
    activityBins: bins,
    hasChatLog,
    driveFileId: cleanDriveFileId || undefined,
    hostName,
    isPublished: true,
    origin: 'cloud',
  };
}

export async function deleteScreeningNight(nightId: string, chunkCount: number): Promise<void> {
  const path = `nights/${nightId}`;
  try {
    const batch = writeBatch(db);
    for (let i = 0; i < chunkCount; i += 1) {
      batch.delete(doc(db, 'nights', nightId, 'chunks', String(i)));
    }
    batch.delete(doc(db, 'nights', nightId));
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
