// IEEF Progress: PDF report.
// Builds a real A4 PDF in the browser with jsPDF (self-hosted in /assets/vendor) and downloads it,
// so nobody has to fight the print dialog, margins or "background graphics" settings.
// Type is Plus Jakarta Sans (the site's own font), colours and the painting follow ieef.or.id.
(() => {
  const V = '13';
  const load = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('load ' + src)); document.head.appendChild(s); });
  const b64 = (buf) => { let s = ''; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  const img = (src) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
  let assets = null;

  // the painting, cropped to a band with rounded corners on white (JPEG keeps the file small)
  const band = async (wPx, hPx, rPx) => {
    const im = await img('/assets/paint_hero.jpg');
    const c = document.createElement('canvas'); c.width = wPx; c.height = hPx;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, wPx, hPx);
    g.beginPath(); g.roundRect(0, 0, wPx, hPx, rPx); g.clip();
    const s = Math.max(wPx / im.width, hPx / im.height);
    const dw = im.width * s, dh = im.height * s;
    g.drawImage(im, (wPx - dw) / 2, (hPx - dh) * 0.42, dw, dh);
    return c.toDataURL('image/jpeg', 0.86);
  };
  const svgPng = async (svg, wPx, hPx) => {
    const im = await img('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg));
    const c = document.createElement('canvas'); c.width = wPx; c.height = hPx;
    c.getContext('2d').drawImage(im, 0, 0, wPx, hPx);
    return c.toDataURL('image/png');
  };
  const icon = (paths, color) => svgPng(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="96" height="96" fill="none" stroke="${color}" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`, 96, 96);

  const prepare = async (L) => {
    if (assets) return assets;
    if (!window.jspdf) await load('/assets/vendor/jspdf.umd.min.js?v=' + V);
    const fonts = {};
    for (const w of ['400', '600', '800']) fonts[w] = b64(await (await fetch('/assets/fonts/pjs-' + w + '.ttf?v=' + V)).arrayBuffer());
    const logoSvg = await (await fetch('/assets/logo.svg')).text();
    const ratio = (() => { const m = logoSvg.match(/viewBox="[\d.\s-]+?\s([\d.]+)\s([\d.]+)"/); return m ? +m[1] / +m[2] : 3.2; })();
    const logo = await svgPng(logoSvg, Math.round(160 * ratio * 2), 320);
    const icons = {};
    for (const [k, v] of Object.entries(L.icons)) icons[k] = await icon(v.paths, v.color);
    assets = { fonts, logo, ratio, icons, band: await band(2400, 360, 48) };
    return assets;
  };

  // ---------- drawing ----------
  const C = {
    navy: '#083868', ink: '#13283f', muted: '#5b6670', line: '#e3e6ea', teal: '#0f7466', paper: '#f6f7f9',
    project: '#2d4aa0', hibah: '#189080', proposal: '#b4602a',
    tint: { project: '#eef2fb', hibah: '#eaf6f2', proposal: '#fcf2ea' },
    late: ['#a3261f', '#fbe3e0'], soon: ['#8a5a00', '#fbefd2'], plain: ['#46525e', '#eef0f2'],
  };
  const hex = (h) => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];

  async function build(R) {
    const A = await prepare(R);
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    for (const [w, st] of [['400', 'normal'], ['600', 'semi'], ['800', 'bold']]) { doc.addFileToVFS(`pjs-${w}.ttf`, A.fonts[w]); doc.addFont(`pjs-${w}.ttf`, 'PJS', st); }
    doc.setProperties({ title: R.title, subject: 'Laporan progres IEEF', author: R.who, creator: 'progress.ieef.or.id' });
    const W = 210, H = 297, M = 16, CW = W - 2 * M, BOT = H - 20;
    let y = 0;
    const font = (st, size, color = C.ink) => { doc.setFont('PJS', st); doc.setFontSize(size); doc.setTextColor(...hex(color)); };
    const fill = (c) => doc.setFillColor(...hex(c));
    const stroke = (c, w = 0.25) => { doc.setDrawColor(...hex(c)); doc.setLineWidth(w); };
    const txt = (s, x, yy, o) => doc.text(String(s), x, yy, o);
    const fit = (s, w) => { s = String(s); if (doc.getTextWidth(s) <= w) return s; while (s.length > 1 && doc.getTextWidth(s + '…') > w) s = s.slice(0, -1); return s.trimEnd() + '…'; };
    const pill = (label, x, yy, [fg, bg], size = 7.4) => {
      font('semi', size, fg); const w = doc.getTextWidth(label) + 4.4;
      fill(bg); doc.roundedRect(x, yy - 3.3, w, 4.7, 2.35, 2.35, 'F'); txt(label, x + 2.2, yy); return w;
    };
    const smallHeader = () => {
      doc.addImage(A.logo, 'PNG', M, 9, 6.4 * A.ratio, 6.4);
      font('semi', 8, C.muted); txt(R.title, W - M, 13.6, { align: 'right' });
      stroke(C.line, 0.3); doc.line(M, 18.5, W - M, 18.5);
      y = 26;
    };
    const room = (h) => { if (y + h > BOT) { doc.addPage(); smallHeader(); return true; } return false; };
    const heading = (label, sub, ic) => {
      if (y > 40) y += 3;
      room(16);
      let x = M;
      if (ic) { doc.addImage(A.icons[ic], 'PNG', M, y - 4.6, 5.6, 5.6); x += 7.4; }
      font('bold', 13, C.navy); txt(label, x, y);
      if (sub) { const w = doc.getTextWidth(label); font('normal', 8.6, C.muted); txt(sub, x + w + 3, y); }
      y += 6;
    };
    const emptyPanel = (ic, title, line, tint = C.paper) => {
      room(18);
      fill(tint); doc.roundedRect(M, y, CW, 15, 3, 3, 'F');
      fill('#ffffff'); doc.roundedRect(M + 4, y + 3, 9, 9, 2.4, 2.4, 'F');
      doc.addImage(A.icons[ic], 'PNG', M + 5.6, y + 4.6, 5.8, 5.8);
      font('semi', 9.4, C.navy); txt(title, M + 17, y + 6.6);
      font('normal', 8.2, C.muted); txt(fit(line, CW - 22), M + 17, y + 11);
      y += 21;
    };

    // ----- page 1 head: painting band, logo card, title -----
    doc.addImage(A.band, 'JPEG', M, 12, CW, CW * 360 / 2400);
    const bh = CW * 360 / 2400;
    fill('#ffffff'); doc.roundedRect(M + 5, 12 + bh - 15.5, 6.4 * A.ratio + 8, 10.5, 2.6, 2.6, 'F');
    doc.addImage(A.logo, 'PNG', M + 9, 12 + bh - 13.4, 6.4 * A.ratio, 6.4);
    y = 12 + bh + 12;
    font('semi', 8, C.teal); doc.setCharSpace(0.5); txt('LAPORAN PROGRES', M, y); doc.setCharSpace(0);
    font('bold', 21, C.navy); txt(R.scope, M, y + 9.5);
    font('normal', 8.4, C.muted);
    txt('Institute for Energy, Economics, and Finance', W - M, y, { align: 'right' });
    txt(R.stamp, W - M, y + 4.6, { align: 'right' });
    txt('Disusun oleh ' + R.who, W - M, y + 9.2, { align: 'right' });
    y += 17;

    // ----- summary tiles -----
    const n = R.layers.length, gap = 4, tw = (CW - gap * (n - 1)) / n, th = 40;
    R.layers.forEach((Ly, i) => {
      const x = M + i * (tw + gap), col = C[Ly.key];
      fill(C.tint[Ly.key]); doc.roundedRect(x, y, tw, th, 3.5, 3.5, 'F');
      doc.addImage(A.icons[Ly.key], 'PNG', x + 5, y + 4.8, 5.2, 5.2);
      font('semi', 9.6, C.navy); txt(Ly.name, x + 12, y + 8.9);
      font('bold', 25, col); txt(String(Ly.active), x + 5, y + 21.5);
      const nw = doc.getTextWidth(String(Ly.active));
      font('normal', 8.4, C.muted); txt(`aktif dari ${Ly.total}`, x + 7 + nw, y + 21.3);
      // progress bar
      const bw = tw - 10;
      fill('#ffffff'); doc.roundedRect(x + 5, y + 25.4, bw, 1.8, 0.9, 0.9, 'F');
      if (Ly.avg > 0) { fill(col); doc.roundedRect(x + 5, y + 25.4, Math.max(1.8, bw * Ly.avg / 100), 1.8, 0.9, 0.9, 'F'); }
      font('normal', 7.8, C.muted); txt(`Rata-rata progres ${Ly.avg}%`, x + 5, y + 31.6);
      txt(Ly.next ? `Tenggat terdekat ${Ly.next}` : 'Belum ada tenggat', x + 5, y + 35.8);
      if (Ly.late) { font('semi', 7.6, C.late[0]); txt(`${Ly.late} lewat`, x + tw - 5, y + 8.9, { align: 'right' }); }
      if (!Ly.total) { font('semi', 7.6, C.muted); txt('Belum ada data', x + tw - 5, y + 8.9, { align: 'right' }); }
    });
    y += th + 11;

    // ----- deadlines -----
    heading('Perlu perhatian', 'tenggat yang lewat dan 30 hari ke depan', 'clock');
    if (!R.deadlines.length) emptyPanel('clock', 'Tidak ada tenggat dalam 30 hari ke depan', 'Tenggat pekerjaan dan tahapan yang mendekat akan tercatat di sini.');
    else {
      R.deadlines.slice(0, 14).forEach((d) => {
        room(10);
        const pw = pill(d.label, M, y + 3.4, C[d.cls] || C.plain);
        doc.addImage(A.icons[d.layer], 'PNG', M + 27, y + 0.2, 3.8, 3.8);
        font('semi', 9, C.ink); txt(fit(d.title, CW - 34), M + 32.5, y + 3.3);
        font('normal', 7.8, C.muted); txt(fit(d.sub, CW - 34), M + 32.5, y + 7.3);
        y += 10.8; stroke(C.line, 0.2); doc.line(M + 27, y - 1.5, W - M, y - 1.5);
        void pw;
      });
      if (R.deadlines.length > 14) { font('normal', 7.8, C.muted); txt(`+${R.deadlines.length - 14} tenggat lain di dashboard`, M + 27, y + 1.5); y += 5; }
      y += 4;
    }

    // ----- agenda -----
    heading('Agenda 14 hari', 'kalender tim', 'cal');
    if (!R.agenda.length) emptyPanel('cal', 'Belum ada agenda dua minggu ke depan', 'Agenda dari tab Kalender, beserta undangannya, akan tercatat di sini.');
    else {
      R.agenda.forEach((e) => {
        room(10);
        pill(e.day, M, y + 3.4, C.plain);
        font('semi', 9, C.ink); txt(fit(e.title, CW - 34), M + 32.5, y + 3.3);
        font('normal', 7.8, C.muted); txt(fit(e.sub, CW - 34), M + 32.5, y + 7.3);
        y += 10.8; stroke(C.line, 0.2); doc.line(M + 27, y - 1.5, W - M, y - 1.5);
      });
      y += 4;
    }

    // ----- one table per layer -----
    const cols = [['Pekerjaan', 70], ['Team leader', 28], ['Status', 30], ['Progres', 27], ['Tenggat', 23]];
    const head = (k) => {
      fill(C.tint[k]); doc.roundedRect(M, y, CW, 7, 2, 2, 'F');
      font('semi', 7.4, C.muted); let x = M + 3;
      cols.forEach(([l, w]) => { txt(l.toUpperCase(), x, y + 4.7); x += w; });
      y += 9.5;
    };
    for (const Ly of R.layers) {
      y += 2;
      if (y + 40 > BOT) { doc.addPage(); smallHeader(); }
      heading(Ly.name, `${Ly.total} pekerjaan · ${Ly.active} aktif`, Ly.key);
      if (!Ly.items.length) { emptyPanel(Ly.key, `Belum ada ${Ly.name.toLowerCase()} tercatat`, `Tambahkan dari dashboard di progress.ieef.or.id. Daftar lengkapnya akan muncul di bagian ini.`, C.tint[Ly.key]); continue; }
      head(Ly.key);
      for (const it of Ly.items) {
        font('semi', 9, C.ink);
        const tl = doc.splitTextToSize(it.title, cols[0][1] - 6).slice(0, 2);
        const subs = [it.sub, it.pics ? 'PIC ' + it.pics : ''].filter(Boolean);
        const rh = 4.4 * tl.length + 3.8 * subs.length + 4.2;
        if (room(rh + 2)) head(Ly.key);
        let x = M + 3, yy = y + 3.2;
        font('semi', 9, it.closed ? C.muted : C.ink); tl.forEach((l, k) => txt(l, x, yy + k * 4.4));
        font('normal', 7.6, C.muted); subs.forEach((s, k) => txt(fit(s, cols[0][1] - 6), x, yy + tl.length * 4.4 + k * 3.8 - 0.4));
        x += cols[0][1];
        font('normal', 8.4, C.ink); txt(fit(it.leader || '—', cols[1][1] - 3), x, yy); x += cols[1][1];
        pill(fit(it.status, cols[2][1] - 6), x, yy + 0.2, [it.kind[0], it.kind[1]]); x += cols[2][1];
        const bw = 14; fill('#e9ecef'); doc.roundedRect(x, yy - 1.6, bw, 1.8, 0.9, 0.9, 'F');
        if (it.progress > 0) { fill(C[Ly.key]); doc.roundedRect(x, yy - 1.6, Math.max(1.8, bw * it.progress / 100), 1.8, 0.9, 0.9, 'F'); }
        font('semi', 8.2, C.ink); txt(it.progress + '%', x + bw + 2, yy); x += cols[3][1];
        font('normal', 8.4, C.ink); txt(it.due || '—', x, yy);
        if (it.dueTxt) { const c2 = it.dueCls === 'late' ? C.late[0] : it.dueCls === 'soon' ? C.soon[0] : C.muted; font('semi', 7.4, c2); txt(it.dueTxt, x, yy + 3.8); }
        y += rh; stroke(C.line, 0.2); doc.line(M, y - 1, W - M, y - 1);
      }
      y += 5;
    }

    // ----- footer on every page -----
    const pages = doc.getNumberOfPages();
    for (let p = 1; p <= pages; p++) {
      doc.setPage(p);
      stroke(C.line, 0.3); doc.line(M, H - 13, W - M, H - 13);
      font('normal', 7.6, C.muted);
      txt('IEEF · Laporan progres · progress.ieef.or.id', M, H - 8.6);
      txt(`Halaman ${p} dari ${pages}`, W - M, H - 8.6, { align: 'right' });
    }
    return doc;
  }

  window.IEEFReport = {
    async download(R) { const doc = await build(R); doc.save(R.filename); return doc; },
    build,
  };
})();
