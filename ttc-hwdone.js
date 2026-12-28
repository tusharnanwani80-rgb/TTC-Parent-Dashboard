/* Save toast, swinging bell, "I have done this H.W" with undo */
(function () {
  var st = document.createElement('style');
  st.textContent = '#tToast{position:fixed;left:50%;bottom:110px;transform:translateX(-50%);display:none;align-items:center;gap:10px;width:max-content;max-width:90vw;min-height:52px;padding:8px 16px;background:#fff;color:#111118;border:2px solid #1B1B2F;border-radius:18px;box-shadow:0 4px 0 #1B1B2F;font:800 13px Nunito,sans-serif;z-index:10002}'
    + '#tToast i{width:18px;height:18px;border-radius:50%;border:3px solid #10B981;flex:none}#tToast.spin i{border-color:#CBD5E1;border-top-color:#1B1B2F;animation:tSpin .8s linear infinite}#tToast.bad i{border-color:#EF4444}'
    + '#tToast button{min-height:40px;padding:0 14px;border:0;border-radius:30px;background:#F1F5F9;font:800 13px Nunito,sans-serif;color:#111118}@keyframes tSpin{to{transform:rotate(360deg)}}'
    + '#ttcBellHdr svg{transform-origin:50% 10%}#ttcBellHdr.ring svg{animation:tRing 1.1s ease-out}#ttcBellHdr.ring svg path:last-child{transform-origin:12px 3px;animation:tRing 1.1s ease-out .08s}'
    + '@keyframes tRing{15%{transform:rotate(22deg)}30%{transform:rotate(-18deg)}45%{transform:rotate(12deg)}60%{transform:rotate(-8deg)}75%{transform:rotate(4deg)}}'
    + '.hwd button{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:8px 16px;border:2px solid #1B1B2F;border-radius:30px;background:#fff;color:#111118;font:800 13px Nunito,sans-serif;cursor:pointer}.hwd p{font-size:13px;font-weight:800;color:#047857;margin-bottom:6px}'
    + '.hwd circle{fill:none;stroke:#1B1B2F;stroke-width:3;stroke-dasharray:100;animation:tDrain 5s linear forwards}@keyframes tDrain{to{stroke-dashoffset:100}}'
    + '@media (prefers-reduced-motion:reduce){#ttcBellHdr.ring svg,#ttcBellHdr.ring svg path:last-child{animation:none}}';
  document.head.appendChild(st);

  var toast = document.createElement('div'); toast.id = 'tToast'; toast.setAttribute('role', 'status');
  document.body.appendChild(toast);
  var queue = Promise.resolve(), seq = 0, timer;
  function show(msg, cls, retry) {
    clearTimeout(timer);
    toast.className = cls; toast.style.display = 'flex';
    toast.innerHTML = '<i></i><span></span>';
    toast.lastChild.textContent = msg;
    if (retry) { var b = document.createElement('button'); b.textContent = 'Retry'; b.onclick = retry; toast.appendChild(b); }
    if (cls !== 'spin') timer = setTimeout(function () { toast.style.display = 'none'; }, cls === 'ok' ? 1800 : 6000);
  }
  // Saves run one after another, so Done then Undo can never arrive in the wrong order
  window.ttcToast = function (task) {
    var n = ++seq; show('Saving...', 'spin');
    return queue = queue.then(task).then(function () { if (n === seq) show('Saved', 'ok'); return true; }, function (e) {
      show((e && e.msg) || 'Not saved. Check your internet.', 'bad', e && e.final ? null : function () { window.ttcToast(task); });
      return false;
    });
  };

  var dot = document.getElementById('ttcBellDot'), bell = document.getElementById('ttcBellHdr');
  if (dot && bell) {
    var was = false;
    var ring = function () { bell.classList.remove('ring'); void bell.offsetWidth; bell.classList.add('ring'); };
    new MutationObserver(function () { var on = dot.style.display === 'none'; if (on && !was) ring(); was = on; }).observe(dot, { attributes: true, attributeFilter: ['style'] });
    bell.addEventListener('click', function () { if (was) ring(); });
  }

  var mine = {}, until = {}, fresh = {};
  // Hand-drawn strike-through, one scribble for each line of the homework text
  st.textContent += '.tsk{position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible;pointer-events:none}.tsk path{fill:none;stroke:#1B5BE0;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;opacity:.85}'
    + '.tsk.go path{stroke-dasharray:1 2;stroke-dashoffset:1;animation:tScribble .6s ease-in-out forwards}@keyframes tScribble{to{stroke-dashoffset:0}}@media (prefers-reduced-motion:reduce){.tsk.go path{animation:none;stroke-dashoffset:0}}';
  function scribble(el) {
    var old = el.querySelector('.tsk'); if (old) old.remove();
    if (!el.dataset.done || !el.offsetWidth) return;
    el.style.position = 'relative';
    var range = document.createRange(); range.selectNodeContents(el);
    var base = el.getBoundingClientRect(), lines = [];
    Array.prototype.forEach.call(range.getClientRects(), function (r) { if (r.width > 4) lines.push(r); });
    if (!lines.length) return;
    var ago = Date.now() - (+el.dataset.at || 0), go = ago < 600 * lines.length;
    var ns = 'http://www.w3.org/2000/svg', svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('class', go ? 'tsk go' : 'tsk'); svg.setAttribute('aria-hidden', 'true');
    lines.forEach(function (r, i) {
      var x = r.left - base.left - 3, y = r.top - base.top + r.height / 2, n = Math.max(1, Math.round(r.width / 90)), u = (r.width + 8) / n;
      var d = 'M' + x + ' ' + (y + 2);
      for (var k = 0; k < n; k++, x += u) d += ' C' + [x + u * .2, y - 2, x + u * .55, y - 10, x + u * .45, y - 4] + ' C' + [x + u * .35, y + 2, x + u * .1, y + 10, x + u * .4, y + 6] + ' S' + [x + u * .8, y - 4, x + u, y];
      var p = document.createElementNS(ns, 'path');
      p.setAttribute('d', d); p.setAttribute('pathLength', '1');
      if (go) p.style.animationDelay = (i * 600 - ago) + 'ms';
      svg.appendChild(p);
    });
    el.appendChild(svg);
  }
  // Redraws when the tab becomes visible or the screen width changes
  var watch = window.ResizeObserver ? new ResizeObserver(function (list) { list.forEach(function (e) { scribble(e.target); }); }) : null;
  function strike(el, done, mk) {
    if (!el) return;
    el.dataset.done = done ? '1' : '';
    el.dataset.at = fresh[mk] || 0;
    scribble(el);
    if (watch) watch.observe(el);
  }
  var orig = window.populateHomework;
  if (typeof orig !== 'function') return;
  function draw(s) {
    if (!s) return;
    var cards = document.querySelectorAll('#todayHWList .hw-card');
    (s.todayHomework || []).forEach(function (h, i) {
      var card = cards[i]; if (!card) return;
      var key = h.subject + '|||' + String(h.task).trim(), mk = currentStudentId + key;
      var done = mk in mine ? mine[mk] : (s.hwDone || []).indexOf(key) !== -1;
      var left = (until[mk] || 0) - Date.now();
      strike(card.querySelector('.htask'), done, mk);
      var chip = card.querySelector('.status-chip'); if (chip) chip.style.display = 'none';
      var box = card.querySelector('.hwd');
      if (!box) { box = document.createElement('div'); box.className = 'hwd'; box.style.marginTop = '10px'; card.querySelector('.hw-info').appendChild(box); }
      if (!done) box.innerHTML = '<button type="button" style="background:#C8FF00">I have done this H.W</button>';
      else if (left > 0) {
        box.innerHTML = '<p>Noted!</p><button type="button"><svg width="18" height="18" viewBox="0 0 36 36" transform="rotate(-90)"><circle cx="18" cy="18" r="15.9" pathLength="100" style="animation-delay:-' + (5000 - left) + 'ms"/></svg>Undo</button>';
        setTimeout(function () { draw(currentStudent); }, left + 50);
      } else box.innerHTML = '<p>Noted! Bring this homework tomorrow to TTC.</p><button type="button">Undo</button>';
      box.querySelector('button').onclick = function () { save(key, !done, this); };
    });
  }
  function save(key, done, el) {
    var id = currentStudentId, mk = id + key;
    if (done && typeof confetti === 'function') {
      var r = el.getBoundingClientRect();
      confetti({ particleCount: 90, spread: 70, startVelocity: 32, disableForReducedMotion: true, origin: { x: (r.left + r.width / 2) / innerWidth, y: (r.top + r.height / 2) / innerHeight } });
    }
    fresh[mk] = done ? Date.now() : 0;
    mine[mk] = done; until[mk] = done ? Date.now() + 5000 : 0; draw(currentStudent);
    window.ttcToast(function () {
      mine[mk] = done; draw(currentStudent);
      return fetch(WEB_APP_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify([{ type: 'HW_DONE', studentId: id, key: key, done: done }]) })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (j.status !== 'success') throw 0; })
        .catch(function (e) { mine[mk] = !done; until[mk] = 0; draw(currentStudent); throw e; });
    });
  }
  window.populateHomework = function (s) { orig(s); draw(s); };
  if (currentStudent) window.populateHomework(currentStudent);
})();
