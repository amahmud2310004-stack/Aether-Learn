export const MAX_UPLOAD_BYTES = 500 * 1024 * 1024; // 500 MB per single file
export const UPLOAD_CHUNK_BYTES = 3 * 1024 * 1024; // 3 MB chunks (below Vercel 4.5 MB limit & exact multiple of Drive 256 KB)
export const PDF_RANGE_CHUNK_BYTES = 256 * 1024; // 256 KB chunks: 4x faster per Google Drive/Vercel hop than 1 MB
export const PDF_INLINE_FETCH_MAX_BYTES = 3.5 * 1024 * 1024; // Fetch <= 3.5 MB PDFs in a single pass (safely under Vercel 4.5 MB limit)

export interface FileMetaLike {
  file_id?: string | null;
  file_name?: string | null;
  mime_type?: string | null;
}

/**
 * Determines whether a stored chapter note or attachment is a PDF document
 * that should be rendered page-for-page inside the view-only ProtectedPdfReader.
 */
export function isPdfDocument(file?: FileMetaLike | null): boolean {
  if (!file || !file.file_id) return false;
  const mime = (file.mime_type || '').toLowerCase();
  const name = (file.file_name || '').toLowerCase();
  return mime === 'application/pdf' || name.endsWith('.pdf');
}

/**
 * Clamps PDF reader zoom between 75% and 200% in crisp increments.
 */
export function clampPdfZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(0.75, Math.min(2.0, Math.round(zoom * 100) / 100));
}

/**
 * Computes canvas viewport scale so each PDF page fits the reader width cleanly
 * while respecting the user's zoom factor.
 */
export function computePdfPageScale(
  pageWidthAtScale1: number,
  containerWidth: number,
  zoom: number,
): number {
  if (!Number.isFinite(pageWidthAtScale1) || pageWidthAtScale1 <= 0) return 1;
  const usableWidth = Math.max(260, containerWidth - 32);
  const fitScale = usableWidth / pageWidthAtScale1;
  return Math.max(0.4, Math.min(3.5, fitScale * clampPdfZoom(zoom)));
}

/**
 * Parses an HTTP Range header (e.g. "bytes=0-65535" or "bytes=1024-" or "bytes=-512")
 * into inclusive [start, end] offsets for 206 Partial Content streaming.
 */
export function parseByteRange(
  rangeHeader: string | undefined,
  totalSize: number,
): { start: number; end: number } | null {
  if (!rangeHeader || !Number.isFinite(totalSize) || totalSize <= 0) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match) return null;

  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return null;

  let start: number;
  let end: number;

  if (rawStart === '') {
    // Suffix byte range: last N bytes
    const suffixLen = Number(rawEnd);
    if (!Number.isFinite(suffixLen) || suffixLen <= 0) return null;
    start = Math.max(0, totalSize - suffixLen);
    end = totalSize - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? totalSize - 1 : Math.min(totalSize - 1, Number(rawEnd));
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= totalSize) {
    return null;
  }
  return { start, end };
}

/**
 * Extracts total byte length from an HTTP 206 Content-Range header
 * (e.g. "bytes 0-262143/18432000" -> 18432000), eliminating a separate HEAD probe.
 */
export function parseContentRangeTotal(contentRange: string | null | undefined): number | null {
  if (!contentRange) return null;
  const match = /^bytes\s+\d+-\d+\/(\d+)$/i.exec(contentRange.trim());
  if (!match) return null;
  const total = Number(match[1]);
  return Number.isFinite(total) && total > 0 ? total : null;
}

/**
 * Computes the PDF.js-aligned tail chunk range [begin, end) (exclusive end) so we can
 * prefetch the PDF xref/trailer in parallel immediately after receiving the first chunk.
 */
export function computeTailPrefetchRange(
  totalSize: number,
  chunkSize: number = PDF_RANGE_CHUNK_BYTES,
): { begin: number; end: number } | null {
  if (!Number.isFinite(totalSize) || !Number.isFinite(chunkSize) || chunkSize <= 0) return null;
  if (totalSize <= chunkSize) return null;
  const lastChunkBegin = Math.floor((totalSize - 1) / chunkSize) * chunkSize;
  const begin = Math.max(chunkSize, lastChunkBegin);
  if (begin >= totalSize) return null;
  return { begin, end: totalSize };
}

/**
 * Formats byte counts cleanly for upload progress UI (e.g., "142.5 MB").
 */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
