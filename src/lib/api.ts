import type { Chapter } from '../types/domain';
import { MAX_UPLOAD_BYTES, UPLOAD_CHUNK_BYTES } from '../utils/pdfHelpers';

let memoryToken: string | null = null;

export function setAuthToken(token: string | null) {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export function getAuthRequestHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Requested-With': 'XMLHttpRequest',
  };
  if (memoryToken) {
    headers.Authorization = `Bearer ${memoryToken}`;
  }
  return headers;
}

function tryParseJson<T>(rawText: string): { ok: true; data: T } | { ok: false } {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return { ok: true, data: {} as T };
  }
  try {
    return { ok: true, data: JSON.parse(trimmed) as T };
  } catch {
    return { ok: false };
  }
}

export async function apiFetch<T = unknown>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(options.headers);
  headers.set('X-Requested-With', 'XMLHttpRequest');

  if (memoryToken && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }

  if (
    options.body &&
    typeof options.body === 'string' &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  const rawText = await response.text();
  const parsed = tryParseJson<T & { error?: string }>(rawText);

  if (!response.ok) {
    if (parsed.ok && parsed.data?.error) {
      throw new Error(parsed.data.error);
    }
    if (response.status === 413) {
      throw new Error('File exceeds the 500 MB single-file upload limit.');
    }
    const cleanText = rawText.trim();
    if (cleanText && !cleanText.startsWith('<')) {
      throw new Error(cleanText.slice(0, 180));
    }
    throw new Error(`Request failed (${response.status}). Please try again.`);
  }

  if (!parsed.ok) {
    throw new Error('Server returned an unexpected response format. Please try again.');
  }

  return parsed.data as T;
}

export interface UploadProgressInfo {
  uploadedBytes: number;
  totalBytes: number;
  percent: number;
}

export async function uploadChapterFileChunked(params: {
  chapterId: number;
  purpose: 'note' | 'file';
  file: File;
  onProgress?: (progress: UploadProgressInfo) => void;
}): Promise<{ chapter: Chapter }> {
  const { chapterId, purpose, file, onProgress } = params;

  if (file.size <= 0) {
    throw new Error('The selected file is empty.');
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error('File exceeds the 500 MB single-file upload limit.');
  }

  onProgress?.({ uploadedBytes: 0, totalBytes: file.size, percent: 0 });

  const initRes = await apiFetch<{
    upload_id: string;
    chunk_size?: number;
  }>('/api/tutor/uploads/init', {
    method: 'POST',
    body: JSON.stringify({
      chapter_id: chapterId,
      purpose,
      file_name: file.name,
      mime_type: file.type || 'application/octet-stream',
      total_size: file.size,
    }),
  });

  const chunkSize = Math.min(
    initRes.chunk_size || UPLOAD_CHUNK_BYTES,
    UPLOAD_CHUNK_BYTES,
  );

  let offset = 0;
  while (offset < file.size) {
    const end = Math.min(offset + chunkSize, file.size);
    const slice = file.slice(offset, end);

    await apiFetch(`/api/tutor/uploads/${encodeURIComponent(initRes.upload_id)}/chunk`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
      },
      body: slice,
    });

    offset = end;
    onProgress?.({
      uploadedBytes: offset,
      totalBytes: file.size,
      percent: Math.min(99, Math.round((offset / file.size) * 100)),
    });
  }

  const completed = await apiFetch<{ chapter: Chapter }>(
    `/api/tutor/uploads/${encodeURIComponent(initRes.upload_id)}/complete`,
    {
      method: 'POST',
    },
  );

  onProgress?.({
    uploadedBytes: file.size,
    totalBytes: file.size,
    percent: 100,
  });

  return completed;
}

export async function fetchAuthenticatedBlobUrl(
  fileId: string,
  download = false,
): Promise<{ url: string; mimeType: string }> {
  const headers = new Headers(getAuthRequestHeaders());
  const resp = await fetch(
    `/api/files/${encodeURIComponent(fileId)}${download ? '?download=1' : ''}`,
    {
      headers,
      credentials: 'include',
    },
  );
  if (!resp.ok) {
    throw new Error('Could not open file.');
  }
  const blob = await resp.blob();
  return {
    url: URL.createObjectURL(blob),
    mimeType: blob.type || 'application/octet-stream',
  };
}
