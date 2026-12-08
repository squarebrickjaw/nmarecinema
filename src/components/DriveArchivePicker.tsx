/**
 * Linked Google Drive Discrub HTML `.zip` Picker (`DriveArchivePicker`)
 *
 * Handles:
 *   - Direct Google Drive `.zip` share URL / ID entry (`Load Drive .zip`)
 *   - Collapsible Drive Folder Browser powered by the Archivist's in-memory OAuth token
 *   - Loaded archive summary banner (message count, evening span, cached media count)
 */

import { Archive, FolderOpen, Link2, Loader2, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatDurationMs } from '../lib/formatters';
import {
  clearDriveAccessToken,
  getDriveAccessToken,
  signInWithGoogleDrive,
} from '../lib/firebase';
import {
  DEFAULT_SAMPLE_DRIVE_FOLDER_URL,
  DriveAuthExpiredError,
  extractDriveFolderId,
  formatDriveFileSize,
  listDriveArchiveFiles,
  type DriveArchiveFile,
} from '../lib/googleDrive';
import { formatCopy, strings } from '../locales';
import type { ParsedDiscordLog, ScreeningNight } from '../types';

const DRIVE_FOLDER_STORAGE_KEY = 'nightmare_cinema_drive_folder_url';

interface DriveArchivePickerProps {
  isSignedIn: boolean;
  isEditing: boolean;
  prefillNight?: ScreeningNight | null;
  driveFileInput: string;
  onChangeDriveFileInput: (val: string) => void;
  activeDriveFileId: string;
  sourceLabel: string;
  parsed: ParsedDiscordLog | null;
  loadingArchive: boolean;
  parseError: string;
  onLoadDirectLink: () => void;
  onSelectDriveFile: (fileId: string, fileName: string) => void;
}

