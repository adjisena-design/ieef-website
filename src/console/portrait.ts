// Portrait editor for team photos: removes the background, places the person on the IEEF backdrop and fits the
// head to the same size as the rest of the team. The result is one finished 900 x 1125 JPG.
import bgUrl from '../assets/portrait/background.jpg?url';
import logoUrl from '../assets/portrait/logo.png?url';
import fdJs from '@mediapipe/face_detection/face_detection.js?url';
import fdShort from '@mediapipe/face_detection/face_detection_short.binarypb?url';
import fdModel from '@mediapipe/face_detection/face_detection_short_range.tflite?url';
import fdSimdJs from '@mediapipe/face_detection/face_detection_solution_simd_wasm_bin.js?url';
import fdSimdWasm from '@mediapipe/face_detection/face_detection_solution_simd_wasm_bin.wasm?url';
import fdJsBin from '@mediapipe/face_detection/face_detection_solution_wasm_bin.js?url';
import fdWasm from '@mediapipe/face_detection/face_detection_solution_wasm_bin.wasm?url';

const W = 900, H = 1125;
// Team standard, measured on the 12 portraits of the 2026 redesign with this same face detector (medians).
const FACE = { x: 450, y: 512, size: 267 };
const HEAD = { x: 450, top: 239, chin: 650, rx: 148 };   // the outline people match: crown to chin
const SIZE_OK = 0.1;                                      // the current team spans -6% to +9%
const POS_OK = 34;                                        // px from the standard centre
const MAX_IN = 1600;                                      // long edge sent for background removal

type Box = { x: number; y: number; size: number };
export interface PortraitOptions {
  source: Blob;
  fileName?: string;
  token: () => Promise<string | null>;
  teammates: string[];                                    // two current portraits, for the comparison row
  save: (photo: Blob) => Promise<boolean>;                // false = keep the editor open
}

const FD_FILES: Record<string, string> = {
  'face_detection_short.binarypb': fdShort, 'face_detection_short_range.tflite': fdModel,
  'face_detection_solution_simd_wasm_bin.js': fdSimdJs, 'face_detection_solution_simd_wasm_bin.wasm': fdSimdWasm,
  'face_detection_solution_wasm_bin.js': fdJsBin, 'face_detection_solution_wasm_bin.wasm': fdWasm,
};

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = '') => {
  const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n;
};
const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const loadImg = async (src: string) => { const i = new Image(); i.src = src; await i.decode(); return i; };

async function decode(blob: Blob, max = Infinity): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(blob);
  try {
    const i = await loadImg(url);                         // <img> applies the phone's rotation tag
    const k = Math.min(1, max / Math.max(i.naturalWidth, i.naturalHeight));
    const c = canvas(Math.round(i.naturalWidth * k), Math.round(i.naturalHeight * k));
    const x = c.getContext('2d', { willReadFrequently: true })!; x.imageSmoothingQuality = 'high'; x.drawImage(i, 0, 0, c.width, c.height);
    return c;
  } catch { throw new Error('This photo could not be opened. Use a JPG, PNG or WebP file.'); }
  finally { URL.revokeObjectURL(url); }
}
const toBlob = (c: HTMLCanvasElement, type: string, q?: number) =>
  new Promise<Blob>((ok, no) => c.toBlob((b) => b ? ok(b) : no(new Error('The photo could not be prepared.')), type, q));

/** Share of fully transparent pixels (sampled). */
function clearShare(c: HTMLCanvasElement) {
  const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  let n = 0, t = 0;
  for (let i = 3; i < d.length; i += 4 * 37) { t++; if (d[i] < 16) n++; }
  return n / t;
}

async function cutout(photo: HTMLCanvasElement, token: () => Promise<string | null>) {
  if (clearShare(photo) > 0.05) return photo;             // already a cut-out PNG
  const t = await token();
  let res: Response;
  try {
    res = await fetch('/api/portrait-cutout', {
      method: 'POST', body: await toBlob(photo, 'image/jpeg', 0.94),
      headers: { 'Content-Type': 'image/jpeg', Authorization: `Bearer ${t ?? ''}` },
    });
  } catch { throw new Error('No connection. Check the internet and try again.'); }
  if (!res.ok || !(res.headers.get('Content-Type') ?? '').startsWith('image/')) {
    const m = await res.json().then((j) => j.message).catch(() => null);
    throw new Error(m ?? 'The background could not be removed.');
  }
  const c = await decode(await res.blob());
  const share = clearShare(c);
  if (share < 0.03 || share > 0.97) throw new Error('No clear person was found in this photo.');
  return c;
}

