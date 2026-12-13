import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import type { DriveFileMeta } from '../src/types/domain.ts';
import { getFilesDir } from './db.ts';

export interface StoredLocalFile {
  buffer: Buffer;
  fileName: string;
  mimeType: string;
}

export interface LocalFileStreamInfo {
  filePath: string;
  sizeBytes: number;
  fileName: string;
  mimeType: string;
}

const DRIVE_CONFIG = {
  get clientId() {
    return process.env.GOOGLE_CLIENT_ID?.trim() || '';
  },
  get clientSecret() {
    return process.env.GOOGLE_CLIENT_SECRET?.trim() || '';
  },
  get refreshToken() {
    return process.env.GOOGLE_REFRESH_TOKEN?.trim() || '';
  },
  get rootFolderId() {
    return process.env.GOOGLE_DRIVE_FOLDER_ID?.trim() || '';
  },
  get isConfigured() {
    return Boolean(this.clientId && this.clientSecret && this.refreshToken && this.rootFolderId);
  },
};

export function sanitizeFilename(rawName: string): string {
  const cleaned = path.basename(rawName).replace(/[^a-zA-Z0-9._ -]/g, '_').trim();
  return cleaned.slice(0, 120) || 'study_material.bin';
}

export function getTempUploadsDir(): string {
  const dir = path.resolve(getFilesDir(), '_tmp');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

async function getDriveAccessToken(): Promise<string> {
  const body = new URLSearchParams({
    client_id: DRIVE_CONFIG.clientId,
    client_secret: DRIVE_CONFIG.clientSecret,
    refresh_token: DRIVE_CONFIG.refreshToken,
    grant_type: 'refresh_token',
  });

  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!resp.ok) {
    throw new Error(`Google OAuth token refresh failed (${resp.status})`);
  }
  const data = (await resp.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error('Google OAuth response missing access_token');
  }
  return data.access_token;
}

async function findOrCreateDriveFolder(
  accessToken: string,
  folderName: string,
  parentId: string,
): Promise<string> {
  const safeName = folderName.replace(/'/g, "\\'");
  const query = encodeURIComponent(
    `mimeType='application/vnd.google-apps.folder' and name='${safeName}' and '${parentId}' in parents and trashed=false`,
  );
  const searchResp = await fetch(
    `https://www.googleapis.com/drive/v3/files?q=${query}&fields=files(id,name)`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (searchResp.ok) {
    const data = (await searchResp.json()) as { files?: Array<{ id: string }> };
    if (data.files && data.files.length > 0) {
      return data.files[0].id;
    }
  }

  const createResp = await fetch('https://www.googleapis.com/drive/v3/files', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: folderName,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId],
    }),
  });
  if (!createResp.ok) {
    throw new Error(`Failed to create Drive folder ${folderName}`);
  }
  const created = (await createResp.json()) as { id: string };
  return created.id;
}

/**
 * Streams a file up to 500 MB from disk into Google Drive via Google's
 * Resumable Upload API (8 MB chunks, constant low memory footprint).
 */