export function DriveArchivePicker({
  isSignedIn,
  isEditing,
  prefillNight,
  driveFileInput,
  onChangeDriveFileInput,
  activeDriveFileId,
  sourceLabel,
  parsed,
  loadingArchive,
  parseError,
  onLoadDirectLink,
  onSelectDriveFile,
}: DriveArchivePickerProps) {
  const [showFolderBrowser, setShowFolderBrowser] = useState(false);
  const [driveFolderUrl, setDriveFolderUrl] = useState<string>(() => {
    try {
      return localStorage.getItem(DRIVE_FOLDER_STORAGE_KEY) || DEFAULT_SAMPLE_DRIVE_FOLDER_URL;
    } catch {
      return DEFAULT_SAMPLE_DRIVE_FOLDER_URL;
    }
  });
  const [driveToken, setDriveToken] = useState<string | null>(() => getDriveAccessToken());
  const [driveConnecting, setDriveConnecting] = useState(false);
  const [driveListing, setDriveListing] = useState(false);
  const [driveFiles, setDriveFiles] = useState<DriveArchiveFile[]>([]);
  const [driveError, setDriveError] = useState('');

  useEffect(() => {
    try {
      localStorage.setItem(DRIVE_FOLDER_STORAGE_KEY, driveFolderUrl);
    } catch {
      // Ignore storage quota errors
    }
  }, [driveFolderUrl]);

  useEffect(() => {
    if (!isSignedIn) {
      setDriveToken(null);
      setDriveFiles([]);
    }
  }, [isSignedIn]);

  const loadDriveFolder = async (tokenOverride?: string) => {
    const token = tokenOverride ?? driveToken ?? getDriveAccessToken();
    const folderId = extractDriveFolderId(driveFolderUrl);
    if (!folderId) {
      setDriveError(strings.importer.errors.invalidDriveFolderLink);
      return;
    }
    if (!token) {
      setDriveError(strings.importer.errors.connectDrivePrompt);
      return;
    }

    setDriveListing(true);
    setDriveError('');
    try {
      const files = await listDriveArchiveFiles(folderId, token);
      setDriveFiles(files);
      if (files.length === 0) {
        setDriveError(strings.importer.errors.noZipFoundInFolder);
      }
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) {
        clearDriveAccessToken();
        setDriveToken(null);
      }
      setDriveError(err instanceof Error ? err.message : strings.importer.errors.listFolderFailed);
    } finally {
      setDriveListing(false);
    }
  };

  const handleConnectDrive = async () => {
    setDriveConnecting(true);
    setDriveError('');
    try {
      const { accessToken } = await signInWithGoogleDrive();
      setDriveToken(accessToken);
      if (extractDriveFolderId(driveFolderUrl)) {
        await loadDriveFolder(accessToken);
      }
    } catch (err) {
      setDriveError(
        err instanceof Error ? err.message : strings.importer.errors.connectDriveFailed
      );
    } finally {
      setDriveConnecting(false);
    }
  };

  return (
    <div className="pt-5 border-t border-[#2E2A45] space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Link2 className="w-4 h-4 text-[#F59E0B]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[#F3EFE6]">
            {strings.importer.linkedArchiveHeading}
          </h2>
        </div>

        <button
          type="button"
          onClick={() => setShowFolderBrowser((open) => !open)}
          className="snes-btn px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
        >
          <FolderOpen className="w-3.5 h-3.5 text-[#F59E0B]" aria-hidden="true" />
          <span>
            {showFolderBrowser
              ? strings.importer.hideDriveFolder
              : strings.importer.browseDriveFolder}
          </span>
        </button>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="url"
          value={driveFileInput}
          onChange={(e) => onChangeDriveFileInput(e.target.value)}
          placeholder={strings.importer.driveFileInputPlaceholder}
          className="flex-1 snes-inset px-3 py-2 text-xs font-mono text-[#F3EFE6] placeholder:text-[#7E789E]"
          aria-label={strings.importer.driveFileInputAria}
        />
        <button
          type="button"
          disabled={loadingArchive}
          onClick={onLoadDirectLink}
          className="snes-btn snes-btn-primary px-4 py-2 text-xs whitespace-nowrap shrink-0"
        >
          {loadingArchive ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
              <span>{strings.importer.unpackingZip}</span>
            </>
          ) : (
            <span>{strings.importer.loadDriveZip}</span>
          )}
        </button>
      </div>

      {showFolderBrowser && (
        <div className="snes-inset p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#DDD6FE]">
              {strings.importer.folderPickerHeading}
            </span>

            {!driveToken ? (
              <button
                type="button"
                disabled={driveConnecting}
                onClick={() => void handleConnectDrive()}
                className="snes-btn px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
              >
                {driveConnecting
                  ? strings.importer.connectingDrive
                  : strings.importer.connectDriveAccess}
              </button>
            ) : (
              <button
                type="button"
                disabled={driveListing}
                onClick={() => void loadDriveFolder()}
                className="snes-btn px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 text-[#F59E0B] ${driveListing ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>
                  {driveListing ? strings.importer.scanningFolder : strings.importer.refreshFolder}
                </span>
              </button>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="url"
              value={driveFolderUrl}
              onChange={(e) => setDriveFolderUrl(e.target.value)}
              placeholder={strings.importer.driveFolderPlaceholder}
              className="flex-1 snes-window px-3 py-2 text-xs font-mono text-[#F3EFE6] placeholder:text-[#7E789E]"
            />
            <button
              type="button"
              disabled={driveListing}
              onClick={() => {
                if (!driveToken) {
                  void handleConnectDrive();
                } else {
                  void loadDriveFolder();
                }
              }}
              className="snes-btn px-3.5 py-2 text-xs whitespace-nowrap shrink-0"
            >
              {driveToken ? strings.importer.listZipFiles : strings.importer.connectAndList}
            </button>
          </div>

          {driveError && (
            <div className="text-xs text-rose-300 border border-rose-500/40 bg-rose-950/20 px-3 py-2">
              {driveError}
            </div>
          )}

          {driveFiles.length > 0 && (
            <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
              {driveFiles.map((file) => (
                <div
                  key={file.id}
                  className="snes-window p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Archive className="w-4 h-4 text-[#F59E0B] shrink-0" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-[#F3EFE6] truncate">{file.name}</p>
                      <p className="text-[11px] font-mono tabular-nums text-[#A39EC2]">
                        {formatDriveFileSize(file.size)}
                        {file.size && file.modifiedTime ? ' · ' : ''}
                        {file.modifiedTime
                          ? new Date(file.modifiedTime).toLocaleDateString()
                          : ''}
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    disabled={loadingArchive}
                    onClick={() => {
                      setShowFolderBrowser(false);
                      onSelectDriveFile(file.id, file.name);
                    }}
                    className="snes-btn snes-btn-primary px-3 py-1.5 text-xs whitespace-nowrap shrink-0"
                  >
                    {strings.importer.loadArchiveButton}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {parseError && (
        <div className="snes-inset p-3 text-xs text-rose-300 border-rose-500/40">{parseError}</div>
      )}

      {parsed ? (
        <div className="snes-inset px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums">
          <div className="flex flex-wrap items-center gap-2.5 text-[#DDD6FE]">
            <span>
              {formatCopy(strings.importer.loadedPrefix, {
                source: sourceLabel || activeDriveFileId,
              })}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {formatCopy(strings.importer.messagesCount, {
                count: parsed.messages.length.toLocaleString(),
              })}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {formatCopy(strings.importer.eveningSpan, {
                duration: formatDurationMs(parsed.durationMs),
              })}
            </span>
            {parsed.bundledAssetCount ? (
              <>
                <span aria-hidden="true">·</span>
                <span>
                  {formatCopy(strings.importer.mediaCached, {
                    count: parsed.bundledAssetCount,
                  })}
                </span>
              </>
            ) : null}
          </div>
          <span className="text-[#F59E0B]">{strings.importer.archiveLinkedBadge}</span>
        </div>
      ) : isEditing && prefillNight?.hasChatLog ? (
        <div className="snes-inset px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs font-mono tabular-nums">
          <div className="flex flex-wrap items-center gap-2.5 text-[#DDD6FE]">
            <span>{strings.importer.currentArchiveLinked}</span>
            <span aria-hidden="true">·</span>
            <span>
              {formatCopy(strings.importer.messagesCount, {
                count: prefillNight.totalMessages.toLocaleString(),
              })}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {formatCopy(strings.importer.eveningSpan, {
                duration: formatDurationMs(prefillNight.durationMs),
              })}
            </span>
          </div>
          <span className="text-[#A39EC2]">{strings.importer.leaveOrReplaceArchive}</span>
        </div>
      ) : null}
    </div>
  );
}