/** The old background tints half-transparent edge pixels. Replace their colour with the nearest solid colour. */
function cleanEdges(c: HTMLCanvasElement) {
  const x = c.getContext('2d')!, w = c.width, h = c.height, img = x.getImageData(0, 0, w, h), d = img.data;
  const src = new Uint8ClampedArray(d), R = 4;
  for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) {
    const i = (py * w + px) * 4, a = src[i + 3];
    if (a === 0 || a > 244) continue;
    if (a < 14) { d[i + 3] = 0; continue; }
    let r = 0, g = 0, b = 0, n = 0;
    for (let y = Math.max(0, py - R); y <= Math.min(h - 1, py + R); y++)
      for (let q = Math.max(0, px - R); q <= Math.min(w - 1, px + R); q++) {
        const j = (y * w + q) * 4;
        if (src[j + 3] > 244) { r += src[j]; g += src[j + 1]; b += src[j + 2]; n++; }
      }
    if (n) { d[i] = r / n; d[i + 1] = g / n; d[i + 2] = b / n; }
  }
  x.putImageData(img, 0, 0);
}

/** Keep the person only: drop faint haze and loose bits of the old background that are not joined to the main figure. */
function keepPerson(c: HTMLCanvasElement) {
  const x = c.getContext('2d')!, w = c.width, h = c.height, img = x.getImageData(0, 0, w, h), d = img.data;
  const G = 4, gw = Math.ceil(w / G), gh = Math.ceil(h / G), lab = new Int32Array(gw * gh), solid = new Uint8Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let q = 0; q < gw; q++) if (d[(Math.min(h - 1, y * G) * w + Math.min(w - 1, q * G)) * 4 + 3] > 150) solid[y * gw + q] = 1;
  let best = 0, bestN = 0, id = 0; const stack: number[] = [];
  for (let i = 0; i < lab.length; i++) {
    if (!solid[i] || lab[i]) continue;
    let n = 0; lab[i] = ++id; stack.push(i);
    while (stack.length) {
      const k = stack.pop()!, kx = k % gw; n++;
      for (const j of [kx > 0 ? k - 1 : -1, kx < gw - 1 ? k + 1 : -1, k - gw, k + gw]) if (j >= 0 && j < lab.length && solid[j] && !lab[j]) { lab[j] = id; stack.push(j); }
    }
    if (n > bestN) { bestN = n; best = id; }
  }
  const near = new Uint8Array(gw * gh), R = 4;           // soft hair and scarf edges stay
  for (let y = 0; y < gh; y++) for (let q = 0; q < gw; q++) if (lab[y * gw + q] === best)
    for (let v = Math.max(0, y - R); v <= Math.min(gh - 1, y + R); v++) near.fill(1, v * gw + Math.max(0, q - R), v * gw + Math.min(gw - 1, q + R) + 1);
  for (let y = 0; y < h; y++) for (let q = 0; q < w; q++) if (!near[((y / G) | 0) * gw + ((q / G) | 0)]) d[(y * w + q) * 4 + 3] = 0;
  x.putImageData(img, 0, 0);
}

let detector: Promise<any> | null = null;
function faceDetector() {
  return detector ??= (async () => {
    if (!(window as any).FaceDetection) await new Promise<void>((ok, no) => {
      const s = document.createElement('script'); s.src = fdJs; s.onload = () => ok(); s.onerror = () => no(new Error('face detector')); document.head.append(s);
    });
    const fd = new (window as any).FaceDetection({ locateFile: (f: string) => FD_FILES[f] ?? f });
    fd.setOptions({ model: 'short', minDetectionConfidence: 0.5 });
    await fd.initialize();
    return fd;
  })().catch((e) => { detector = null; throw e; });
}
/** Largest face in the photo, or null (then the person is fitted by hand). */
async function findFace(photo: HTMLCanvasElement): Promise<Box | null> {
  try {
    if (!document.createElement('canvas').getContext('webgl2')) return null;   // the detector needs it, and shows a browser alert without it
    const fd = await faceDetector();
    let found: any[] = [];
    fd.onResults((r: any) => { found = r.detections; });
    await fd.send({ image: photo });
    const b = found.map((f) => f.boundingBox).sort((p, q) => q.height - p.height)[0];
    return b ? { x: b.xCenter * photo.width, y: b.yCenter * photo.height, size: b.height * photo.height } : null;
  } catch (e) { console.warn('Face detection unavailable', e); return null; }
}

