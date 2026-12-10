import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_UPLOAD_BYTES,
  UPLOAD_CHUNK_BYTES,
  clampPdfZoom,
  computePdfPageScale,
  formatFileSize,
  isPdfDocument,
  parseByteRange,
} from './pdfHelpers.ts';

describe('pdfHelpers', () => {
  it('enforces a 500 MB single-file upload limit and 3 MB proxy-safe chunks', () => {
    assert.equal(MAX_UPLOAD_BYTES, 500 * 1024 * 1024);
    assert.equal(UPLOAD_CHUNK_BYTES, 3 * 1024 * 1024);
  });

  it('identifies PDF documents by mime type or .pdf filename extension', () => {
    assert.equal(isPdfDocument({ file_id: 'f1', file_name: 'chapter1.pdf', mime_type: 'application/pdf' }), true);
    assert.equal(isPdfDocument({ file_id: 'f2', file_name: 'LECTURE.PDF', mime_type: 'application/octet-stream' }), true);
    assert.equal(isPdfDocument({ file_id: 'f3', file_name: 'notes.docx', mime_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }), false);
    assert.equal(isPdfDocument({ file_id: null, file_name: 'missing.pdf', mime_type: 'application/pdf' }), false);
    assert.equal(isPdfDocument(null), false);
  });

  it('clamps PDF zoom safely between 0.75 and 2.0', () => {
    assert.equal(clampPdfZoom(0.2), 0.75);
    assert.equal(clampPdfZoom(1.15), 1.15);
    assert.equal(clampPdfZoom(5), 2.0);
    assert.equal(clampPdfZoom(Number.NaN), 1);
  });

  it('computes responsive page scale fitting container width cleanly', () => {
    const scale = computePdfPageScale(612, 644, 1);
    assert.equal(scale, 1);
    const zoomed = computePdfPageScale(612, 644, 1.5);
    assert.equal(zoomed, 1.5);
  });

  it('parses standard, open-ended, and suffix HTTP Range headers accurately', () => {
    assert.deepEqual(parseByteRange('bytes=0-65535', 100000), { start: 0, end: 65535 });
    assert.deepEqual(parseByteRange('bytes=50000-200000', 100000), { start: 50000, end: 99999 });
    assert.deepEqual(parseByteRange('bytes=1024-', 4096), { start: 1024, end: 4095 });
    assert.deepEqual(parseByteRange('bytes=-512', 4096), { start: 3584, end: 4095 });
    assert.equal(parseByteRange('bytes=5000-6000', 4096), null);
    assert.equal(parseByteRange('bytes=200-100', 4096), null);
    assert.equal(parseByteRange('invalid', 4096), null);
    assert.equal(parseByteRange(undefined, 4096), null);
  });

  it('formats byte sizes cleanly for progress indicators', () => {
    assert.equal(formatFileSize(0), '0 B');
    assert.equal(formatFileSize(512), '512 B');
    assert.equal(formatFileSize(1536), '1.5 KB');
    assert.equal(formatFileSize(500 * 1024 * 1024), '500.0 MB');
  });
});
