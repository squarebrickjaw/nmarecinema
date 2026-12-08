/**
 * Google Drive URL Parsing & Folder Listing Helpers
 *
 * Used by `DriveArchivePicker` when pasting a Drive `.zip` link or browsing
 * `.zip` archives inside a shared Google Drive folder using the Archivist's
 * in-memory read-only OAuth access token.
 */

export interface DriveArchiveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export const DEFAULT_SAMPLE_DRIVE_FOLDER_URL =
  'https://drive.google.com/drive/folders/1jbI0alRg2ILsSG-wHnVE44fKFD04AMXk?usp=drive_link';

/** Extracts a Google Drive folder ID from a folder share URL or raw ID string. */
export function extractDriveFolderId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const folderMatch = trimmed.match(/\/folders\/([a-zA-Z0-9_-]+)/);
  if (folderMatch) return folderMatch[1];

  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch) return idParamMatch[1];

  return /^[a-zA-Z0-9_-]{15,}$/.test(trimmed) ? trimmed : null;
}

/** Extracts a Google Drive file ID from a share URL (`/file/d/<id>`) or raw ID string. */
export function extractDriveFileId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const fileMatch = trimmed.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (fileMatch) return fileMatch[1];

  const idParamMatch = trimmed.match(/[?&]id=([a-zA-Z0-9_-]+)/);
  if (idParamMatch) return idParamMatch[1];

  return /^[a-zA-Z0-9_-]{15,}$/.test(trimmed) ? trimmed : null;
}

/** Formats byte counts from Google Drive metadata into human-readable KB/MB strings. */
export function formatDriveFileSize(rawSize?: string): string {
  if (!rawSize) return '';
  const bytes = Number.parseInt(rawSize, 10);
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Google Drive session expired. Please reconnect Google Drive.') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

/** Lists `.zip` files inside a Google Drive folder using a read-only OAuth Bearer token. */
export async function listDriveArchiveFiles(
  folderId: string,
  accessToken: string
): Promise<DriveArchiveFile[]> {
  const safeFolderId = folderId.replace(/[^a-zA-Z0-9_-]/g, '');
  if (!safeFolderId) {
    throw new Error('Invalid Google Drive folder ID.');
  }

  const params = new URLSearchParams({
    q: `'${safeFolderId}' in parents and trashed = false`,
    fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink)',
    orderBy: 'modifiedTime desc',
    pageSize: '100',
    supportsAllDrives: 'true',
    includeItemsFromAllDrives: 'true',
  });

  const res = await fetch(`https://www.googleapis.com/drive/v3/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (res.status === 401) {
    throw new DriveAuthExpiredError();
  }
  if (!res.ok) {
    throw new Error(
      `Google Drive could not list this folder (${res.status}). Make sure the folder link is shared with your Google account.`
    );
  }

  const data = (await res.json()) as { files?: DriveArchiveFile[] };
  return (data.files ?? []).filter((file) => {
    const lower = file.name.toLowerCase();
    return (
      lower.endsWith('.zip') ||
      file.mimeType === 'application/zip' ||
      file.mimeType === 'application/x-zip-compressed'
    );
  });
}