/** Top edge and sides of the person, for photos where no face was found. */
function bounds(c: HTMLCanvasElement) {
  const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data;
  let top = c.height, l = c.width, r = 0;
  for (let y = 0; y < c.height; y += 4) for (let x = 0; x < c.width; x += 4) if (d[(y * c.width + x) * 4 + 3] > 160) {
    if (y < top) top = y; if (x < l) l = x; if (x > r) r = x;
  }
  return { top, cx: (l + r) / 2, width: Math.max(1, r - l) };
}

export function openPortraitEditor(opt: PortraitOptions) {
  const opener = document.activeElement as HTMLElement | null;
  const back = el('div', 'modal-back pe-back');
  const box = el('div', 'modal pe'); box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Adjust portrait');
  const head = el('div', 'pe-head'); head.append(el('h3', '', 'Adjust portrait'));
  const closeBtn = el('button', 'x', 'Close'); closeBtn.type = 'button'; head.append(closeBtn);

  const stage = el('div', 'pe-stage'); const view = canvas(W, H);
  view.tabIndex = 0; view.setAttribute('role', 'img'); view.setAttribute('aria-label', 'Portrait preview. Arrow keys move the photo, plus and minus change its size.');
  const guide = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  guide.setAttribute('viewBox', `0 0 ${W} ${H}`); guide.setAttribute('class', 'pe-guide'); guide.setAttribute('aria-hidden', 'true');
  const ry = (HEAD.chin - HEAD.top) / 2, cy = (HEAD.chin + HEAD.top) / 2;
  const line = (y: number, t: string) => `<path d="M190 ${y}H710"/><text x="718" y="${y + 9}">${t}</text>`;
  guide.innerHTML = [['halo'], ['ink']].map(([c]) => `<g class="${c}"><ellipse cx="${HEAD.x}" cy="${cy}" rx="${HEAD.rx}" ry="${ry}"/>${line(HEAD.top, 'Top of head')}${line(HEAD.chin, 'Chin')}</g>`).join('');
  const busy = el('div', 'pe-busy'); const busyText = el('p', '', ''); busyText.setAttribute('role', 'status'); busy.append(el('span', 'pe-spin'), busyText);
  stage.append(view, guide, busy);

  const panel = el('div', 'pe-panel');
  const status = el('p', 'pe-status'); status.setAttribute('role', 'status');
  const note = el('p', 'small muted pe-note');
  const zoomRow = el('div', 'pe-zoom');
  const zoomLabel = el('label', '', 'Size'); zoomLabel.htmlFor = 'pe-size';
  const minus = el('button', 'btn small', '−'), plus = el('button', 'btn small', '+'); minus.type = plus.type = 'button';
  minus.setAttribute('aria-label', 'Smaller'); plus.setAttribute('aria-label', 'Larger');
  const range = el('input'); range.type = 'range'; range.id = 'pe-size'; range.min = '-100'; range.max = '100'; range.step = '1'; range.value = '0';
  const track = el('div', 'pe-track'); track.append(minus, range, plus); zoomRow.append(zoomLabel, track);
  const tools = el('div', 'pe-tools');
  const fit = el('button', 'btn small', 'Auto-fit again'); fit.type = 'button';
  const gl = el('label', 'pe-check'); const gc = el('input'); gc.type = 'checkbox'; gc.checked = true; gl.append(gc, document.createTextNode('Head outline'));
  tools.append(fit, gl);
  const compare = el('div', 'pe-compare'); compare.append(el('p', 'small muted', 'Next to the team'));
  const strip = el('div', 'pe-strip'); const mini = canvas(W / 3, H / 3); mini.setAttribute('aria-hidden', 'true');
  const mate = (s?: string) => { if (!s) return; const i = el('img'); i.src = s; i.alt = ''; strip.append(i); };
  mate(opt.teammates[0]); strip.append(mini); mate(opt.teammates[1]); compare.append(strip);
  const actions = el('div', 'modal-actions');
  const cancel = el('button', 'btn ghost', 'Cancel'), use = el('button', 'btn primary', 'Use this photo'); cancel.type = use.type = 'button';
  actions.append(cancel, use);
  panel.append(status, el('p', 'small muted', 'Drag the photo to move it. Scroll or pinch to change the size.'), zoomRow, tools, note, compare, actions);
  const main = el('div', 'pe-main'); main.append(stage, panel); box.append(head, main); back.append(box); document.body.append(back);

  let person: HTMLCanvasElement | null = null, face: Box | null = null, bg: HTMLImageElement, logo: HTMLImageElement;
  let s = 1, ox = 0, oy = 0, base = 1, closed = false, saving = false, raf = 0;
  const layer = canvas(W, H);
  const setReady = (on: boolean) => [range, minus, plus, fit, use].forEach((b) => { b.disabled = !on; });

  const close = () => { if (closed || saving) return; closed = true; cancelAnimationFrame(raf); document.removeEventListener('keydown', keys, true); back.remove(); opener?.focus?.(); };
  function keys(e: KeyboardEvent) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key !== 'Tab') return;
    const f = [...box.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), canvas[tabindex]')].filter((n) => n.offsetParent);
    const a = document.activeElement as HTMLElement, i = f.indexOf(a);
    if (e.shiftKey ? i <= 0 : i === f.length - 1 || i < 0) { e.preventDefault(); f[e.shiftKey ? f.length - 1 : 0]?.focus(); }
  }
  document.addEventListener('keydown', keys, true);
  closeBtn.onclick = cancel.onclick = close;

  function paint() {
    const lx = layer.getContext('2d')!;
    lx.globalCompositeOperation = 'source-over'; lx.clearRect(0, 0, W, H); lx.imageSmoothingQuality = 'high';
    lx.drawImage(person!, ox, oy, person!.width * s, person!.height * s);
    lx.globalCompositeOperation = 'source-atop'; lx.fillStyle = 'rgba(240,230,210,.05)'; lx.fillRect(0, 0, W, H);   // the scene's light
    const end = oy + person!.height * s;
    if (end < H + 2) {                                    // photo ends above the frame: fade, not a hard cut
      const g = lx.createLinearGradient(0, end - 74, 0, end - 4); g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, '#000');
      lx.globalCompositeOperation = 'destination-out'; lx.fillStyle = g; lx.fillRect(0, end - 74, W, H);
    }
    const x = view.getContext('2d')!;
    x.drawImage(bg, 0, 0, W, H);
    x.save(); x.shadowColor = 'rgba(10,25,35,.16)'; x.shadowBlur = 52; x.shadowOffsetY = 6; x.drawImage(layer, 0, 0); x.restore();
    x.drawImage(logo, 40, 44, 220, 220 * logo.naturalHeight / logo.naturalWidth);
    const m = mini.getContext('2d')!; m.imageSmoothingQuality = 'high'; m.drawImage(view, 0, 0, mini.width, mini.height);
    report(end);
  }
  function report(end: number) {
    let msg = '', ok = false;
    if (face) {
      const size = face.size * s / FACE.size, dx = face.x * s + ox - FACE.x, dy = face.y * s + oy - FACE.y;
      const pct = Math.round(Math.abs(size - 1) * 100);
      if (size < 1 - SIZE_OK) msg = `Head is ${pct}% smaller than the team. Make it larger.`;
      else if (size > 1 + SIZE_OK) msg = `Head is ${pct}% larger than the team. Make it smaller.`;
      else if (Math.hypot(dx, dy) > POS_OK) msg = `Head size matches, but it sits too ${Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'far right' : 'far left') : (dy > 0 ? 'low' : 'high')}.`;
      else { msg = 'Head size and position match the team.'; ok = true; }
    } else msg = 'No face was found, so match the head to the outline by eye.';
    status.textContent = msg; status.classList.toggle('ok', ok);
    note.textContent = end < H - 12 ? 'The photo ends above the bottom of the card, so it fades out there. A photo that shows more of the chest looks better.'
      : face && face.size < 110 ? 'This photo is small, so it may look soft on the website.' : '';
  }
  const draw = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => person && !closed && paint()); };
  const syncRange = () => { range.value = String(Math.round(Math.log2(s / base) * 100)); };
  function zoomTo(next: number, cx = face ? face.x * s + ox : FACE.x, cy2 = face ? face.y * s + oy : FACE.y) {
    next = Math.min(base * 2, Math.max(base / 2, next));
    ox = cx - (cx - ox) * next / s; oy = cy2 - (cy2 - oy) * next / s; s = next; syncRange(); draw();
  }
  function autoFit() {
    if (face) { s = FACE.size / face.size; ox = FACE.x - face.x * s; oy = FACE.y - face.y * s; }
    else { const b = bounds(person!); s = Math.max(W * 0.9 / b.width, (H - HEAD.top) / Math.max(1, person!.height - b.top)); ox = FACE.x - b.cx * s; oy = HEAD.top - b.top * s; }
    base = s; syncRange(); draw();
  }
  range.oninput = () => zoomTo(base * 2 ** (Number(range.value) / 100));
  minus.onclick = () => zoomTo(s / 1.02); plus.onclick = () => zoomTo(s * 1.02);
  fit.onclick = autoFit; gc.onchange = () => guide.classList.toggle('off', !gc.checked);

  // drag, pinch, wheel, arrow keys
  const pts = new Map<number, { x: number; y: number }>();
  const at = (e: { clientX: number; clientY: number }) => { const r = view.getBoundingClientRect(); return { x: (e.clientX - r.left) * W / r.width, y: (e.clientY - r.top) * H / r.height }; };
  view.onpointerdown = (e) => { if (!person) return; view.setPointerCapture(e.pointerId); pts.set(e.pointerId, at(e)); };
  view.onpointermove = (e) => {
    const was = pts.get(e.pointerId); if (!was) return;
    const now = at(e), other = [...pts].find(([id]) => id !== e.pointerId)?.[1];
    if (other) {
      const d0 = Math.hypot(was.x - other.x, was.y - other.y), d1 = Math.hypot(now.x - other.x, now.y - other.y);
      ox += (now.x - was.x) / 2; oy += (now.y - was.y) / 2;
      if (d0 > 8) zoomTo(s * d1 / d0, (now.x + other.x) / 2, (now.y + other.y) / 2);
    } else { ox += now.x - was.x; oy += now.y - was.y; }
    pts.set(e.pointerId, now); draw();
  };
  view.onpointerup = view.onpointercancel = (e) => { pts.delete(e.pointerId); };
  view.addEventListener('wheel', (e) => { if (!person) return; e.preventDefault(); const p = at(e); zoomTo(s * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.0015), p.x, p.y); }, { passive: false });
  view.onkeydown = (e) => {
    if (!person) return;
    const n = e.shiftKey ? 12 : 3, mv: Record<string, [number, number]> = { ArrowLeft: [-n, 0], ArrowRight: [n, 0], ArrowUp: [0, -n], ArrowDown: [0, n] };
    if (mv[e.key]) { e.preventDefault(); ox += mv[e.key][0]; oy += mv[e.key][1]; draw(); }
    else if (e.key === '+' || e.key === '=') zoomTo(s * 1.02);
    else if (e.key === '-') zoomTo(s / 1.02);
  };

  use.onclick = async () => {
    saving = true; setReady(false); use.textContent = 'Uploading...';
    let ok = false;
    try { cancelAnimationFrame(raf); paint(); ok = await opt.save(await toBlob(view, 'image/jpeg', 0.92)); }
    catch { note.textContent = 'The photo could not be uploaded. Try again.'; }
    saving = false;
    if (ok) close(); else { setReady(true); use.textContent = 'Use this photo'; }
  };

  async function start() {
    setReady(false); box.classList.add('waiting'); busy.className = 'pe-busy'; busyText.textContent = 'Removing the background...';
    status.textContent = ''; note.textContent = '';
    try {
      [bg, logo] = await Promise.all([loadImg(bgUrl), loadImg(logoUrl)]);
      const x = view.getContext('2d')!; x.drawImage(bg, 0, 0, W, H);
      const photo = await decode(opt.source, MAX_IN);
      const [cut, found] = await Promise.all([cutout(photo, opt.token), findFace(photo)]);
      if (closed) return;
      if (cut !== photo) { keepPerson(cut); cleanEdges(cut); }
      const k = cut.width / photo.width;                  // in case the cutout comes back at another size
      face = found && { x: found.x * k, y: found.y * k, size: found.size * k };
      person = cut; busy.classList.add('off'); box.classList.remove('waiting'); setReady(true); autoFit(); view.focus({ preventScroll: true });
    } catch (e: any) {
      if (closed) return;
      busy.classList.add('failed'); busyText.textContent = `${e.message} You can try again, or upload a PNG that already has a transparent background.`;
      const again = el('button', 'btn small', 'Try again'); again.type = 'button'; again.onclick = () => { again.remove(); start(); }; busy.append(again);
    }
  }
  closeBtn.focus(); start();
}
