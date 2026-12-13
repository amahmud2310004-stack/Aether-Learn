import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/types/src/display/api';
import {
  FileText,
  Lock,
  Maximize2,
  Minimize2,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { getAuthRequestHeaders } from '../lib/api';
import {
  PDF_INLINE_FETCH_MAX_BYTES,
  PDF_RANGE_CHUNK_BYTES,
  clampPdfZoom,
  computePdfPageScale,
  computeTailPrefetchRange,
  formatFileSize,
  parseContentRangeTotal,
} from '../utils/pdfHelpers';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

// ============================================================================
// IN-MEMORY SESSION LRU CACHE FOR INSTANT RE-OPENS & ZERO REDUNDANT RANGE HITS
// ============================================================================

interface CachedPdfEntry {
  totalSize: number;
  fullData?: Uint8Array;
  chunks: Map<string, Uint8Array>;
  cachedBytes: number;
  lastUsed: number;
}

const MAX_SESSION_CACHE_BYTES = 48 * 1024 * 1024; // 48 MB safe tab memory cap
const pdfSessionCache = new Map<string, CachedPdfEntry>();

function getTotalCachedBytes(): number {
  let sum = 0;
  for (const entry of pdfSessionCache.values()) {
    sum += entry.cachedBytes;
  }
  return sum;
}

function evictCacheIfNeeded(excludeFileId: string) {
  if (getTotalCachedBytes() <= MAX_SESSION_CACHE_BYTES) return;
  const entries = [...pdfSessionCache.entries()]
    .filter(([id]) => id !== excludeFileId)
    .sort((a, b) => a[1].lastUsed - b[1].lastUsed);
  for (const [id] of entries) {
    pdfSessionCache.delete(id);
    if (getTotalCachedBytes() <= MAX_SESSION_CACHE_BYTES) break;
  }
}

function getOrCreateCacheEntry(fileId: string, totalSize: number): CachedPdfEntry {
  let entry = pdfSessionCache.get(fileId);
  if (!entry || entry.totalSize !== totalSize) {
    entry = {
      totalSize,
      chunks: new Map(),
      cachedBytes: 0,
      lastUsed: Date.now(),
    };
    pdfSessionCache.set(fileId, entry);
  } else {
    entry.lastUsed = Date.now();
  }
  return entry;
}

function storeCachedChunk(fileId: string, totalSize: number, key: string, bytes: Uint8Array) {
  if (bytes.byteLength > 4 * 1024 * 1024) return;
  const entry = getOrCreateCacheEntry(fileId, totalSize);
  if (!entry.chunks.has(key)) {
    entry.chunks.set(key, bytes);
    entry.cachedBytes += bytes.byteLength;
    evictCacheIfNeeded(fileId);
  }
}

// ============================================================================
// FAST-START RANGE TRANSPORT WITH PARALLEL TAIL XREF PREFETCH + DEDUPING
// ============================================================================

class FastRangePdfTransport extends pdfjsLib.PDFDataRangeTransport {
  private fileId: string;
  private totalSize: number;
  private fileUrl: string;
  private authHeaders: Record<string, string>;
  private controllers = new Set<AbortController>();
  private inFlight = new Map<string, Promise<Uint8Array>>();
  private aborted = false;

  constructor(
    fileId: string,
    totalSize: number,
    initialData: Uint8Array,
    fileUrl: string,
    authHeaders: Record<string, string>,
  ) {
    super(totalSize, initialData.slice());
    this.fileId = fileId;
    this.totalSize = totalSize;
    this.fileUrl = fileUrl;
    this.authHeaders = authHeaders;

    // Immediately prefetch the tail xref/trailer chunk in parallel before PDF.js asks for it
    const tail = computeTailPrefetchRange(totalSize, PDF_RANGE_CHUNK_BYTES);
    if (tail) {
      void this.fetchChunkBytes(tail.begin, tail.end).catch(() => {
        // Ignore speculative prefetch errors
      });
    }
  }

  private fetchChunkBytes(begin: number, end: number): Promise<Uint8Array> {
    const safeEnd = Math.min(this.totalSize, Math.max(begin + 1, end));
    const key = `${begin}-${safeEnd}`;

    const entry = pdfSessionCache.get(this.fileId);
    const cached = entry?.chunks.get(key);
    if (cached) {
      entry!.lastUsed = Date.now();
      return Promise.resolve(cached);
    }

    const existing = this.inFlight.get(key);
    if (existing) {
      return existing;
    }

    const controller = new AbortController();
    this.controllers.add(controller);

    const promise = fetch(this.fileUrl, {
      headers: {
        ...this.authHeaders,
        Range: `bytes=${begin}-${safeEnd - 1}`,
      },
      credentials: 'include',
      signal: controller.signal,
    })
      .then(async (resp) => {
        if (!resp.ok && resp.status !== 206) {
          throw new Error(`Range request failed (${resp.status})`);
        }
        const bytes = new Uint8Array(await resp.arrayBuffer());
        storeCachedChunk(this.fileId, this.totalSize, key, bytes);
        return bytes;
      })
      .finally(() => {
        this.controllers.delete(controller);
        this.inFlight.delete(key);
      });

    this.inFlight.set(key, promise);
    return promise;
  }

  override requestDataRange(begin: number, end: number): void {
    if (this.aborted) return;
    void this.fetchChunkBytes(begin, end)
      .then((bytes) => {
        if (!this.aborted) {
          this.onDataRange(begin, bytes.slice());
        }
      })
      .catch(() => {
        // Aborted or transient range cancellations are ignored during unmount
      });
  }

  override abort(): void {
    this.aborted = true;
    for (const ctrl of this.controllers) {
      ctrl.abort();
    }
    this.controllers.clear();
    this.inFlight.clear();
  }
}

// ============================================================================
// COMPONENTS
// ============================================================================

interface ProtectedPdfReaderProps {
  fileId: string;
  fileName: string;
  viewerLabel?: string;
  maxHeightClass?: string;
}

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  containerWidth: number;
  zoom: number;
  viewerLabel?: string;
  scrollRoot: HTMLDivElement | null;
  firstPageReady: boolean;
  onFirstPageRendered?: () => void;
}

