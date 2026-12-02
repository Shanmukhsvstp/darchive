"use client";

import { useEffect, useRef, useState } from "react";

export default function PdfThumbnail({ src, title }) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const [visible, setVisible] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true);
        observer.disconnect();
      }
    }, { rootMargin: "200px" });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    let loadingTask;
    let renderTask;

    async function renderFirstPage() {
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          "pdfjs-dist/build/pdf.worker.min.mjs",
          import.meta.url,
        ).toString();
        loadingTask = pdfjs.getDocument({ url: src, withCredentials: true });
        const document = await loadingTask.promise;
        const page = await document.getPage(1);
        const baseViewport = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: 360 / baseViewport.width });
        const canvas = canvasRef.current;
        if (cancelled || !canvas) return;

        canvas.width = viewport.width;
        canvas.height = viewport.height;
        renderTask = page.render({
          canvasContext: canvas.getContext("2d"),
          viewport,
        });
        await renderTask.promise;
      } catch {
        if (!cancelled) setFailed(true);
      }
    }

    renderFirstPage();
    return () => {
      cancelled = true;
      renderTask?.cancel();
      loadingTask?.destroy();
    };
  }, [src, visible]);

  if (failed) {
    return (
      <div className="pdf-thumb-container">
        <iframe
          className="pdf-thumb-frame"
          src={`${src}#page=1&toolbar=0&navpanes=0`}
          title={`First page of ${title}`}
          loading="lazy"
        />
      </div>
    );
  }
  return (
    <div ref={containerRef} className="pdf-thumb-container">
      {visible
        ? <canvas ref={canvasRef} className="pdf-thumb" aria-label={`First page of ${title}`} />
        : <span className="pdf-thumb-placeholder" aria-hidden="true">Loading preview…</span>}
    </div>
  );
}
