// Runs before first paint.
// 1) Applies the last-used theme/scale so the app doesn't flash (small, non-sensitive values only).
// 2) Starts the app the right way for how it was opened:
//    • from a web address (GitHub Pages, local server) → ES modules (js/app.js)
//    • by double-clicking index.html (file://)        → single bundled file (js/app.bundle.js),
//      because browsers block ES modules for pages opened from disk.
// 3) If the app hasn't started after a while, replaces the splash with a helpful message.
(function () {
  try {
    var s = JSON.parse(localStorage.getItem('bnp-boot') || 'null');
    if (s) {
      var r = document.documentElement, c = s.colors || {};
      if (c.bg) { r.style.setProperty('--bg', c.bg); r.style.setProperty('--text', c.text); r.style.setProperty('--card', c.card); r.style.setProperty('--accent', c.accent); }
      if (c.scheme) r.style.colorScheme = c.scheme;
      if (s.scale) r.style.fontSize = s.scale + '%';
      if (s.lang) r.lang = s.lang;
    }
  } catch (e) { /* ignore */ }

  var fromDisk = location.protocol === 'file:';

  function start() {
    var el = document.createElement('script');
    if (fromDisk) { el.src = 'js/app.bundle.js'; }
    else { el.type = 'module'; el.src = 'js/app.js'; }
    el.onerror = showProblem;
    document.body.appendChild(el);
    setTimeout(function () { if (!window.__bnpStarted) showProblem(); }, 12000);
  }

  function showProblem() {
    if (window.__bnpStarted) return;
    var splash = document.getElementById('splash');
    if (!splash) return;
    splash.innerHTML = '';
    var box = document.createElement('div');
    box.className = 'splash-inner splash-problem';
    var h = document.createElement('p'); h.className = 'splash-title'; h.textContent = 'Bible Notes+ is taking too long to start';
    var p = document.createElement('p');
    p.textContent = fromDisk
      ? 'Please make sure the whole "Bible Notes+" folder was copied (including the js and data folders), then open index.html again in Chrome or Edge. You can also double-click "Start Bible Notes+.bat".'
      : 'Please check your internet connection and reload the page. If it keeps happening, clear the site data for this page and try again.';
    var b = document.createElement('button'); b.className = 'btn btn-primary'; b.type = 'button'; b.textContent = 'Reload';
    b.onclick = function () { location.reload(); };
    box.appendChild(h); box.appendChild(p); box.appendChild(b); splash.appendChild(box);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
