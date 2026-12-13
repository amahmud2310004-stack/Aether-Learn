import React, { useEffect, useRef, useState } from 'react';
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
import { clampPdfZoom, computePdfPageScale } from '../utils/pdfHelpers';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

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
}

function PdfPageCanvas({
  pdfDoc,
  pageNumber,
  containerWidth,
  zoom,
  viewerLabel,
  scrollRoot,
}: PdfPageCanvasProps) {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [shouldRender, setShouldRender] = useState<boolean>(pageNumber <= 2);
  const [renderedSize, setRenderedSize] = useState<{ w: number; h: number } | null>(null);

  // Lazy-activate pages near the scroll viewport so multi-hundred-page PDFs stay fast and memory-safe
  useEffect(() => {
    if (shouldRender) return;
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
        rootMargin: '800px 0px',
      },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [shouldRender, scrollRoot]);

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
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const hiDpiViewport = page.getViewport({ scale: cssScale * dpr });

        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;

        const ctx = canvas.getContext('2d');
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
          ctx.font = `600 ${Math.max(16, Math.round(canvas.width * 0.032))}px "Space Grotesk", sans-serif`;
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
  }, [shouldRender, pdfDoc, pageNumber, containerWidth, zoom, viewerLabel]);

  return (
    <div
      ref={wrapperRef}
      data-testid={`pdf-page-${pageNumber}`}
      className="relative mx-auto flex flex-col items-center gap-1.5"
    >
      <div
        className="relative rounded-lg overflow-hidden shadow-[0_14px_38px_-12px_rgba(0,0,0,0.75)] ring-1 ring-slate-700/60 bg-white flex items-center justify-center"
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
          <span className="text-xs font-mono text-slate-400">Page {pageNumber}</span>
        )}
      </div>
      <span className="text-[11px] font-mono text-slate-500">Page {pageNumber}</span>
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
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [expanded, setExpanded] = useState<boolean>(false);
  const [containerWidth, setContainerWidth] = useState<number>(640);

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

  // Stream PDF strictly via HTTP 206 byte ranges (never triggering a full-file download)
  useEffect(() => {
    let active = true;
    let activeLoadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;

    setLoading(true);
    setError(null);
    setPdfDoc(null);
    setNumPages(0);

    class RangePdfTransport extends pdfjsLib.PDFDataRangeTransport {
      private fileUrl: string;
      private authHeaders: Record<string, string>;
      private controllers = new Set<AbortController>();

      constructor(length: number, fileUrl: string, authHeaders: Record<string, string>) {
        super(length, null);
        this.fileUrl = fileUrl;
        this.authHeaders = authHeaders;
      }

      override requestDataRange(begin: number, end: number): void {
        const controller = new AbortController();
        this.controllers.add(controller);
        const safeEnd = Math.max(begin, end - 1);

        fetch(this.fileUrl, {
          headers: {
            ...this.authHeaders,
            Range: `bytes=${begin}-${safeEnd}`,
          },
          credentials: 'include',
          signal: controller.signal,
        })
          .then(async (resp) => {
            if (!resp.ok) {
              throw new Error(`Range request failed (${resp.status})`);
            }
            const buf = await resp.arrayBuffer();
            if (!controller.signal.aborted) {
              this.onDataRange(begin, new Uint8Array(buf));
            }
          })
          .catch(() => {
            // Aborted or cancelled range requests are ignored during unmount
          })
          .finally(() => {
            this.controllers.delete(controller);
          });
      }

      override abort(): void {
        for (const ctrl of this.controllers) {
          ctrl.abort();
        }
        this.controllers.clear();
      }
    }

    const loadPdf = async () => {
      try {
        const fileUrl = `/api/files/${encodeURIComponent(fileId)}`;
        const authHeaders = getAuthRequestHeaders();

        // Fast HEAD probe gets exact byte length in ~50ms so PDF.js only requests needed 1 MB ranges
        let knownLength: number | undefined;
        let supportsRanges = false;
        try {
          const headResp = await fetch(fileUrl, {
            method: 'HEAD',
            headers: authHeaders,
            credentials: 'include',
          });
          if (headResp.ok) {
            const lenHeader = headResp.headers.get('content-length');
            const parsedLen = lenHeader ? Number(lenHeader) : NaN;
            if (Number.isFinite(parsedLen) && parsedLen > 0) {
              knownLength = parsedLen;
            }
            supportsRanges = (headResp.headers.get('accept-ranges') || '').toLowerCase().includes('bytes');
          }
        } catch {
          // Fall back to direct URL loading if HEAD is unavailable
        }

        if (!active) return;

        if (knownLength && supportsRanges) {
          const transport = new RangePdfTransport(knownLength, fileUrl, authHeaders);
          activeLoadingTask = pdfjsLib.getDocument({
            range: transport,
            rangeChunkSize: 1024 * 1024, // 1 MB chunks: fast & safely under Vercel 4.5 MB response limit
            disableAutoFetch: true,
            useSystemFonts: true,
          });
        } else {
          activeLoadingTask = pdfjsLib.getDocument({
            url: fileUrl,
            httpHeaders: authHeaders,
            withCredentials: true,
            useSystemFonts: true,
            disableAutoFetch: true,
            rangeChunkSize: 1024 * 1024,
          });
        }

        const loadedDoc = await activeLoadingTask.promise;
        if (!active) {
          void activeLoadingTask.destroy();
          return;
        }
        setPdfDoc(loadedDoc);
        setNumPages(loadedDoc.numPages);
      } catch (err) {
        if (!active) return;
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
          <div className="py-20 text-center space-y-2">
            <div className="w-6 h-6 mx-auto rounded-full border-2 border-[#006673] border-t-transparent animate-spin" />
            <p className="text-xs text-[#3D494B]">Streaming protected PDF document...</p>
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
            />
          ))
        ) : null}
      </div>
    </div>
  );
}