function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  containerWidth,
  zoom,
  viewerLabel,
  scrollRoot,
  firstPageReady,
  onFirstPageRendered,
}: PdfPageCanvasProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  // Render Page 1 with exclusive top priority so time-to-first-page is minimal
  const [shouldRender, setShouldRender] = useState<boolean>(pageNumber === 1);
  const [renderedSize, setRenderedSize] = useState<{ w: number; h: number } | null>(null);

  // Gently pre-warm Page 2 right after Page 1 paints
  useEffect(() => {
    if (pageNumber === 2 && firstPageReady && !shouldRender) {
      setShouldRender(true);
    }
  }, [pageNumber, firstPageReady, shouldRender]);

  // Lazy-activate pages near the scroll viewport so multi-hundred-page PDFs stay fast and memory-safe
  useEffect(() => {
    if (shouldRender) return;
    if (pageNumber > 1 && !firstPageReady) return;

    const el = wrapperRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setShouldRender(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldRender(true);
          observer.disconnect();
        }
      },
      {
        root: scrollRoot,
        rootMargin: '500px 0px',
      },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [shouldRender, scrollRoot, pageNumber, firstPageReady]);

  useEffect(() => {
    if (!shouldRender) return;
    let cancelled = false;
    let activeTask: RenderTask | null = null;

    const renderPage = async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const cssScale = computePdfPageScale(baseViewport.width, containerWidth, zoom);
        const cssViewport = page.getViewport({ scale: cssScale });
        // Crisp 1.5x DPR at 100% zoom (~40% faster canvas rasterization), scaling up to 2x when zoomed in
        const maxDpr = zoom > 1.2 ? 2 : 1.5;
        const dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
        const hiDpiViewport = page.getViewport({ scale: cssScale * dpr });

        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;

        canvas.width = Math.floor(hiDpiViewport.width);
        canvas.height = Math.floor(hiDpiViewport.height);
        canvas.style.width = `${Math.floor(cssViewport.width)}px`;
        canvas.style.height = `${Math.floor(cssViewport.height)}px`;

        setRenderedSize({
          w: Math.floor(cssViewport.width),
          h: Math.floor(cssViewport.height),
        });

        ctx.save();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();

        activeTask = page.render({
          canvasContext: ctx,
          viewport: hiDpiViewport,
          canvas,
        });
        await activeTask.promise;

        // Paint subtle diagonal view-only watermark directly onto canvas when viewerLabel is set
        if (!cancelled && viewerLabel) {
          ctx.save();
          ctx.translate(canvas.width / 2, canvas.height / 2);
          ctx.rotate(-Math.PI / 6);
          ctx.font = `600 ${Math.max(16, Math.round(canvas.width * 0.032))}px "Spline Sans", sans-serif`;
          ctx.fillStyle = 'rgba(15, 23, 42, 0.055)';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          const stamp = `${viewerLabel} · View Only`;
          const stepY = Math.max(160, Math.round(canvas.height * 0.28));
          for (let y = -canvas.height; y <= canvas.height; y += stepY) {
            ctx.fillText(stamp, 0, y);
          }
          ctx.restore();
        }

        if (!cancelled && pageNumber === 1) {
          onFirstPageRendered?.();
        }
      } catch (err) {
        if (err && typeof err === 'object' && 'name' in err && err.name === 'RenderingCancelledException') {
          return;
        }
        // Ignore transient cancellation errors when resizing/zooming quickly
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      if (activeTask) {
        try {
          activeTask.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [shouldRender, pdfDoc, pageNumber, containerWidth, zoom, viewerLabel, onFirstPageRendered]);

  return (
    <div
      ref={wrapperRef}
      data-testid={`pdf-page-${pageNumber}`}
      className="relative mx-auto flex flex-col items-center gap-1.5"
    >
      <div
        className="relative rounded-lg overflow-hidden shadow-[0_12px_32px_-12px_rgba(0,31,36,0.28)] ring-1 ring-[#BDC9CB] bg-white flex items-center justify-center"
        style={
          renderedSize
            ? { width: renderedSize.w, minHeight: renderedSize.h }
            : { width: Math.min(Math.max(260, containerWidth - 32), 680), minHeight: 460 }
        }
      >
        {shouldRender ? (
          <canvas
            ref={canvasRef}
            draggable={false}
            onContextMenu={(e) => e.preventDefault()}
            onDragStart={(e) => e.preventDefault()}
            className="block select-none pointer-events-none"
          />
        ) : (
          <span className="text-xs font-mono text-[#6E797B]">Page {pageNumber}</span>
        )}
      </div>
      <span className="text-[11px] font-mono text-[#6E797B]">Page {pageNumber}</span>
    </div>
  );
}

export function ProtectedPdfReader({
  fileId,
  fileName,
  viewerLabel,
  maxHeightClass = 'max-h-[720px]',
}: ProtectedPdfReaderProps) {
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollRoot, setScrollRoot] = useState<HTMLDivElement | null>(null);
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadingStage, setLoadingStage] = useState<string>('Opening protected PDF...');
  const [firstPageReady, setFirstPageReady] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [expanded, setExpanded] = useState<boolean>(false);
  const [containerWidth, setContainerWidth] = useState<number>(640);

  const handleFirstPageRendered = useCallback(() => {
    setFirstPageReady(true);
  }, []);

  // Track available reading width cleanly for pixel-exact responsive page fitting
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    setScrollRoot(el);
    const updateWidth = () => {
      const w = el.clientWidth;
      if (w > 120) {
        setContainerWidth(w);
      }
    };
    updateWidth();
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [expanded]);

  // Block Save (Ctrl/Cmd+S) and Print (Ctrl/Cmd+P) shortcuts while reading a protected PDF
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && ['s', 'p'].includes(e.key.toLowerCase())) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  // Fast-start PDF loader: Zero HEAD probe, instant cache hit, single-pass for <=3.5 MB, parallel tail-prefetch 256 KB ranges for large PDFs
  useEffect(() => {
    let active = true;
    let activeLoadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
    const abortController = new AbortController();

    setLoading(true);
    setLoadingStage('Opening protected PDF...');
    setFirstPageReady(false);
    setError(null);
    setPdfDoc(null);
    setNumPages(0);

    const loadPdf = async () => {
      try {
        const fileUrl = `/api/files/${encodeURIComponent(fileId)}`;
        const authHeaders = getAuthRequestHeaders();

        // 1. Instant in-memory session cache check (0ms reopen when switching tabs/chapters)
        const cachedEntry = pdfSessionCache.get(fileId);
        if (cachedEntry?.fullData) {
          cachedEntry.lastUsed = Date.now();
          activeLoadingTask = pdfjsLib.getDocument({
            data: cachedEntry.fullData.slice(),
            useSystemFonts: true,
          });
        } else {
          // 2. Single fast-start request for the first 256 KB (no extra HEAD round-trip!)
          const firstChunkEnd = PDF_RANGE_CHUNK_BYTES - 1;
          const firstResp = await fetch(fileUrl, {
            headers: {
              ...authHeaders,
              Range: `bytes=0-${firstChunkEnd}`,
            },
            credentials: 'include',
            signal: abortController.signal,
          });

          if (!firstResp.ok && firstResp.status !== 206) {
            throw new Error(`Unable to load PDF (${firstResp.status}).`);
          }

          const firstBytes = new Uint8Array(await firstResp.arrayBuffer());
          if (!active) return;

          const contentRange = firstResp.headers.get('content-range');
          const totalSize =
            parseContentRangeTotal(contentRange) ??
            (firstResp.status === 200 ? firstBytes.byteLength : null);

          // Case A: Entire PDF already arrived in the very first 256 KB response
          if (firstResp.status === 200 || !totalSize || totalSize <= firstBytes.byteLength) {
            const entry = getOrCreateCacheEntry(fileId, firstBytes.byteLength);
            entry.fullData = firstBytes;
            entry.cachedBytes = firstBytes.byteLength;
            evictCacheIfNeeded(fileId);

            activeLoadingTask = pdfjsLib.getDocument({
              data: firstBytes.slice(),
              useSystemFonts: true,
            });
          } else if (totalSize <= PDF_INLINE_FETCH_MAX_BYTES) {
            // Case B: Small/medium PDF (<= 3.5 MB) — grab remainder in ONE single request instead of 6+ range hops
            setLoadingStage(`Loading ${formatFileSize(totalSize)} document...`);
            const restResp = await fetch(fileUrl, {
              headers: {
                ...authHeaders,
                Range: `bytes=${firstBytes.byteLength}-${totalSize - 1}`,
              },
              credentials: 'include',
              signal: abortController.signal,
            });

            if (restResp.ok || restResp.status === 206) {
              const restBytes = new Uint8Array(await restResp.arrayBuffer());
              if (!active) return;
              const combined = new Uint8Array(firstBytes.byteLength + restBytes.byteLength);
              combined.set(firstBytes, 0);
              combined.set(restBytes, firstBytes.byteLength);

              const entry = getOrCreateCacheEntry(fileId, combined.byteLength);
              entry.fullData = combined;
              entry.cachedBytes = combined.byteLength;
              evictCacheIfNeeded(fileId);

              activeLoadingTask = pdfjsLib.getDocument({
                data: combined.slice(),
                useSystemFonts: true,
              });
            } else {
              // Fall back to range streaming if remainder fetch fails
              storeCachedChunk(fileId, totalSize, `0-${firstBytes.byteLength}`, firstBytes);
              const transport = new FastRangePdfTransport(
                fileId,
                totalSize,
                firstBytes,
                fileUrl,
                authHeaders,
              );
              activeLoadingTask = pdfjsLib.getDocument({
                range: transport,
                rangeChunkSize: PDF_RANGE_CHUNK_BYTES,
                disableAutoFetch: true,
                disableStream: true,
                useSystemFonts: true,
              });
            }
          } else {
            // Case C: Large PDF (> 3.5 MB up to 500 MB) — 256 KB range streaming + immediate parallel tail xref prefetch
            setLoadingStage(`Streaming ${formatFileSize(totalSize)} document...`);
            storeCachedChunk(fileId, totalSize, `0-${firstBytes.byteLength}`, firstBytes);
            const transport = new FastRangePdfTransport(
              fileId,
              totalSize,
              firstBytes,
              fileUrl,
              authHeaders,
            );
            activeLoadingTask = pdfjsLib.getDocument({
              range: transport,
              rangeChunkSize: PDF_RANGE_CHUNK_BYTES,
              disableAutoFetch: true,
              disableStream: true,
              useSystemFonts: true,
            });
          }
        }

        const loadedDoc = await activeLoadingTask.promise;
        if (!active) {
          void activeLoadingTask.destroy();
          return;
        }
        setPdfDoc(loadedDoc);
        setNumPages(loadedDoc.numPages);
      } catch (err) {
        if (!active || abortController.signal.aborted) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to render this PDF document.',
        );
      } finally {
        if (active) setLoading(false);
      }
    };

    void loadPdf();

    return () => {
      active = false;
      abortController.abort();
      if (activeLoadingTask) {
        void activeLoadingTask.destroy();
      }
    };
  }, [fileId]);

  const pageNumbers = Array.from({ length: numPages }, (_, idx) => idx + 1);

  return (
    <div
      data-testid="protected-pdf-reader"
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      className={`protected-pdf-surface flex flex-col overflow-hidden ${
        expanded
          ? 'fixed inset-0 z-50 bg-[#F6FAFB] p-3 sm:p-5 gap-3'
          : 'rounded-2xl border border-[#BDC9CB] bg-white shadow-[0_10px_30px_-14px_rgba(0,31,36,0.12)]'
      }`}
    >
      {/* Clean View-Only Toolbar — Zero Download / Zero Print Controls */}
      <div className="px-4 py-3 border-b border-[#BDC9CB] bg-white flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center justify-center w-9 h-9 rounded-[10px] bg-[#FFDAD3] text-[#5B190E] shrink-0">
            <FileText className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <p className="text-xs sm:text-sm font-semibold text-[#171C1E] truncate">{fileName}</p>
            <div className="flex items-center gap-2 text-[11px] text-[#3D494B]">
              <span className="inline-flex items-center gap-1 text-[#006673] font-medium">
                <Lock className="w-3 h-3" />
                <span>View-only · Download disabled</span>
              </span>
              {numPages > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {numPages} {numPages === 1 ? 'page' : 'pages'}
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => setZoom((z) => clampPdfZoom(z - 0.15))}
            disabled={zoom <= 0.75}
            aria-label="Zoom out PDF"
            className="p-1.5 rounded-lg border border-[#BDC9CB] bg-[#F0F4F5] text-[#171C1E] hover:border-[#006673] hover:text-[#006673] disabled:opacity-40 cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="px-2 text-[11px] font-mono font-medium text-[#171C1E] tabular-nums min-w-[44px] text-center">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => clampPdfZoom(z + 0.15))}
            disabled={zoom >= 2.0}
            aria-label="Zoom in PDF"
            className="p-1.5 rounded-lg border border-[#BDC9CB] bg-[#F0F4F5] text-[#171C1E] hover:border-[#006673] hover:text-[#006673] disabled:opacity-40 cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          {zoom !== 1 && (
            <button
              type="button"
              onClick={() => setZoom(1)}
              aria-label="Reset PDF zoom"
              className="p-1.5 rounded-lg border border-[#BDC9CB] bg-[#F0F4F5] text-[#171C1E] hover:border-[#006673] hover:text-[#006673] cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="ml-1 px-2.5 py-1.5 rounded-lg border border-[#BDC9CB] bg-[#D2F7FF] text-xs font-medium text-[#001F24] hover:border-[#006673] flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            {expanded ? (
              <>
                <Minimize2 className="w-3.5 h-3.5" />
                <span>Exit Fullscreen</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5" />
                <span>Expand</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Scrollable Exact-Page PDF Canvas Stack */}
      <div
        ref={scrollContainerRef}
        className={`w-full overflow-auto bg-[#EAEFF0] p-4 sm:p-5 space-y-5 ${
          expanded ? 'flex-1 rounded-xl border border-[#BDC9CB]' : maxHeightClass
        }`}
      >
        {loading ? (
          <div className="py-20 text-center space-y-2.5">
            <div className="w-6 h-6 mx-auto rounded-full border-2 border-[#006673] border-t-transparent animate-spin" />
            <p className="text-xs font-medium text-[#3D494B]">{loadingStage}</p>
          </div>
        ) : error ? (
          <div className="py-16 text-center space-y-2">
            <p className="text-sm font-semibold text-[#5B190E]">Unable to display PDF</p>
            <p className="text-xs text-[#3D494B]">{error}</p>
          </div>
        ) : pdfDoc ? (
          pageNumbers.map((pageNum) => (
            <PdfPageCanvas
              key={`${fileId}-p${pageNum}`}
              pdfDoc={pdfDoc}
              pageNumber={pageNum}
              containerWidth={containerWidth}
              zoom={zoom}
              viewerLabel={viewerLabel}
              scrollRoot={scrollRoot}
              firstPageReady={firstPageReady}
              onFirstPageRendered={pageNum === 1 ? handleFirstPageRendered : undefined}
            />
          ))
        ) : null}
      </div>
    </div>
  );
}
