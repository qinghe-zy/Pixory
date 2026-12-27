/**
 * Offscreen HTML5 Canvas 2D renderer for WP3 true miniature photo-tile Photomosaic posters.
 * Loads each unique candidate thumbnail data URI at most once (low memory, zero RN Image views).
 */

export interface PhotomosaicExportPayload {
  canvasWidth: number;
  canvasHeight: number;
  cols: number;
  rows: number;
  guideDataUri: string | null;
  guideAlpha: number;
  candidates: Array<{
    hex: string;
    dataUri: string | null;
  }>;
  assignments: Array<{
    col: number;
    row: number;
    candidateIndex: number;
    targetHex: string;
  }>;
}

export function buildPhotomosaicPosterHtml(payload: PhotomosaicExportPayload): string {
  const safeCanvasW = Math.max(256, Math.min(4096, Math.round(Number(payload.canvasWidth) || 2400)));
  const safeCanvasH = Math.max(256, Math.min(4096, Math.round(Number(payload.canvasHeight) || 3200)));
  const sanitizedPayload = {
    ...payload,
    canvasWidth: safeCanvasW,
    canvasHeight: safeCanvasH,
  };
  const safeJson = JSON.stringify(sanitizedPayload)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `<!doctype html>
<html>
<head><meta charset="utf-8" /></head>
<body style="margin:0;background:#070709;overflow:hidden;">
<canvas id="c" width="${safeCanvasW}" height="${safeCanvasH}"></canvas>
<script>
(async function() {
  try {
    const data = ${safeJson};
    const canvas = document.getElementById('c');
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#070709';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const tileW = canvas.width / data.cols;
    const tileH = canvas.height / data.rows;

    function loadImg(src) {
      if (!src) return Promise.resolve(null);
      return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => resolve(null);
        img.src = src;
      });
    }

    const loadedImgs = await Promise.all(data.candidates.map((c) => loadImg(c.dataUri)));

    for (let i = 0; i < data.assignments.length; i++) {
      const cell = data.assignments[i];
      const img = loadedImgs[cell.candidateIndex];
      const x = cell.col * tileW;
      const y = cell.row * tileH;
      if (img) {
        const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
        const cellRatio = tileW / Math.max(1, tileH);
        let sx = 0, sy = 0, sw = img.naturalWidth, sh = img.naturalHeight;
        if (imgRatio > cellRatio) {
          sw = img.naturalHeight * cellRatio;
          sx = (img.naturalWidth - sw) * 0.5;
        } else {
          sh = img.naturalWidth / cellRatio;
          sy = (img.naturalHeight - sh) * 0.5;
        }
        ctx.drawImage(img, sx, sy, sw, sh, x, y, tileW + 0.5, tileH + 0.5);
      } else {
        ctx.fillStyle = (data.candidates[cell.candidateIndex] && data.candidates[cell.candidateIndex].hex) || cell.targetHex;
        ctx.fillRect(x, y, tileW + 0.5, tileH + 0.5);
      }
    }

    if (data.guideDataUri && data.guideAlpha > 0) {
      const guide = await loadImg(data.guideDataUri);
      if (guide) {
        ctx.save();
        ctx.globalAlpha = Math.min(0.28, Math.max(0, data.guideAlpha));
        ctx.drawImage(guide, 0, 0, canvas.width, canvas.height);
        ctx.restore();
      }
    }

    const out = canvas.toDataURL('image/jpeg', 0.92);
    window.ReactNativeWebView.postMessage(JSON.stringify({ ok: true, dataUri: out }));
  } catch (err) {
    window.ReactNativeWebView.postMessage(JSON.stringify({ ok: false, error: String(err && err.message || err) }));
  }
})();
</script>
</body>
</html>`;
}