async function uploadDiskFileToGoogleDriveResumable(params: {
  tempPath: string;
  safeName: string;
  mimeType: string;
  sizeBytes: number;
  subjectFolder: string;
  chapterFolder: string;
}): Promise<DriveFileMeta | null> {
  const accessToken = await getDriveAccessToken();
  const subjId = await findOrCreateDriveFolder(
    accessToken,
    params.subjectFolder,
    DRIVE_CONFIG.rootFolderId,
  );
  const chapId = await findOrCreateDriveFolder(accessToken, params.chapterFolder, subjId);

  const initResp = await fetch(
    'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,mimeType,size',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': params.mimeType,
        'X-Upload-Content-Length': String(params.sizeBytes),
      },
      body: JSON.stringify({ name: params.safeName, parents: [chapId] }),
    },
  );
  if (!initResp.ok) {
    return null;
  }
  const uploadUrl = initResp.headers.get('location');
  if (!uploadUrl) {
    return null;
  }

  // Google Drive resumable upload requires chunk sizes to be multiples of 256 KB
  const CHUNK_SIZE = 8 * 1024 * 1024;
  const fd = fs.openSync(params.tempPath, 'r');
  try {
    let offset = 0;
    const buf = Buffer.allocUnsafe(Math.min(CHUNK_SIZE, Math.max(1, params.sizeBytes)));
    let uploadedResult: { id: string; name?: string; mimeType?: string } | null = null;

    while (offset < params.sizeBytes) {
      const toRead = Math.min(buf.length, params.sizeBytes - offset);
      const bytesRead = fs.readSync(fd, buf, 0, toRead, offset);
      if (bytesRead <= 0) break;
      const chunk = buf.subarray(0, bytesRead);
      const end = offset + bytesRead - 1;

      const putResp = await fetch(uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Length': String(bytesRead),
          'Content-Type': params.mimeType,
          'Content-Range': `bytes ${offset}-${end}/${params.sizeBytes}`,
        },
        body: chunk,
      });

      if (putResp.status === 200 || putResp.status === 201) {
        uploadedResult = (await putResp.json()) as {
          id: string;
          name?: string;
          mimeType?: string;
        };
        break;
      }
      if (putResp.status !== 308) {
        return null;
      }
      offset += bytesRead;
    }

    if (!uploadedResult?.id) return null;
    return {
      file_id: uploadedResult.id,
      file_name: uploadedResult.name || params.safeName,
      mime_type: uploadedResult.mimeType || params.mimeType,
      size_bytes: params.sizeBytes,
      uploaded_at: new Date().toISOString(),
      storage_backend: 'google_drive',
    };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Commits a temporary file already stored on disk (up to 500 MB) into permanent
 * local or Google Drive storage without loading the entire file into RAM.
 */
export async function uploadFileFromDiskPath(params: {
  tempPath: string;
  originalName: string;
  mimeType: string;
  subjectFolder: string;
  chapterFolder: string;
}): Promise<DriveFileMeta> {
  const safeName = sanitizeFilename(params.originalName);
  const stat = fs.statSync(params.tempPath);
  const sizeBytes = stat.size;

  if (DRIVE_CONFIG.isConfigured) {
    try {
      const driveMeta = await uploadDiskFileToGoogleDriveResumable({
        tempPath: params.tempPath,
        safeName,
        mimeType: params.mimeType,
        sizeBytes,
        subjectFolder: params.subjectFolder,
        chapterFolder: params.chapterFolder,
      });
      if (driveMeta) {
        try {
          fs.unlinkSync(params.tempPath);
        } catch {
          // ignore
        }
        return driveMeta;
      }
    } catch (err) {
      console.error('Google Drive resumable upload fell back to local storage:', err);
    }
  }

  const fileId = `local_${crypto.randomBytes(10).toString('hex')}`;
  const filesDir = getFilesDir();
  const dataPath = path.resolve(filesDir, `${fileId}.bin`);
  const metaPath = path.resolve(filesDir, `${fileId}.meta.json`);
  if (!dataPath.startsWith(filesDir + path.sep) || !metaPath.startsWith(filesDir + path.sep)) {
    throw new Error('Invalid storage path');
  }

  try {
    fs.renameSync(params.tempPath, dataPath);
  } catch {
    // Cross-device fallback (e.g., /tmp -> workspace volume)
    fs.copyFileSync(params.tempPath, dataPath);
    try {
      fs.unlinkSync(params.tempPath);
    } catch {
      // ignore
    }
  }

  fs.writeFileSync(
    metaPath,
    JSON.stringify({ fileName: safeName, mimeType: params.mimeType, sizeBytes }, null, 2),
    'utf8',
  );

  return {
    file_id: fileId,
    file_name: safeName,
    mime_type: params.mimeType,
    size_bytes: sizeBytes,
    uploaded_at: new Date().toISOString(),
    storage_backend: 'local',
  };
}

export async function uploadFileToStorage(params: {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
  subjectFolder: string;
  chapterFolder: string;
}): Promise<DriveFileMeta> {
  const tmpDir = getTempUploadsDir();
  const tempPath = path.join(tmpDir, `buf_${crypto.randomBytes(10).toString('hex')}.part`);
  fs.writeFileSync(tempPath, params.buffer);
  return uploadFileFromDiskPath({
    tempPath,
    originalName: params.originalName,
    mimeType: params.mimeType,
    subjectFolder: params.subjectFolder,
    chapterFolder: params.chapterFolder,
  });
}

/**
 * Returns local disk stream metadata for zero-RAM HTTP 206 byte-range streaming.
 */
