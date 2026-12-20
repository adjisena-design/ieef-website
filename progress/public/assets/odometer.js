/* Odometer: numbers that roll instead of jumping. Our own code.
 *
 *   const n = Odometer(el, { sep: '.', duration: 700 });
 *   n.set(6300000);          // rolls from the current value
 *   n.set(42, { instant: true });
 *
 * How it feels smooth:
 * - The value itself is tweened (expo ease-out), and every frame each digit
 *   column is positioned from that continuous value, like a mechanical
 *   counter: the ones column turns continuously, and a higher column only
 *   turns while the column below it rolls over from 9 to 0. Fast changes
 *   (dragging a slider) retarget the tween from wherever it is, so motion
 *   never restarts or stutters.
 * - Columns are a strip 0-9 plus a trailing 0, moved with translateY in em,
 *   so wrap-around is seamless and nothing reflows while it moves.
 * - Columns appear and disappear (e.g. 999 -> 1.000) by animating their
 *   width, so the number grows sideways smoothly instead of snapping.
 * - Tabular figures keep every digit the same width.
 * Screen readers get the final value through aria-label; the strips are
 * aria-hidden. Reduced motion sets values instantly.
 */
(function () {
  var EASE = function (t) { return t === 1 ? 1 : 1 - Math.pow(2, -10 * t); };
  var reduced = function () { return matchMedia('(prefers-reduced-motion: reduce)').matches; };

  if (!document.getElementById('odo-css')) {
    var css = document.createElement('style');
    css.id = 'odo-css';
    css.textContent =
      '.odo{display:inline-flex;align-items:flex-start;height:1.2em;line-height:1.2em;overflow:clip;font-variant-numeric:tabular-nums;vertical-align:baseline}' +
      '.odo-c{display:inline-block;width:.62em;overflow-x:clip;transition:width .45s cubic-bezier(.16,1,.3,1),opacity .3s}' +
      '.odo-c.off{width:0;opacity:0}' +
      '.odo-s{display:flex;flex-direction:column}' +
      '.odo.rolling .odo-s{will-change:transform}' +
      '.odo-s span{display:block;height:1.2em;text-align:center}' +
      '.odo-sep{display:inline-block;overflow-x:clip;transition:width .45s cubic-bezier(.16,1,.3,1),opacity .3s;width:.28em}' +
      '.odo-sep.off{width:0;opacity:0}';
    document.head.appendChild(css);
  }

  window.Odometer = function (el, opts) {
    opts = opts || {};
    var sep = opts.sep == null ? ',' : opts.sep;
    var dur = opts.duration || 700;
    var minCols = opts.minDigits || 1;
    var cols = [], seps = [];
    var cur = 0, from = 0, to = 0, t0 = 0, raf = 0, guard = 0;
    el.classList.add('odo');
    el.innerHTML = '';

    var strip = '<span class="odo-s">' + '01234567890'.split('').map(function (d) { return '<span>' + d + '</span>'; }).join('') + '</span>';
    var ensure = function (n) {
      while (cols.length < n) {
        var p = cols.length;
        if (p > 0 && p % 3 === 0 && sep) {
          var s = document.createElement('span');
          s.className = 'odo-sep off';
          s.textContent = sep;
          s.setAttribute('aria-hidden', 'true');
          el.insertBefore(s, el.firstChild);
          seps[p] = s;
        }
        var c = document.createElement('span');
        c.className = 'odo-c off';
        c.setAttribute('aria-hidden', 'true');
        c.innerHTML = strip;
        el.insertBefore(c, el.firstChild);
        cols.push(c);
        c.offsetWidth; // let it start collapsed so it can grow in
      }
    };
    var digits = function (v) { return Math.max(minCols, String(Math.floor(Math.abs(v))).length); };

    var paint = function (v) {
      var need = Math.max(digits(v), digits(to));
      ensure(need);
      var live = digits(v);
      for (var p = 0; p < cols.length; p++) {
        var unit = Math.pow(10, p);
        var whole = Math.floor(v / unit);
        var pos = whole % 10;
        if (p === 0) pos = v % 10;
        else {
          // turn only while every lower digit is 9 and the ones roll over to 0 (…999 → …000),
          // so at rest every column sits exactly on its digit
          var lower = v % unit;
          if (lower > unit - 1) pos += lower - (unit - 1);
        }
        cols[p].firstChild.style.transform = 'translateY(' + (-pos * 1.2).toFixed(4) + 'em)';
        var on = p < Math.max(live, Math.min(digits(to), need)) || p < minCols;
        cols[p].classList.toggle('off', !on);
        if (seps[p]) seps[p].classList.toggle('off', !on);
      }
    };

    // Land exactly on the value and drop the compositor layers, so nothing is left half-rolled.
    var settle = function () {
      cancelAnimationFrame(raf); raf = 0; clearTimeout(guard);
      cur = to; paint(to); el.classList.remove('rolling');
    };
    var tick = function (now) {
      var k = Math.min(1, (now - t0) / dur);
      cur = from + (to - from) * EASE(k);
      paint(Math.max(0, cur));
      if (k < 1) raf = requestAnimationFrame(tick);
      else settle();
    };
    document.addEventListener('visibilitychange', function () { if (raf) settle(); });

    var fmt = function (v) {
      var s = String(Math.round(v));
      return sep ? s.replace(/\B(?=(\d{3})+(?!\d))/g, sep) : s;
    };

    var api = {
      set: function (v, o) {
        var prevTo = to;
        to = Math.max(0, Math.round(v));
        el.setAttribute('aria-label', (opts.label ? opts.label + ' ' : '') + fmt(to));
        if ((o && o.instant) || reduced() || document.hidden) { settle(); return; }
        if (raf && to === prevTo) return; // same target while rolling: let it finish, don't restart
        if (!raf && cur === to) { paint(to); return; }
        from = cur; t0 = performance.now();
        el.classList.add('rolling');
        if (!raf) raf = requestAnimationFrame(tick);
        // a dropped or throttled frame can never leave it stuck mid-roll
        clearTimeout(guard); guard = setTimeout(function () { if (raf) settle(); }, dur + 250);
      },
      get value() { return to; },
    };
    api.set(opts.value || 0, { instant: true });
    return api;
  };
})();
