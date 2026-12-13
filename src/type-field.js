/**
 * Particle-sampled typographic field for hero headline glyphs.
 * Splits `.title-word` elements into invisible `.type-glyph` measurement &
 * accessibility proxies, rasterizes current font glyphs into ~2-3px pixel
 * square particles on a `.particle-type-canvas` overlay, drives two-tier
 * wing aerodynamics:
 *   1. Direct wing sweep -> particles physically disperse outward, shrink,
 *      vanish cleanly, and smoothly reappear in their original positions.
 *   2. Wing airflow wake -> nearby letters shift subtly and flutter with
 *      aerodynamic jitter before settling smoothly back.
 */

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (edge0, edge1, x) => {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
};

const segmenter =
  typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

function splitGraphemes(text) {
  if (!text) return [];
  if (segmenter) {
    const out = [];
    for (const seg of segmenter.segment(text)) out.push(seg.segment);
    return out;
  }
  return Array.from(text);
}

// Deterministic per-particle hash in [0, 1) from home coordinates
function hashCoord(x, y) {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
  return s - Math.floor(s);
}

const CELL_SIZE = 12;
const GRID_PAD = 56;
const ALPHA_THRESHOLD = 92;

const STATE_REST = 0;
const STATE_DISPERSE = 1;
const STATE_VANISHED = 2;
const STATE_REAPPEAR = 3;

const ALPHA_TIERS = [0.22, 0.48, 0.72, 0.92];