export function getLocalFileStreamInfo(fileId: string): LocalFileStreamInfo | null {
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(fileId)) {
    return null;
  }

  const filesDir = getFilesDir();
  const binPath = path.resolve(filesDir, `${fileId}.bin`);
  const metaPath = path.resolve(filesDir, `${fileId}.meta.json`);
  if (binPath.startsWith(filesDir + path.sep) && fs.existsSync(binPath)) {
    const stat = fs.statSync(binPath);
    let fileName = `${fileId}.bin`;
    let mimeType = 'application/octet-stream';
    if (metaPath.startsWith(filesDir + path.sep) && fs.existsSync(metaPath)) {
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as {
        fileName: string;
        mimeType: string;
      };
      fileName = meta.fileName;
      mimeType = meta.mimeType;
    }
    return { filePath: binPath, sizeBytes: stat.size, fileName, mimeType };
  }

  const seedTxtPath = path.resolve(filesDir, `${fileId}.txt`);
  if (seedTxtPath.startsWith(filesDir + path.sep) && fs.existsSync(seedTxtPath)) {
    const stat = fs.statSync(seedTxtPath);
    return {
      filePath: seedTxtPath,
      sizeBytes: stat.size,
      fileName: `${fileId}.txt`,
      mimeType: 'text/plain; charset=utf-8',
    };
  }

  return null;
}

const driveMetaCache = new Map<
  string,
  { expiresAt: number; fileName: string; mimeType: string; totalSize: number | null }
>();

/**
 * Fetches optional byte range from Google Drive in ONE HTTP call (reusing cached metadata).
 */
export async function fetchDriveFileRange(
  fileId: string,
  rangeHeader?: string,
  requireFilename = false,
): Promise<{
  status: number;
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  contentRange: string | null;
  totalSize: number | null;
} | null> {
  if (!/^[a-zA-Z0-9_-]{4,128}$/.test(fileId) || !DRIVE_CONFIG.isConfigured) {
    return null;
  }

  const accessToken = await getDriveAccessToken();
  const now = Date.now();
  let cached = driveMetaCache.get(fileId);
  if (cached && now >= cached.expiresAt) {
    cached = undefined;
  }

  if (!cached && requireFilename) {
    const metaResp = await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=name,mimeType,size`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (!metaResp.ok) return null;
    const meta = (await metaResp.json()) as { name?: string; mimeType?: string; size?: string };
    cached = {
      expiresAt: now + 600_000,
      fileName: sanitizeFilename(meta.name || fileId),
      mimeType: meta.mimeType || 'application/octet-stream',
      totalSize: meta.size ? Number(meta.size) : null,
    };
    driveMetaCache.set(fileId, cached);
  }

  const headers: Record<string, string> = { Authorization: `Bearer ${accessToken}` };
  if (rangeHeader) {
    headers.Range = rangeHeader;
  }

  const mediaResp = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers },
  );
  if (!mediaResp.ok && mediaResp.status !== 206) return null;
  const arrayBuf = await mediaResp.arrayBuffer();
  const contentRange = mediaResp.headers.get('content-range');
  const totalMatch = contentRange?.match(/\/(\d+)$/);
  const totalSize = cached?.totalSize ?? (totalMatch ? Number(totalMatch[1]) : null);
  const mimeType =
    cached?.mimeType ||
    (mediaResp.headers.get('content-type')?.split(';')[0].trim() || 'application/pdf');
  const fileName = cached?.fileName || sanitizeFilename(`${fileId}.pdf`);

  if (!cached) {
    driveMetaCache.set(fileId, {
      expiresAt: now + 600_000,
      fileName,
      mimeType,
      totalSize,
    });
  }

  return {
    status: mediaResp.status,
    buffer: Buffer.from(arrayBuf),
    fileName,
    mimeType,
    contentRange,
    totalSize,
  };
}

export async function downloadFileFromStorage(fileId: string): Promise<StoredLocalFile | null> {
  const local = getLocalFileStreamInfo(fileId);
  if (local) {
    return {
      buffer: fs.readFileSync(local.filePath),
      fileName: local.fileName,
      mimeType: local.mimeType,
    };
  }

  const remote = await fetchDriveFileRange(fileId);
  if (!remote) return null;
  return {
    buffer: remote.buffer,
    fileName: remote.fileName,
    mimeType: remote.mimeType,
  };
}

export function isGoogleDriveConfigured(): boolean {
  return DRIVE_CONFIG.isConfigured;
}