export function createTypeField(titleElement, { canvas = null, reducedMotion = false } = {}) {
  const noop = {
    refresh() {},
    beginFrame() {},
    addWingFlow() {},
    interact(sx, sy) {
      return { sx: sx ?? 0, sy: sy ?? 0, lumBoost: 0, hit: false };
    },
    interactAmbient() {
      return { dx: 0, dy: 0, lumBoost: 0, hit: false };
    },
    endFrame() {},
    setReducedMotion() {},
    destroy() {},
  };
  if (!titleElement || typeof titleElement.querySelectorAll !== 'function') return noop;

  let destroyed = false;
  let isReduced = Boolean(reducedMotion);
  let frameDt = 0;
  let framePaused = false;
  let maskReady = false;
  let sawWingFlow = false;
  let frameCohere = 0;
  let simTime = 0;

  let viewWidth = 1440;
  let viewHeight = 900;
  let overlayWidth = 1440;
  let overlayHeight = 900;
  let overlayDpr = 1;
  let canvasOffsetX = 0;
  let canvasOffsetY = 0;

  let pitch = 4;
  let squareSize = 3;

  // Reused output objects to avoid per-point heap allocations
  const interactOut = { sx: 0, sy: 0, lumBoost: 0, hit: false };
  const ambientOut = { dx: 0, dy: 0, lumBoost: 0, hit: false };

  const trackedAttrs = [
    'aria-label',
    'data-motion-energy',
    'data-particle-count',
    'data-displaced-particles',
    'data-hidden-particles',
    'data-dispersing-particles',
    'data-reappearing-particles',
    'data-airflow-shifted-particles',
    'data-settled-particles',
    'data-min-particle-scale',
  ];
  const savedAttrs = trackedAttrs.map((name) => ({
    name,
    had: titleElement.hasAttribute(name),
    prev: titleElement.getAttribute(name),
  }));

  const savedStyleTargets = [];
  function saveElementColorStyle(el) {
    if (!el || savedStyleTargets.some((item) => item.el === el)) return;
    savedStyleTargets.push({
      el,
      color: el.style.color,
      webkitTextFillColor: el.style.webkitTextFillColor,
    });
  }

  saveElementColorStyle(titleElement);
  for (const el of titleElement.querySelectorAll('.title-line, .title-word')) {
    saveElementColorStyle(el);
  }

  const lineEls = [...titleElement.querySelectorAll('.title-line')];
  const rawHeadingText = (
    lineEls.length > 0
      ? lineEls.map((el) => (el.textContent || '').trim()).filter(Boolean).join(' ')
      : titleElement.textContent || ''
  )
    .replace(/\s+/g, ' ')
    .trim();
  if (!savedAttrs[0].had && rawHeadingText) {
    titleElement.setAttribute('aria-label', rawHeadingText);
  }

  function resetDatasetMetrics(total = 0) {
    titleElement.dataset.particleCount = String(total);
    titleElement.dataset.displacedParticles = '0';
    titleElement.dataset.hiddenParticles = '0';
    titleElement.dataset.dispersingParticles = '0';
    titleElement.dataset.reappearingParticles = '0';
    titleElement.dataset.airflowShiftedParticles = '0';
    titleElement.dataset.settledParticles = String(total);
    titleElement.dataset.minParticleScale = '1.000';
    titleElement.dataset.motionEnergy = '0.000';
  }
  resetDatasetMetrics(0);

  const savedWords = [];
  const glyphs = [];

  // Particle Struct-of-Arrays (rebuilt only on layout/font/refresh changes)
  let particleCount = 0;
  let pHomeX = new Float32Array(0);
  let pHomeY = new Float32Array(0);
  let pX = new Float32Array(0);
  let pY = new Float32Array(0);
  let pVx = new Float32Array(0);
  let pVy = new Float32Array(0);
  let pScale = new Float32Array(0);
  let pState = new Uint8Array(0);
  let pTimer = new Float32Array(0);
  let pSeed = new Float32Array(0);
  let pColorIdx = new Uint8Array(0);
  let pHomeCell = new Int32Array(0);

  let colorPalette = [];
  let colorBuckets = [];
  const tierBuckets = Array.from({ length: ALPHA_TIERS.length }, () => []);

  // Spatial grid spanning padded title bounding box in canvas-local coordinates
  let gridOriginX = 0;
  let gridOriginY = 0;
  let gridMaxX = 0;
  let gridMaxY = 0;
  let gridCols = 0;
  let gridRows = 0;
  let gridTotal = 0;

  let homeCellCount = new Int32Array(0);
  let staticCov = new Float32Array(0);
  let defDirX = new Float32Array(0);
  let defDirY = new Float32Array(0);

  let dynPresence = new Float32Array(0);
  let cellWingHit = new Float32Array(0);
  let cellWingVx = new Float32Array(0);
  let cellWingVy = new Float32Array(0);
  let cellWindVx = new Float32Array(0);
  let cellWindVy = new Float32Array(0);
  let cellWindW = new Float32Array(0);
  let cellCrestHit = new Float32Array(0);

  let lastLayoutSignature = '';

  const heroContainer =
    canvas?.parentElement ||
    titleElement.closest?.('.immersive-hero') ||
    titleElement.parentElement ||
    null;

  const particleCanvas =
    heroContainer && typeof document !== 'undefined'
      ? document.createElement('canvas')
      : null;
  let pCtx = null;

  if (particleCanvas && heroContainer) {
    particleCanvas.className = 'particle-type-canvas';
    particleCanvas.setAttribute('aria-hidden', 'true');
    const vignette = heroContainer.querySelector?.('.field-vignette') || null;
    const containerIso =
      typeof getComputedStyle === 'function' ? getComputedStyle(heroContainer).isolation : '';
    const useNegZ = Boolean(
      vignette || heroContainer.classList?.contains('immersive-hero') || containerIso === 'isolate'
    );

    particleCanvas.style.position = 'absolute';
    particleCanvas.style.inset = '0';
    particleCanvas.style.width = '100%';
    particleCanvas.style.height = '100%';
    particleCanvas.style.pointerEvents = 'none';
    particleCanvas.style.display = 'block';
    particleCanvas.style.zIndex = useNegZ ? '-1' : '0';

    if (vignette && vignette.parentElement === heroContainer) {
      heroContainer.insertBefore(particleCanvas, vignette.nextSibling);
    } else if (canvas && canvas.parentElement === heroContainer) {
      heroContainer.insertBefore(particleCanvas, canvas.nextSibling);
    } else {
      heroContainer.insertBefore(particleCanvas, heroContainer.firstChild);
    }

    pCtx = particleCanvas.getContext('2d');
  }

  function applyDomTextVisibility(hidden) {
    for (let i = 0; i < savedStyleTargets.length; i++) {
      const item = savedStyleTargets[i];
      if (hidden) {
        item.el.style.color = 'transparent';
        item.el.style.webkitTextFillColor = 'transparent';
      } else {
        item.el.style.color = item.color;
        item.el.style.webkitTextFillColor = item.webkitTextFillColor;
      }
    }
    for (let i = 0; i < glyphs.length; i++) {
      const span = glyphs[i].el;
      if (hidden) {
        span.style.color = 'transparent';
        span.style.webkitTextFillColor = 'transparent';
      } else {
        span.style.color = '';
        span.style.webkitTextFillColor = '';
      }
    }
  }

  function mountSpans() {
    const wordEls = [...titleElement.querySelectorAll('.title-word')];
    const targets = wordEls.length > 0 ? wordEls : [titleElement];

    for (let wIdx = 0; wIdx < targets.length; wIdx++) {
      const wordEl = targets[wIdx];
      const text = wordEl.textContent || '';
      savedWords.push({ el: wordEl, text });

      const chars = splitGraphemes(text);
      const frag = document.createDocumentFragment();

      for (let cIdx = 0; cIdx < chars.length; cIdx++) {
        const ch = chars[cIdx];
        const span = document.createElement('span');
        span.className = 'type-glyph';
        span.setAttribute('aria-hidden', 'true');
        span.style.display = 'inline-block';
        span.style.willChange = 'auto';
        if (/\s/.test(ch)) span.style.whiteSpace = 'pre';
        span.textContent = ch;
        frag.appendChild(span);

        glyphs.push({
          el: span,
          ch,
          isSpace: /^\s+$/.test(ch),
        });
      }

      wordEl.textContent = '';
      wordEl.appendChild(frag);
    }
  }

  function syncOverlayBackingStore() {
    if (!particleCanvas || !pCtx) return;
    const overlayRect = particleCanvas.getBoundingClientRect();
    const refRect = canvas
      ? canvas.getBoundingClientRect()
      : heroContainer?.getBoundingClientRect() || overlayRect;

    overlayWidth = Math.max(1, Math.round(overlayRect.width || viewWidth));
    overlayHeight = Math.max(1, Math.round(overlayRect.height || viewHeight));
    overlayDpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2);

    canvasOffsetX = refRect.left - overlayRect.left;
    canvasOffsetY = refRect.top - overlayRect.top;

    const targetW = Math.round(overlayWidth * overlayDpr);
    const targetH = Math.round(overlayHeight * overlayDpr);
    if (particleCanvas.width !== targetW || particleCanvas.height !== targetH) {
      particleCanvas.width = targetW;
      particleCanvas.height = targetH;
    }
    pCtx.setTransform(overlayDpr, 0, 0, overlayDpr, 0, 0);
  }

  function allocateGrid(cols, rows) {
    gridCols = cols;
    gridRows = rows;
    gridTotal = cols * rows;
    homeCellCount = new Int32Array(gridTotal);
    staticCov = new Float32Array(gridTotal);
    defDirX = new Float32Array(gridTotal);
    defDirY = new Float32Array(gridTotal);
    dynPresence = new Float32Array(gridTotal);
    cellWingHit = new Float32Array(gridTotal);
    cellWingVx = new Float32Array(gridTotal);
    cellWingVy = new Float32Array(gridTotal);
    cellWindVx = new Float32Array(gridTotal);
    cellWindVy = new Float32Array(gridTotal);
    cellWindW = new Float32Array(gridTotal);
    cellCrestHit = new Float32Array(gridTotal);
  }

  function buildParticlesFromLayout(refRect, rects, glyphStyles) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let minFontSize = Infinity;
    let maxFontSize = 0;

    for (let i = 0; i < glyphs.length; i++) {
      if (glyphs[i].isSpace) continue;
      const r = rects[i];
      if (r.width <= 0 || r.height <= 0) continue;
      const st = glyphStyles[i];
      if (st.fontSize < minFontSize) minFontSize = st.fontSize;
      if (st.fontSize > maxFontSize) maxFontSize = st.fontSize;

      const lx = r.left - refRect.left;
      const ty = r.top - refRect.top;
      const rx = lx + r.width;
      const by = ty + r.height;
      if (lx < minX) minX = lx;
      if (ty < minY) minY = ty;
      if (rx > maxX) maxX = rx;
      if (by > maxY) maxY = by;
    }

    if (!Number.isFinite(minX) || !Number.isFinite(maxFontSize) || maxFontSize <= 0) {
      particleCount = 0;
      maskReady = false;
      applyDomTextVisibility(false);
      resetDatasetMetrics(0);
      return;
    }

    if (minFontSize < 52) {
      pitch = 2.5;
      squareSize = 1.9;
    } else if (minFontSize < 96) {
      pitch = 3;
      squareSize = 2.2;
    } else {
      pitch = 4;
      squareSize = 3;
    }

    const pad = Math.ceil(maxFontSize * 0.45) + 8;
    const originX = Math.floor(minX - pad);
    const originY = Math.floor(minY - pad);
    const maskW = Math.max(1, Math.ceil(maxX + pad) - originX);
    const maskH = Math.max(1, Math.ceil(maxY + pad) - originY);

    const colorMap = new Map();
    const colorGroups = [];
    for (let i = 0; i < glyphs.length; i++) {
      if (glyphs[i].isSpace) continue;
      const r = rects[i];
      if (r.width <= 0 || r.height <= 0) continue;
      const col = glyphStyles[i].color || 'rgb(255,255,255)';
      let cIdx = colorMap.get(col);
      if (cIdx === undefined) {
        cIdx = colorGroups.length;
        colorMap.set(col, cIdx);
        colorGroups.push({ color: col, indices: [] });
      }
      colorGroups[cIdx].indices.push(i);
    }

    const sampleScale = pitch === 2.5 ? 2 : 1;
    const offCanvas = document.createElement('canvas');
    offCanvas.width = Math.max(1, Math.round(maskW * sampleScale));
    offCanvas.height = Math.max(1, Math.round(maskH * sampleScale));
    const offCtx = offCanvas.getContext('2d', { willReadFrequently: true });
    if (!offCtx) {
      maskReady = false;
      applyDomTextVisibility(false);
      return;
    }

    const sampleCols = Math.floor(maskW / pitch);
    const sampleRows = Math.floor(maskH / pitch);
    const occupied = new Uint8Array(sampleCols * sampleRows);

    const tempX = [];
    const tempY = [];
    const tempColor = [];
    const metricCache = new Map();

    colorPalette = colorGroups.map((g) => g.color);

    for (let cIdx = 0; cIdx < colorGroups.length; cIdx++) {
      offCtx.setTransform(sampleScale, 0, 0, sampleScale, 0, 0);
      offCtx.clearRect(0, 0, maskW, maskH);
      offCtx.fillStyle = '#ffffff';
      offCtx.textAlign = 'left';
      offCtx.textBaseline = 'alphabetic';

      const indices = colorGroups[cIdx].indices;
      for (let k = 0; k < indices.length; k++) {
        const gIdx = indices[k];
        const g = glyphs[gIdx];
        const r = rects[gIdx];
        const st = glyphStyles[gIdx];

        if (offCtx.font !== st.fontSpec) {
          offCtx.font = st.fontSpec;
        }

        let metrics = metricCache.get(st.fontSpec);
        if (!metrics) {
          const m = offCtx.measureText('Hg');
          const ascent =
            typeof m.fontBoundingBoxAscent === 'number' && m.fontBoundingBoxAscent > 0
              ? m.fontBoundingBoxAscent
              : st.fontSize * 0.78;
          const descent =
            typeof m.fontBoundingBoxDescent === 'number' && m.fontBoundingBoxDescent >= 0
              ? m.fontBoundingBoxDescent
              : st.fontSize * 0.22;
          metrics = { ascent, descent };
          metricCache.set(st.fontSpec, metrics);
        }

        const gx = r.left - refRect.left - originX;
        const gyTop = r.top - refRect.top - originY;
        const baselineY = gyTop + (r.height - (metrics.ascent + metrics.descent)) * 0.5 + metrics.ascent;
        offCtx.fillText(g.ch, gx, baselineY);
      }

      const img = offCtx.getImageData(0, 0, offCanvas.width, offCanvas.height);
      const data = img.data;
      const imgW = offCanvas.width;
      const imgH = offCanvas.height;

      for (let sr = 0; sr < sampleRows; sr++) {
        const localY = sr * pitch + pitch * 0.5;
        const py = clamp(Math.round(localY * sampleScale), 0, imgH - 1);
        const rowOff = py * imgW;
        const occRow = sr * sampleCols;

        for (let sc = 0; sc < sampleCols; sc++) {
          const occIdx = occRow + sc;
          if (occupied[occIdx]) continue;
          const localX = sc * pitch + pitch * 0.5;
          const px = clamp(Math.round(localX * sampleScale), 0, imgW - 1);
          const alpha = data[(rowOff + px) * 4 + 3];
          if (alpha >= ALPHA_THRESHOLD) {
            occupied[occIdx] = 1;
            tempX.push(originX + localX);
            tempY.push(originY + localY);
            tempColor.push(cIdx);
          }
        }
      }
    }

    particleCount = tempX.length;
    if (particleCount === 0) {
      maskReady = false;
      applyDomTextVisibility(false);
      resetDatasetMetrics(0);
      return;
    }

    pHomeX = new Float32Array(particleCount);
    pHomeY = new Float32Array(particleCount);
    pX = new Float32Array(particleCount);
    pY = new Float32Array(particleCount);
    pVx = new Float32Array(particleCount);
    pVy = new Float32Array(particleCount);
    pScale = new Float32Array(particleCount);
    pState = new Uint8Array(particleCount);
    pTimer = new Float32Array(particleCount);
    pSeed = new Float32Array(particleCount);
    pColorIdx = new Uint8Array(particleCount);
    pHomeCell = new Int32Array(particleCount);

    const bucketArrays = Array.from({ length: colorPalette.length }, () => []);
    let pMinX = Infinity;
    let pMinY = Infinity;
    let pMaxX = -Infinity;
    let pMaxY = -Infinity;

    for (let i = 0; i < particleCount; i++) {
      const hx = tempX[i];
      const hy = tempY[i];
      const ci = tempColor[i];
      pHomeX[i] = hx;
      pHomeY[i] = hy;
      pX[i] = hx;
      pY[i] = hy;
      pScale[i] = 1;
      pState[i] = STATE_REST;
      pSeed[i] = hashCoord(hx, hy);
      pColorIdx[i] = ci;
      bucketArrays[ci].push(i);
      if (hx < pMinX) pMinX = hx;
      if (hy < pMinY) pMinY = hy;
      if (hx > pMaxX) pMaxX = hx;
      if (hy > pMaxY) pMaxY = hy;
    }

    colorBuckets = bucketArrays.map((arr) => Int32Array.from(arr));

    gridOriginX = pMinX - GRID_PAD;
    gridOriginY = pMinY - GRID_PAD;
    gridMaxX = pMaxX + GRID_PAD;
    gridMaxY = pMaxY + GRID_PAD;
    const cols = Math.max(1, Math.ceil((gridMaxX - gridOriginX) / CELL_SIZE));
    const rows = Math.max(1, Math.ceil((gridMaxY - gridOriginY) / CELL_SIZE));
    allocateGrid(cols, rows);

    const cellSumX = new Float32Array(gridTotal);
    const cellSumY = new Float32Array(gridTotal);

    for (let i = 0; i < particleCount; i++) {
      const bc = clamp(Math.floor((pHomeX[i] - gridOriginX) / CELL_SIZE), 0, gridCols - 1);
      const br = clamp(Math.floor((pHomeY[i] - gridOriginY) / CELL_SIZE), 0, gridRows - 1);
      const c = br * gridCols + bc;
      pHomeCell[i] = c;
      homeCellCount[c]++;
      cellSumX[c] += pHomeX[i];
      cellSumY[c] += pHomeY[i];
      dynPresence[c] += 1;
    }

    const expectedPerCell = Math.max(1, (CELL_SIZE / pitch) * (CELL_SIZE / pitch) * 0.45);
    for (let br = 0; br < gridRows; br++) {
      for (let bc = 0; bc < gridCols; bc++) {
        const c = br * gridCols + bc;
        const cx = gridOriginX + (bc + 0.5) * CELL_SIZE;
        const cy = gridOriginY + (br + 0.5) * CELL_SIZE;

        let nCount = 0;
        let massX = 0;
        let massY = 0;
        for (let dr = -1; dr <= 1; dr++) {
          const rr = br + dr;
          if (rr < 0 || rr >= gridRows) continue;
          const rOff = rr * gridCols;
          for (let dc = -1; dc <= 1; dc++) {
            const cc = bc + dc;
            if (cc < 0 || cc >= gridCols) continue;
            const nc = rOff + cc;
            const cnt = homeCellCount[nc];
            if (cnt > 0) {
              nCount += cnt;
              massX += cellSumX[nc];
              massY += cellSumY[nc];
            }
          }
        }

        if (nCount > 0) {
          staticCov[c] = clamp(nCount / (expectedPerCell * 4.5), 0, 1);
          const avgX = massX / nCount;
          const avgY = massY / nCount;
          const vx = cx - avgX;
          const vy = cy - avgY;
          const vLen = Math.hypot(vx, vy);
          if (vLen > 0.2) {
            defDirX[c] = vx / vLen;
            defDirY[c] = vy / vLen;
          } else {
            defDirX[c] = 0;
            defDirY[c] = -1;
          }
        } else {
          staticCov[c] = 0;
          defDirX[c] = 0;
          defDirY[c] = -1;
        }
      }
    }

    maskReady = true;
    applyDomTextVisibility(true);
    resetDatasetMetrics(particleCount);
  }

  function renderParticles() {
    if (!pCtx || !particleCanvas) return;
    pCtx.clearRect(0, 0, overlayWidth, overlayHeight);
    if (!maskReady || particleCount === 0) return;

    const fullHalf = squareSize * 0.5;
    const oxFull = canvasOffsetX - fullHalf;
    const oyFull = canvasOffsetY - fullHalf;

    for (let cIdx = 0; cIdx < colorBuckets.length; cIdx++) {
      const bucket = colorBuckets[cIdx];
      if (bucket.length === 0) continue;

      for (let t = 0; t < tierBuckets.length; t++) tierBuckets[t].length = 0;

      pCtx.fillStyle = colorPalette[cIdx];
      pCtx.globalAlpha = 1;

      for (let k = 0; k < bucket.length; k++) {
        const i = bucket[k];
        if (pState[i] === STATE_VANISHED) continue;
        const sc = pScale[i];
        if (sc <= 0.05) continue;
        if (sc >= 0.995) {
          pCtx.fillRect(pX[i] + oxFull, pY[i] + oyFull, squareSize, squareSize);
        } else {
          const eased = sc * sc * (3 - 2 * sc);
          const tier = clamp((eased * ALPHA_TIERS.length) | 0, 0, ALPHA_TIERS.length - 1);
          tierBuckets[tier].push(i);
        }
      }

      for (let t = 0; t < tierBuckets.length; t++) {
        const list = tierBuckets[t];
        if (list.length === 0) continue;
        pCtx.globalAlpha = ALPHA_TIERS[t];
        for (let k = 0; k < list.length; k++) {
          const i = list[k];
          const sc = pScale[i];
          const eased = sc * sc * (3 - 2 * sc);
          const s = squareSize * (0.1 + 0.9 * eased);
          if (s <= 0.16) continue;
          const half = s * 0.5;
          pCtx.fillRect(pX[i] + canvasOffsetX - half, pY[i] + canvasOffsetY - half, s, s);
        }
      }
    }
    pCtx.globalAlpha = 1;
  }

  function snapAllToHomes() {
    pX.set(pHomeX);
    pY.set(pHomeY);
    pVx.fill(0);
    pVy.fill(0);
    pScale.fill(1);
    pState.fill(STATE_REST);
    pTimer.fill(0);
    if (gridTotal > 0) {
      for (let c = 0; c < gridTotal; c++) {
        dynPresence[c] = homeCellCount[c];
      }
      cellWingHit.fill(0);
      cellWingVx.fill(0);
      cellWingVy.fill(0);
      cellWindVx.fill(0);
      cellWindVy.fill(0);
      cellWindW.fill(0);
      cellCrestHit.fill(0);
    }
    resetDatasetMetrics(particleCount);
  }

  function refresh() {
    if (destroyed || glyphs.length === 0) return;

    if (maskReady) applyDomTextVisibility(false);

    const refRect = canvas
      ? canvas.getBoundingClientRect()
      : titleElement.parentElement?.getBoundingClientRect() || {
          left: 0,
          top: 0,
          width: typeof window !== 'undefined' ? window.innerWidth || 1440 : 1440,
          height: typeof window !== 'undefined' ? window.innerHeight || 900 : 900,
        };

    viewWidth = Math.max(1, refRect.width || 1440);
    viewHeight = Math.max(1, refRect.height || 900);
    syncOverlayBackingStore();

    const rects = new Array(glyphs.length);
    const glyphStyles = new Array(glyphs.length);
    const styleCache = new Map();

    for (let i = 0; i < glyphs.length; i++) {
      const el = glyphs[i].el;
      rects[i] = el.getBoundingClientRect();
      const parentEl = el.parentElement?.closest?.('.title-line') || el.parentElement || titleElement;
      let st = styleCache.get(parentEl);
      if (!st) {
        const cs = getComputedStyle(parentEl);
        const fontSize = parseFloat(cs.fontSize) || 64;
        const fontStyle = cs.fontStyle && cs.fontStyle !== 'normal' ? `${cs.fontStyle} ` : '';
        const fontWeight = cs.fontWeight ? `${cs.fontWeight} ` : '';
        st = {
          fontSize,
          fontSpec: `${fontStyle}${fontWeight}${fontSize}px ${cs.fontFamily}`,
          color: cs.color || 'rgb(255,255,255)',
        };
        styleCache.set(parentEl, st);
      }
      glyphStyles[i] = st;
    }

    let sig = `${Math.round(viewWidth)}x${Math.round(viewHeight)}|${overlayWidth}x${overlayHeight}@${overlayDpr}`;
    for (const st of styleCache.values()) {
      sig += `|${st.fontSpec}|${st.color}`;
    }
    for (let i = 0; i < glyphs.length; i++) {
      if (glyphs[i].isSpace) continue;
      const r = rects[i];
      sig += `|${Math.round((r.left - refRect.left) * 2)},${Math.round((r.top - refRect.top) * 2)},${Math.round(r.width * 2)},${Math.round(r.height * 2)}`;
    }

    if (sig === lastLayoutSignature && maskReady) {
      applyDomTextVisibility(true);
      renderParticles();
      return;
    }

    lastLayoutSignature = sig;
    buildParticlesFromLayout(refRect, rects, glyphStyles);
    renderParticles();
  }

  function beginFrame(
    dt,
    { reduced = isReduced, paused = false, width = viewWidth, height = viewHeight } = {}
  ) {
    if (destroyed) return;
    isReduced = Boolean(reduced);
    framePaused = Boolean(paused);
    frameDt = dt > 0 ? Math.min(dt, 0.05) : 0;
    if (!framePaused && !isReduced && frameDt > 0) simTime += frameDt;
    sawWingFlow = false;
    frameCohere = 0;
    if (width > 0) viewWidth = width;
    if (height > 0) viewHeight = height;

    if (gridTotal > 0) {
      cellWingHit.fill(0);
      cellWingVx.fill(0);
      cellWingVy.fill(0);
      cellWindVx.fill(0);
      cellWindVy.fill(0);
      cellWindW.fill(0);
      cellCrestHit.fill(0);
    }
  }

  function addWingFlow(sx, sy, vx, vy, strength = 1, radius = 150, strokeVel = 0, cohere = 1) {
    if (
      destroyed ||
      isReduced ||
      framePaused ||
      frameDt <= 0 ||
      !maskReady ||
      gridTotal === 0 ||
      !Number.isFinite(sx) ||
      !Number.isFinite(sy) ||
      !Number.isFinite(vx) ||
      !Number.isFinite(vy)
    ) {
      return;
    }

    sawWingFlow = true;
    if (cohere > frameCohere) frameCohere = cohere;
    const cohereGain = smoothstep(0.08, 0.45, cohere);
    if (cohereGain <= 0.001) return;

    const rx = Math.max(24, radius * 1.15);
    const ry = Math.max(24, radius * 0.95);

    if (
      sx + rx < gridOriginX ||
      sx - rx > gridMaxX ||
      sy + ry < gridOriginY ||
      sy - ry > gridMaxY
    ) {
      return;
    }

    const c0 = clamp(Math.floor((sx - rx - gridOriginX) / CELL_SIZE), 0, gridCols - 1);
    const c1 = clamp(Math.floor((sx + rx - gridOriginX) / CELL_SIZE), 0, gridCols - 1);
    const r0 = clamp(Math.floor((sy - ry - gridOriginY) / CELL_SIZE), 0, gridRows - 1);
    const r1 = clamp(Math.floor((sy + ry - gridOriginY) / CELL_SIZE), 0, gridRows - 1);

    const cvx = clamp(vx, -650, 650);
    const cvy = clamp(vy, -650, 650);
    const pushX = cvx * 0.68 - Math.abs(strokeVel) * 45 * cohere;
    const pushY = cvy * 0.72 - strokeVel * 85 * cohere;
    const coreCutoff = radius >= 175 ? 0.52 : 0.14;
    const speedFactor = clamp(Math.hypot(vx, vy) / 170 + Math.abs(strokeVel) * 0.55, 0.35, 1.35);

    for (let br = r0; br <= r1; br++) {
      const cy = gridOriginY + (br + 0.5) * CELL_SIZE;
      const ny = (cy - sy) / ry;
      const ny2 = ny * ny;
      if (ny2 >= 1) continue;
      const rowOff = br * gridCols;

      for (let bc = c0; bc <= c1; bc++) {
        const c = rowOff + bc;
        if (homeCellCount[c] === 0) continue;

        const cx = gridOriginX + (bc + 0.5) * CELL_SIZE;
        const nx = (cx - sx) / rx;
        const d2 = nx * nx + ny2;
        if (d2 >= 1) continue;

        const falloff = (1 - d2) * (1 - d2);
        const w = falloff * strength * cohereGain;
        cellWindVx[c] += (pushX - ny * 40 * strokeVel) * w;
        cellWindVy[c] += (pushY + nx * 50 * strokeVel) * w;
        cellWindW[c] += w;

        if (d2 < coreCutoff) {
          const coreFalloff = 1 - d2 / coreCutoff;
          const hitW = coreFalloff * strength * cohereGain * speedFactor;
          cellWingHit[c] += hitW;
          cellWingVx[c] += pushX * hitW;
          cellWingVy[c] += pushY * hitW;
        }
      }
    }
  }

  function interact(sx, sy, lum, kind = 1, flowX = 0, flowY = 0) {
    interactOut.sx = sx;
    interactOut.sy = sy;
    interactOut.lumBoost = 0;
    interactOut.hit = false;

    if (destroyed || isReduced || !maskReady || gridCols === 0) return interactOut;
    if (sx < gridOriginX || sx >= gridMaxX || sy < gridOriginY || sy >= gridMaxY) return interactOut;

    const bc = ((sx - gridOriginX) / CELL_SIZE) | 0;
    const br = ((sy - gridOriginY) / CELL_SIZE) | 0;
    const c = br * gridCols + bc;

    const visMass = dynPresence[c];
    const sCov = staticCov[c];

    // Keep coherent butterfly wing crisp; only gently part wake & non-wing layers around visible text
    const isCoherentWing = sawWingFlow && kind === 1;
    if (!isCoherentWing && (visMass > 0.25 || sCov >= 0.06)) {
      const presence = clamp((visMass / 5) * 0.8 + sCov * 0.25, 0, 1.1);
      if (presence > 0.08) {
        const amp = (kind === 3 ? 2.0 : 4.2) * presence;
        interactOut.sx = sx + clamp(defDirX[c] * amp, -12, 12);
        interactOut.sy = sy + clamp(defDirY[c] * amp, -12, 12);
        interactOut.lumBoost = clamp(presence * 0.1, 0, 0.2);
        interactOut.hit = true;
      }
    }

    if (!framePaused && frameDt > 0 && kind === 1) {
      const fluxIdle = sawWingFlow && frameCohere < 0.14;
      if (!fluxIdle) {
        if (sawWingFlow) {
          const cohereScale = smoothstep(0.14, 0.48, frameCohere);
          const flowSpeed = Math.hypot(flowX, flowY);
          const gain = clamp(lum, 0.2, 1.0) * cohereScale * (0.65 + clamp(flowSpeed / 160, 0, 0.65));
          const vxPush = clamp(flowX, -380, 380);
          const vyPush = clamp(flowY, -380, 380);
          if (gain > 0.05) {
            for (let dr = -1; dr <= 1; dr++) {
              const rr = br + dr;
              if (rr < 0 || rr >= gridRows) continue;
              const rOff = rr * gridCols;
              for (let dc = -1; dc <= 1; dc++) {
                const cc = bc + dc;
                if (cc < 0 || cc >= gridCols) continue;
                const nc = rOff + cc;
                if (homeCellCount[nc] === 0) continue;
                const w = dr === 0 && dc === 0 ? 0.42 : dr === 0 || dc === 0 ? 0.22 : 0.12;
                const inc = gain * w;
                cellWingHit[nc] += inc;
                cellWingVx[nc] += vxPush * inc;
                cellWingVy[nc] += vyPush * inc;
              }
            }
          }
        } else if (lum > 0.74) {
          const inc = (lum - 0.7) * 1.4;
          cellCrestHit[c] += inc;
          cellWingVx[c] += defDirX[c] * 110 * inc;
          cellWingVy[c] += defDirY[c] * 110 * inc;
        }
      }
    }

    return interactOut;
  }

  function interactAmbient(px, py, _baseLum = 0) {
    ambientOut.dx = 0;
    ambientOut.dy = 0;
    ambientOut.lumBoost = 0;
    ambientOut.hit = false;

    if (destroyed || isReduced || !maskReady || gridCols === 0) return ambientOut;
    if (px < gridOriginX || px >= gridMaxX || py < gridOriginY || py >= gridMaxY) return ambientOut;

    const bc = ((px - gridOriginX) / CELL_SIZE) | 0;
    const br = ((py - gridOriginY) / CELL_SIZE) | 0;
    const c = br * gridCols + bc;

    const visMass = dynPresence[c];
    const sCov = staticCov[c];
    if (visMass < 0.2 && sCov < 0.08) return ambientOut;

    const presence = clamp((visMass / 5) * 0.85 + sCov * 0.2, 0, 1.15);
    if (presence <= 0.05) return ambientOut;

    const amp = 5.4 * presence;
    ambientOut.dx = clamp(defDirX[c] * amp, -14, 14);
    ambientOut.dy = clamp(defDirY[c] * amp, -14, 14);
    ambientOut.lumBoost = clamp(presence * 0.08, 0, 0.16);
    ambientOut.hit = true;

    return ambientOut;
  }

  function endFrame() {
    if (destroyed || !maskReady || particleCount === 0) return;

    if (isReduced) {
      snapAllToHomes();
      renderParticles();
      return;
    }

    if (framePaused || frameDt <= 0) {
      renderParticles();
      return;
    }

    dynPresence.fill(0);

    let displacedCount = 0;
    let hiddenCount = 0;
    let dispersingCount = 0;
    let reappearingCount = 0;
    let airflowCount = 0;
    let sumEnergy = 0;
    let sumDisplacedEnergy = 0;
    let maxEnergy = 0;
    let minScale = 1;

    const kAir = 95;
    const cAir = 19.5; // critically damped airflow spring (smooth return, no bounce)
    const dragFactor = Math.exp(-frameDt * 2.8);

    for (let i = 0; i < particleCount; i++) {
      const c = pHomeCell[i];
      const seed = pSeed[i];
      const hx = pHomeX[i];
      const hy = pHomeY[i];

      const hit = cellWingHit[c] + cellCrestHit[c];
      const windW = cellWindW[c];
      const windVx = windW > 1e-4 ? cellWindVx[c] / windW : 0;
      const windVy = windW > 1e-4 ? cellWindVy[c] / windW : 0;
      const windSpd = Math.hypot(windVx, windVy);
      const gustScale = clamp(windW * 0.55, 0, 1.0);

      let state = pState[i];
      let px = pX[i];
      let py = pY[i];
      let vx = pVx[i];
      let vy = pVy[i];
      let scale = pScale[i];
      let timer = pTimer[i];

      if (state === STATE_REST) {
        if (timer > 0) timer = Math.max(0, timer - frameDt);

        if (hit > 0.22 + seed * 0.14 && timer <= 0) {
          state = STATE_DISPERSE;
          const hVx = hit > 1e-4 ? cellWingVx[c] / hit : windVx;
          const hVy = hit > 1e-4 ? cellWingVy[c] / hit : windVy;
          const hLen = Math.hypot(hVx, hVy);
          const ux = hLen > 1 ? hVx / hLen : Math.cos(seed * 6.283);
          const uy = hLen > 1 ? hVy / hLen : Math.sin(seed * 6.283);

          const fan = (seed - 0.5) * 2.6;
          const ca = Math.cos(fan);
          const sa = Math.sin(fan);
          const spd = clamp(75 + hit * 45 + seed * 90, 70, 200);
          vx = (ux * ca - uy * sa) * spd;
          vy = (ux * sa + uy * ca) * spd;
          timer = 0;
        } else {
          // Subtle airflow shift + aerodynamic wind jitter
          let offX = 0;
          let offY = 0;
          if (gustScale > 0.02 && windSpd > 6) {
            offX = clamp(windVx * 0.02, -7.0, 7.0) * gustScale;
            offY = clamp(windVy * 0.022, -7.0, 7.0) * gustScale;
            const jitterAmp = gustScale * clamp(windSpd / 140, 0.3, 1.0) * (1.3 + 1.6 * seed);
            const jPhase = simTime * (24.0 + 12.0 * seed) + hx * 0.09 + hy * 0.07;
            offX += Math.cos(jPhase) * jitterAmp;
            offY += Math.sin(jPhase * 1.31 + seed * 6.283) * jitterAmp;
          }
          const tx = hx + offX;
          const ty = hy + offY;
          const ax = kAir * (tx - px) - cAir * vx;
          const ay = kAir * (ty - py) - cAir * vy;
          vx += ax * frameDt;
          vy += ay * frameDt;
          px += vx * frameDt;
          py += vy * frameDt;

          if (gustScale <= 0.02) {
            const dx0 = px - hx;
            const dy0 = py - hy;
            if (dx0 * dx0 + dy0 * dy0 < 0.0025 && vx * vx + vy * vy < 0.04) {
              px = hx;
              py = hy;
              vx = 0;
              vy = 0;
            }
          }
        }
      }

      if (state === STATE_DISPERSE) {
        vx *= dragFactor;
        vy *= dragFactor;
        px += vx * frameDt + clamp(windVx * 0.04, -20, 20) * frameDt;
        py += vy * frameDt + clamp(windVy * 0.04, -20, 20) * frameDt;
        scale = Math.max(0, scale - frameDt * (2.8 + 1.5 * seed));

        if (scale <= 0.04) {
          state = STATE_VANISHED;
          scale = 0;
          timer = 0.12 + seed * 0.14;
          // Quietly reset position back to home while invisible so reappearance happens smoothly in place
          px = hx;
          py = hy;
          vx = 0;
          vy = 0;
        }
      } else if (state === STATE_VANISHED) {
        scale = 0;
        px = hx;
        py = hy;
        vx = 0;
        vy = 0;
        if (hit > 0.24 + seed * 0.14) {
          timer = Math.max(timer, 0.08 + seed * 0.08);
        } else {
          timer -= frameDt;
          if (timer <= 0) {
            state = STATE_REAPPEAR;
            timer = 0;
          }
        }
      } else if (state === STATE_REAPPEAR) {
        px = hx;
        py = hy;
        vx = 0;
        vy = 0;
        if (hit > 0.34 && scale > 0.38) {
          state = STATE_DISPERSE;
          const hVx = hit > 1e-4 ? cellWingVx[c] / hit : windVx;
          const hVy = hit > 1e-4 ? cellWingVy[c] / hit : windVy;
          const hLen = Math.hypot(hVx, hVy) || 1;
          const fan = (seed - 0.5) * 2.4;
          const ca = Math.cos(fan);
          const sa = Math.sin(fan);
          const spd = 80 + seed * 85;
          vx = ((hVx / hLen) * ca - (hVy / hLen) * sa) * spd;
          vy = ((hVx / hLen) * sa + (hVy / hLen) * ca) * spd;
        } else {
          scale = Math.min(1, scale + frameDt * (2.4 + 1.3 * seed));
          if (scale >= 0.995) {
            scale = 1;
            state = STATE_REST;
            timer = 0.08;
          }
        }
      }

      pState[i] = state;
      pX[i] = px;
      pY[i] = py;
      pVx[i] = vx;
      pVy[i] = vy;
      pScale[i] = scale;
      pTimer[i] = timer;

      dynPresence[c] += scale;

      const dist = Math.hypot(px - hx, py - hy);
      const scaleDeficit = 1 - scale;
      const dispNorm = clamp(dist / 26, 0, 1);
      const pEnergy = Math.max(scaleDeficit, dispNorm * 0.85);
      sumEnergy += pEnergy;
      if (pEnergy > maxEnergy) maxEnergy = pEnergy;
      if (scale < minScale) minScale = scale;

      if (state === STATE_VANISHED || scale <= 0.05) hiddenCount++;
      if (state === STATE_DISPERSE) dispersingCount++;
      if (state === STATE_REAPPEAR) reappearingCount++;
      if (state === STATE_REST && dist > 0.35) airflowCount++;

      if (state !== STATE_REST || dist > 0.35 || scale < 0.995) {
        displacedCount++;
        sumDisplacedEnergy += pEnergy;
      }
    }

    const settledCount = particleCount - displacedCount;
    const meanEnergy = sumEnergy / particleCount;
    const displacedMean = displacedCount > 0 ? sumDisplacedEnergy / displacedCount : 0;
    const coverage = clamp(displacedCount / Math.max(12, particleCount * 0.12), 0, 1);
    const energy =
      displacedCount === 0
        ? 0
        : clamp(coverage * (0.45 * displacedMean + 0.55 * maxEnergy) * 0.65 + meanEnergy * 0.85, 0, 1);

    titleElement.dataset.particleCount = String(particleCount);
    titleElement.dataset.displacedParticles = String(displacedCount);
    titleElement.dataset.hiddenParticles = String(hiddenCount);
    titleElement.dataset.dispersingParticles = String(dispersingCount);
    titleElement.dataset.reappearingParticles = String(reappearingCount);
    titleElement.dataset.airflowShiftedParticles = String(airflowCount);
    titleElement.dataset.settledParticles = String(settledCount);
    titleElement.dataset.minParticleScale = minScale.toFixed(3);
    titleElement.dataset.motionEnergy = energy < 0.001 ? '0.000' : energy.toFixed(3);

    renderParticles();
  }

  function setReducedMotion(next) {
    isReduced = Boolean(next);
    if (isReduced && maskReady) {
      snapAllToHomes();
      renderParticles();
    }
  }

  mountSpans();
  refresh();

  const resizeObserver =
    typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => refresh()) : null;
  resizeObserver?.observe(titleElement);
  if (canvas) resizeObserver?.observe(canvas);

  const onFontsReady = () => {
    if (!destroyed) refresh();
  };
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    document.fonts.ready.then(onFontsReady);
    document.fonts.addEventListener?.('loadingdone', onFontsReady);
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    resizeObserver?.disconnect();
    if (typeof document !== 'undefined') {
      document.fonts?.removeEventListener?.('loadingdone', onFontsReady);
    }

    applyDomTextVisibility(false);

    if (particleCanvas && particleCanvas.parentElement) {
      particleCanvas.parentElement.removeChild(particleCanvas);
    }

    for (let i = 0; i < savedWords.length; i++) {
      savedWords[i].el.textContent = savedWords[i].text;
    }
    savedWords.length = 0;
    glyphs.length = 0;
    savedStyleTargets.length = 0;

    particleCount = 0;
    maskReady = false;

    for (let i = 0; i < savedAttrs.length; i++) {
      const a = savedAttrs[i];
      if (a.had) {
        if (a.prev !== null) titleElement.setAttribute(a.name, a.prev);
      } else {
        titleElement.removeAttribute(a.name);
      }
    }
  }

  return {
    refresh,
    beginFrame,
    addWingFlow,
    interact,
    interactAmbient,
    endFrame,
    setReducedMotion,
    destroy,
  };
}
