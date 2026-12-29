// ===== ttc-push.js =====
try {
window.__ttcIc=window.__ttcIc||function(n){var P={lock:'<rect fill="currentColor" fill-opacity=".2" x="4.5" y="10.5" width="15" height="10.5" rx="3"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',pencil:'<path fill="currentColor" fill-opacity=".2" d="M16 3l5 5L8 21H3v-5z"/><path d="M13.5 5.5l5 5"/>',book:'<path fill="currentColor" fill-opacity=".2" d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M8 7h8M8 11h5M4 21.5h16"/>',info:'<circle fill="currentColor" fill-opacity=".2" cx="12" cy="12" r="9.5"/><path d="M12 11v5M12 7.500v.1"/>',check:'<circle fill="currentColor" fill-opacity=".2" cx="12" cy="12" r="9.5"/><path d="M7.500 12.500l3 3 6-6.500"/>',clock:'<circle fill="currentColor" fill-opacity=".2" cx="12" cy="12" r="9.5"/><path d="M12 7v5l3 2"/>',bell:'<path fill="currentColor" fill-opacity=".2" d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>'};return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">'+(P[n]||'')+'</svg>';};
/* ═══════════════════════════════════════════════════════════
   TTC Parent Dashboard — Web Push (Firebase Cloud Messaging)  v2
   Self-contained add-on. Loaded with ONE line in index.html.
   ═══════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  var FIREBASE_CONFIG = {
    apiKey:            'AIzaSyDno6o5euRzvnnOSHDPZg1QuFcDpYT-ZtA',
    authDomain:        'ttc-pd.firebaseapp.com',
    projectId:         'ttc-pd',
    storageBucket:     'ttc-pd.firebasestorage.app',
    messagingSenderId: '332737800913',
    appId:             '1:332737800913:web:14b34abe7b5b587fd373f0'
  };
  var VAPID_KEY = 'BLul7LkSpsHkMHJFLGI_g_TsVX2Co_zWC1gLPPjpFLyHoOC0q_LSjp1wjBOOiMAnUTfszNImomL7GQq4hLiQkWs';

  var FB_CDN = 'https://www.gstatic.com/firebasejs/10.12.2/';
  var TABS = ['home', 'homework', 'progress', 'tests', 'syllabus', 'reviews'];

  var configured = FIREBASE_CONFIG.apiKey.indexOf('PASTE') !== 0 && VAPID_KEY.indexOf('PASTE') !== 0;
  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
  var isStandalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  var supported = ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);

  var state = 'off';          // off | busy | on   (no "turn off" option anywhere — that's done in phone settings)
  var pendingTab = null;
  var sdkPromise = null;
  var testBusy = false;
  var helpTimer = null;

  function perm() { return ('Notification' in window) ? Notification.permission : 'denied'; }
  function key(id) { return 'ttc_push_' + id; }

  // ── Firebase SDK is loaded lazily, only when needed ──
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = src; s.onload = res;
      s.onerror = function () { rej(new Error('Could not load ' + src)); };
      document.head.appendChild(s);
    });
  }
  function getMessaging() {
    if (!sdkPromise) {
      sdkPromise = loadScript(FB_CDN + 'firebase-app-compat.js')
        .then(function () { return loadScript(FB_CDN + 'firebase-messaging-compat.js'); })
        .then(function () {
          if (!firebase.apps.length) firebase.initializeApp(FIREBASE_CONFIG);
          return firebase.messaging();
        });
      sdkPromise.catch(function () { sdkPromise = null; });
    }
    return sdkPromise;
  }
  // ONE token request at a time (two parallel getToken calls can create a second, orphaned token)
  var tokenInflight = null;
  function getFcmToken() {
    if (!tokenInflight) {
      tokenInflight = (async function () {
        var reg = await navigator.serviceWorker.ready;       // re-uses your existing sw.js
        var m = await getMessaging();
        return m.getToken({ vapidKey: VAPID_KEY, serviceWorkerRegistration: reg });
      })();
      var clear = function () { tokenInflight = null; };
      tokenInflight.then(clear, clear);
    }
    return tokenInflight;
  }
  async function post(arr) {
    var r = await fetch(WEB_APP_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(arr)
    });
    return r.json();
  }
  async function register(studentId, token, quiet) {     // → 'ok' | 'dead' | 'fail'
    var j = await post([{ type: 'REGISTER_TOKEN', studentId: studentId, token: token, quiet: !!quiet, ua: navigator.userAgent.slice(0, 120) }]);
    return j.status === 'success' ? 'ok' : (j.status === 'dead' ? 'dead' : 'fail');
  }
  // Firebase can keep handing back a stale token → throw it away and get a brand-new one
  async function freshToken() {
    var m = await getMessaging();
    try { await m.deleteToken(); } catch (e) { console.log('[ttc-push] deleteToken', e); }
    return getFcmToken();
  }
  // Registers; if the server says the token is dead, self-heals ONCE. Returns the working token, or null.
  async function registerHealing(studentId, token) {
    var r = await register(studentId, token);
    if (r === 'ok') return token;
    if (r === 'dead') {
      var fresh = await freshToken();
      if (await register(studentId, fresh) === 'ok') {
        await moveOthers(studentId, fresh);
        return fresh;
      }
    }
    return null;
  }
  // The old token is dead for EVERY student on this phone → move them all to the new token
  async function moveOthers(exceptId, token) {
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf('ttc_push_') === 0 && k.slice(9) !== exceptId) {
        try { if (await register(k.slice(9), token, true) === 'ok') localStorage.setItem(k, token); } catch (e) {}
      }
    }
  }

  // ── UI ──
  var HELP_TEXT = "Didn't get it? Open phone Settings → Apps → Chrome (or TTC PD) → Notifications → Allow, and switch off Battery Saver for it. Then tap “Send a test” again.";
  var BLOCKED_TEXT = 'Notifications are blocked on this phone.\n\nTo fix:\n1. Open phone Settings → Apps → Chrome (or TTC PD)\n2. Tap Notifications → Allow\n3. Come back here and tap “Enable notifications” again.';

  function setHint(msg) { var h = document.getElementById('ttcBellHint'); if (h) h.textContent = msg || ''; }

  function paint() {
    var w = document.getElementById('ttcBellWelcome');
    var t = document.getElementById('ttcTestBtn');
    var h = document.getElementById('ttcBellHdr');
    var dot = document.getElementById('ttcBellDot');
    if (w) {
      w.innerHTML = state === 'on' ? window.__ttcIc('check') + ' Notifications enabled' : (state === 'busy' ? window.__ttcIc('clock') + ' Please wait…' : window.__ttcIc('bell') + ' Enable notifications');
      w.style.background = state === 'on' ? 'var(--teal)' : 'var(--yellow)';
      w.style.cursor = state === 'on' ? 'default' : 'pointer';
    }
    if (t) t.style.display = state === 'on' ? 'inline-block' : 'none';
    if (h) h.title = state === 'on' ? 'Send a test notification' : 'Enable notifications';
    if (dot) dot.style.display = state === 'on' ? 'none' : 'block';   // red dot = "action needed"
    if (state !== 'on') setHint('');
  }

  function inject() {
    if (!configured) { console.warn('[ttc-push] Fill FIREBASE_CONFIG and VAPID_KEY in ttc-push.js'); return; }
    if (!supported && !isIOS) return;                       // in-app browsers etc. → no button

    var inner = document.querySelector('#welcomeScreen .welcome-inner');
    if (inner && !document.getElementById('ttcBellWelcome')) {
      var wrap = document.createElement('div');
      wrap.style.cssText = 'margin-top:18px;text-align:center;position:relative;z-index:99;max-width:320px;margin-left:auto;margin-right:auto';
      var b = document.createElement('button');
      b.id = 'ttcBellWelcome'; b.type = 'button';
      b.style.cssText = "padding:11px 22px;font-family:'Fredoka One',cursive;font-size:15px;background:var(--yellow);color:var(--dark);border:3px solid var(--dark);border-radius:50px;box-shadow:4px 4px 0 var(--dark);cursor:pointer";
      b.onclick = function () { if (state === 'off') enable(); };
      var t = document.createElement('button');
      t.id = 'ttcTestBtn'; t.type = 'button'; t.textContent = 'Send a test notification';
      t.style.cssText = "display:none;margin-top:10px;background:none;border:none;color:var(--dark);font-family:'DM Sans',sans-serif;font-size:13px;font-weight:700;text-decoration:underline;cursor:pointer";
      t.onclick = sendTest;
      var hint = document.createElement('div');
      hint.id = 'ttcBellHint';
      hint.style.cssText = "margin-top:8px;font-family:'DM Sans',sans-serif;font-size:12px;font-weight:600;color:var(--dark);line-height:1.4";
      wrap.appendChild(b); wrap.appendChild(document.createElement('br')); wrap.appendChild(t); wrap.appendChild(hint);
      inner.appendChild(wrap);
    }
    var logoutBtn = document.querySelector('.dash-header .logout-btn');
    if (logoutBtn && !document.getElementById('ttcBellHdr')) {
      var hb = document.createElement('button');
      hb.id = 'ttcBellHdr'; hb.type = 'button'; hb.className = 'logout-btn'; hb.style.marginLeft = '0'; hb.style.position = 'relative';
      hb.innerHTML = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg><span id="ttcBellDot" style="position:absolute;top:-4px;right:-4px;width:10px;height:10px;border-radius:50%;background:var(--rust);border:2px solid var(--white)"></span>';
      hb.onclick = function () {
        if (state === 'on') { sendTest().then(function () { var h = document.getElementById('ttcBellHint'); alert((h && h.textContent) || 'Test sent!'); }); }
        else enable();
      };
      logoutBtn.parentNode.insertBefore(hb, logoutBtn);
    }
    paint();
  }

  // ── Enable (must come from a tap) ──
  async function enable() {
    if (!window.currentStudentId || state === 'busy') return;
    var id = window.currentStudentId;

    if (isIOS && !isStandalone) {
      alert('To get alerts on iPhone:\n1. Tap the Share button in Safari\n2. Choose "Add to Home Screen"\n3. Open TTC from your Home Screen and tap the bell again.');
      return;
    }
    if (!supported) { alert('This browser does not support notifications. Please open this page in Chrome.'); return; }
    if (perm() === 'denied') { alert(BLOCKED_TEXT); return; }

    state = 'busy'; paint();
    try {
      var p = await Notification.requestPermission();
      if (p !== 'granted') { state = 'off'; paint(); if (p === 'denied') alert(BLOCKED_TEXT); return; }
      var token = await getFcmToken();
      var good = await registerHealing(id, token);
      if (good) {
        localStorage.setItem(key(id), good); state = 'on'; paint();
        setHint('Done! A welcome notification is on its way.');
        scheduleHelp();
        return;
      }
      state = 'off'; alert('Could not save. Please check your internet and try again.');
    } catch (e) {
      console.log('[ttc-push]', e); state = 'off';
      var why = (e && (e.code || e.message)) ? ' [' + String(e.code || e.message).slice(0, 90) + ']' : '';
      alert('Could not enable notifications' + why + '\n\nPlease open this app in Chrome, update Chrome, and try again. If it still fails, send this message to TTC.');
    }
    paint();
  }

  function scheduleHelp() {
    clearTimeout(helpTimer);
    helpTimer = setTimeout(function () { if (state === 'on') setHint(HELP_TEXT); }, 9000);
  }

  // ── "Send a test" → server sends the Hurray notification to THIS phone ──
  async function sendTest() {
    var id = window.currentStudentId; if (!id || testBusy) return;
    testBusy = true; setHint('Sending test…');
    try {
      var token = await getFcmToken();
      var r = await post([{ type: 'TEST_PUSH', studentId: id, token: token }]);
      if (r.status === 'success') { setHint('Test sent! Check your notifications.'); scheduleHelp(); }
      else if (r.status === 'wait') setHint('Please wait a few seconds, then try again.');
      else if (r.status === 'unregistered') {            // server lost this phone → silently sign it up again
        var good = await registerHealing(id, token);
        if (good) { localStorage.setItem(key(id), good); setHint('Re-enabled! A notification should arrive now.'); scheduleHelp(); }
        else setHint('This phone is not receiving notifications. In phone Settings → Apps → Chrome → Notifications, tap Allow, then tap “Enable notifications” again.');
      } else setHint('Could not send right now. Please try again in a minute.');
    } catch (e) { console.log('[ttc-push] test', e); setHint('Could not send. Check your internet and try again.'); }
    testBusy = false;
  }

  // ── After login: if permission is already granted, silently (re)register for THIS student ──
  async function syncAfterLogin() {
    var id = window.currentStudentId; if (!id) return;
    state = (localStorage.getItem(key(id)) && perm() === 'granted') ? 'on' : 'off'; paint();
    if (!configured || !supported || perm() !== 'granted') return;
    try {
      var token = await getFcmToken();
      var good = await registerHealing(id, token);       // runs at every login → also quietly repairs lost/dead registrations
      if (good) localStorage.setItem(key(id), good); else localStorage.removeItem(key(id));
      state = localStorage.getItem(key(id)) ? 'on' : 'off'; paint();
    } catch (e) { console.log('[ttc-push] sync', e); }
  }

  // ── Notification tap → open the right tab ──
  function openTab(t) { if (TABS.indexOf(t) !== -1 && typeof goToTab === 'function') goToTab(t); }
  function routeTab(t) {
    var dash = document.getElementById('dashboard');
    if (dash && dash.classList.contains('active')) openTab(t); else pendingTab = t;
  }
  var m = /tab=(\w+)/.exec(location.hash || '');
  if (m) { pendingTab = m[1]; try { history.replaceState(null, '', location.pathname + location.search); } catch (e) {} }
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', function (e) {
      if (e.data && e.data.type === 'ttc-open-tab') routeTab(e.data.tab);
    });
  }

  // ── Hook into existing functions WITHOUT editing them ──
  var _login = window.loginStudent;
  if (typeof _login === 'function') {
    window.loginStudent = async function () {
      var r = await _login.apply(this, arguments);
      if (window.currentStudentId) syncAfterLogin();
      return r;
    };
  }
  var _open = window.openDashboard;
  if (typeof _open === 'function') {
    window.openDashboard = function () {
      _open.apply(this, arguments);
      if (pendingTab) { var t = pendingTab; pendingTab = null; setTimeout(function () { openTab(t); }, 200); }
    };
  }

  // ── Heartbeat: every time the app opens / returns to the screen, quietly re-register every student on this phone.
  //    A row that was ever lost on the server simply comes back — no login, no tap, nothing for the parent to do. ──
  async function syncIds(ids, token) {
    var dead = false;
    for (var j = 0; j < ids.length; j++) {
      var r = await register(ids[j], token, true);
      if (r === 'ok') localStorage.setItem(key(ids[j]), token);
      else if (r === 'dead') dead = true;
    }
    return dead;
  }
  var lastSync = 0;
  async function silentSync() {
    if (!configured || !supported || perm() !== 'granted') return;
    if (Date.now() - lastSync < 10 * 60 * 1000) return;        // at most once per 10 minutes
    lastSync = Date.now();
    var ids = [];
    for (var i = 0; i < localStorage.length; i++) {
      var k = localStorage.key(i);
      if (k && k.indexOf('ttc_push_') === 0) ids.push(k.slice(9));
    }
    if (!ids.length) return;
    try {
      var token = await getFcmToken();
      if (await syncIds(ids, token)) {                          // server says this token is known-dead → fetch a fresh one (once)
        token = await freshToken();
        await syncIds(ids, token);
      }
    } catch (e) { console.log('[ttc-push] heartbeat', e); }
  }
  setTimeout(silentSync, 3000);                                  // when the app opens
  document.addEventListener('visibilitychange', function () {   // and whenever it comes back to the screen
    if (document.visibilityState === 'visible') silentSync();
  });

  inject();
})();

} catch (e) { console.error(e); }

// ===== ttc-kit.js =====
try {
/* Island toast, bottom-sheet confirm, sliding segments, auto login */
(function () {
  var st = document.createElement('style');
  st.textContent = `#isl{position:fixed;left:50%;top:calc(env(safe-area-inset-top,0px) + 10px);z-index:20000;display:flex;align-items:center;gap:10px;height:48px;width:48px;padding:0 14px;overflow:hidden;white-space:nowrap;background:#0B0B0F;color:#fff;border-radius:30px;font:700 13px 'DM Sans',sans-serif;box-shadow:0 12px 32px rgba(0,0,0,.28);transform:translate(-50%,-90px);opacity:0;transition:transform .55s cubic-bezier(.34,1.4,.64,1),width .5s cubic-bezier(.34,1.3,.64,1),opacity .3s}
#isl.on{transform:translate(-50%,0);opacity:1}#isl svg{width:20px;height:20px;flex:none;fill:none;stroke:#fff;stroke-width:2.6;stroke-linecap:round}#isl.spin svg{animation:isR .8s linear infinite}#isl.ok svg{stroke:#34D399}#isl.bad svg{stroke:#FB7185}#isl.ok path,#isl.bad path{stroke-dasharray:60;animation:isD .5s ease-out}
#isl .ring{display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;margin-left:5px;border-radius:50%;border:2px solid #34D399;font-size:11px}#isl button{margin-left:6px;border:0;border-radius:20px;background:#2A2A32;color:#fff;font:700 12px 'DM Sans',sans-serif;padding:8px 12px}@keyframes isR{to{transform:rotate(360deg)}}@keyframes isD{from{stroke-dashoffset:60}}
.veil{position:fixed;inset:0;z-index:15000;background:rgba(15,23,42,.55);backdrop-filter:blur(8px);display:flex;align-items:flex-end;justify-content:center;animation:vF .25s}.sheet{width:100%;max-width:440px;background:#fff;color:#0F172A;border-radius:28px 28px 0 0;padding:24px 22px calc(22px + env(safe-area-inset-bottom,0px));font-family:'DM Sans',sans-serif;text-align:center;animation:vU .45s cubic-bezier(.34,1.3,.64,1)}.sheet h3{font-size:19px;margin:0 0 8px}.sheet p{font-size:14px;color:#64748B;white-space:pre-line;margin:0 0 18px}.sheet .row{display:flex;gap:10px}
.kb{flex:1;min-height:50px;border:0;border-radius:16px;background:#F1F5F9;color:#0F172A;font:800 14px 'DM Sans',sans-serif;cursor:pointer;transition:transform .2s}.kb:active{transform:scale(.96)}.kb.go{background:#0F172A;color:#fff}@keyframes vF{from{opacity:0}}@keyframes vU{from{transform:translateY(100%)}}
.sg-l{display:flex;justify-content:space-between;font-size:12px;font-weight:800;color:#334155;margin:12px 0 6px}.sg-l small{font-weight:600;color:#94A3B8}.sg{position:relative;display:grid;grid-auto-flow:column;grid-auto-columns:1fr;background:#F1F5F9;border-radius:18px;padding:4px}.sg i{position:absolute;top:4px;bottom:4px;left:4px;width:calc((100% - 8px)/var(--n));transform:translateX(calc(var(--i)*100%));border-radius:14px;background:var(--c);box-shadow:0 8px 18px -4px var(--c);transition:transform .45s cubic-bezier(.34,1.56,.64,1),background .3s,box-shadow .3s}.sg.none i{opacity:0}.sg button{position:relative;min-height:44px;border:0;background:none;color:#64748B;font:700 13px 'DM Sans',sans-serif;transition:color .3s}.sg button.on{color:#fff}.sg button:disabled{cursor:default}`;
  document.head.appendChild(st);
  var isl = document.createElement('div'); isl.id = 'isl'; isl.setAttribute('role', 'status'); document.body.appendChild(isl);
  var ICON = { spin: 'M12 3a9 9 0 1 1-9 9', ok: 'M4 12.5l5 5L20 6.5', bad: 'M12 5v9M12 19h.01' }, timer;
  window.ttcIsland = function (msg, kind, retry) {
    clearTimeout(timer);
    isl.innerHTML = '<svg viewBox="0 0 24 24"><path d="' + ICON[kind] + '"/></svg><span></span>';
    isl.querySelector('span').textContent = msg;
    if (retry) { var b = document.createElement('button'); b.textContent = 'Retry'; b.onclick = retry; isl.appendChild(b); }
    isl.className = 'on ' + kind;
    isl.style.width = 'auto'; var w = Math.min(isl.scrollWidth + 2, innerWidth - 24); isl.style.width = '48px'; void isl.offsetWidth; isl.style.width = w + 'px';
    if (kind !== 'spin') timer = setTimeout(window.ttcIslandHide, kind === 'ok' ? 1800 : 5000);
  };
  window.ttcIslandHide = function () { isl.className = ''; };
  var queue = Promise.resolve(), seq = 0;
  window.ttcUndo = function (msg, fn) {
    var left = 5; window.ttcIsland(msg, 'ok', fn);
    var b = isl.querySelector('button'); if (!b) return;
    var label = function () { b.innerHTML = 'Undo <span class="ring">' + left + '</span>'; };
    label(); b.onclick = function () { clearInterval(tick); window.ttcIslandHide(); fn(); };
    clearTimeout(timer); timer = setTimeout(window.ttcIslandHide, 5000);
    var tick = setInterval(function () { left--; if (left < 1 || !b.isConnected) return clearInterval(tick); label(); }, 1000);
  };
  window.ttcToast = function (task, opt) {
    opt = opt || {};
    var n = ++seq, i = 0, steps = opt.steps || ['Packing it up', 'Sending to TTC', 'Double checking'], start = Date.now();
    window.ttcIsland(steps[0], 'spin');
    var walk = setInterval(function () { if (n !== seq || i >= steps.length - 1) return clearInterval(walk); window.ttcIsland(steps[++i], 'spin'); }, 550);
    var saved = queue = queue.then(task).then(function () { return { ok: 1 }; }, function (e) { return { e: e || {} }; });
    return saved.then(function (r) {
      return new Promise(function (res) { setTimeout(res, r.e ? 0 : Math.max(0, 550 * steps.length - (Date.now() - start))); }).then(function () {
        clearInterval(walk);
        if (r.e) window.ttcIsland(r.e.msg || 'Not saved. Check internet.', 'bad', r.e.final ? null : function () { window.ttcToast(task, opt); });
        else if (n === seq) { if (opt.done) opt.done(); else window.ttcIsland('Saved', 'ok'); }
        return !r.e;
      });
    });
  };
  window.alert = function (m) {
    m = String(m);
    if (m.length < 60 && m.indexOf('\n') === -1) return window.ttcIsland(m, /not|wrong|select|could|error|first|fail/i.test(m) ? 'bad' : 'ok');
    window.ttcAsk('Please note', m, true);
  };
  window.ttcAsk = function (title, text, one) {
    return new Promise(function (res) {
      var v = document.createElement('div'); v.className = 'veil';
      v.innerHTML = '<div class="sheet"><h3></h3><p></p><div class="row"><button class="kb">Cancel</button><button class="kb go">Yes, continue</button></div></div>';
      v.querySelector('h3').textContent = title; v.querySelector('p').textContent = text || '';
      v.querySelectorAll('button').forEach(function (b, i) { b.onclick = function () { v.remove(); res(i === 1); }; });
      if (one) { v.querySelector('.kb').remove(); v.querySelector('.go').textContent = 'OK'; v.querySelector('.go').onclick = function () { v.remove(); res(true); }; }
      document.body.appendChild(v);
    });
  };
  // Parent app: remember the TTC ID until Logout is pressed
  if (document.getElementById('studentIdInput')) window.addEventListener('load', function () {
    var login = window.loginStudent, out = window.logout;
    window.loginStudent = async function () { await login.apply(this, arguments); if (currentStudentId) localStorage.setItem('ttc_id', currentStudentId); };
    window.logout = function () { localStorage.removeItem('ttc_id'); out(); };
    var id = localStorage.getItem('ttc_id');
    if (id) { document.getElementById('studentIdInput').value = id; window.loginStudent().then(function () { if (currentStudentId) window.openDashboard(); document.documentElement.classList.remove('ttc-auto'); }); }
  });
})();

} catch (e) { console.error(e); }

// ===== ttc-syllabus.js =====
try {
window.__ttcIc=window.__ttcIc||function(n){var P={lock:'<rect fill="currentColor" fill-opacity=".2" x="4.5" y="10.5" width="15" height="10.5" rx="3"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',pencil:'<path fill="currentColor" fill-opacity=".2" d="M16 3l5 5L8 21H3v-5z"/><path d="M13.5 5.5l5 5"/>',book:'<path fill="currentColor" fill-opacity=".2" d="M4 4.5A2.5 2.5 0 0 1 6.5 2H20v17H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M8 7h8M8 11h5M4 21.5h16"/>',info:'<circle fill="currentColor" fill-opacity=".2" cx="12" cy="12" r="9.5"/><path d="M12 11v5M12 7.500v.1"/>',check:'<circle fill="currentColor" fill-opacity=".2" cx="12" cy="12" r="9.5"/><path d="M7.500 12.500l3 3 6-6.500"/>',clock:'<circle fill="currentColor" fill-opacity=".2" cx="12" cy="12" r="9.5"/><path d="M12 7v5l3 2"/>',bell:'<path fill="currentColor" fill-opacity=".2" d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>'};return '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">'+(P[n]||'')+'</svg>';};
/* ═══════════════════════════════════════════════════════════
   TTC Parent Dashboard — Syllabus editing for parents / students   (v3 · master-panel look)
   Add subject · add chapters · set Completed / Ongoing / Upcoming · remove own chapter
   Self-contained add-on (replaces populateSyllabus). Loaded with ONE line in index.html.
   Rules (also enforced by the server):
     • a chapter a TEACHER marked Completed is locked (Upcoming and Ongoing can be changed)
     • you can remove only chapters you added yourself
   Also shows a small "TTC PD update" pop-up — at most 5 times per device, and never again once it was used.
   ═══════════════════════════════════════════════════════════ */
(function () {
  'use strict';
  if (typeof populateSyllabus !== 'function') return;     // wrong page → do nothing

  var inflight = 0, refreshTimer = null, pickKey = null, openNext = null;
  var NOTE_KEY = 'ttc_syl_notice_n', NOTE_MAX = 5, TIP_KEY = 'ttc_syl_tip_done';
  var noteShownThisLoad = false;
  var SUGGEST = ['Maths', 'Science', 'English', 'Hindi', 'Marathi', 'Social Science', 'EVS', 'Computer', 'GK'];

  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { } }

  // ── styles: same language as the Command Center (slate + white, 1px borders, soft cards, segmented control, rust button) ──
  var css = [
    '.sx{--b:#E2E8F0;--dk:#0F172A;--gr:#64748B;--lt:#F1F5F9;--of:#F8FAFC;--bl:#4361EE;--ru:#D94F2B;--gn:#10B981;--or:#FF6B35;font-family:"DM Sans",sans-serif}',
    '@keyframes sxFade{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}',
    // helper tip + add-subject button
    '.sx-tip{display:flex;gap:8px;align-items:flex-start;background:#EEF2FF;border:1px solid #C7D2FE;color:#3730A3;border-radius:12px;padding:10px 12px;font-size:12px;font-weight:700;line-height:1.4;margin-bottom:12px}',
    '.sx-add-subject{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;padding:13px;background:var(--of);color:var(--bl);border:2px dashed rgba(67,97,238,.4);border-radius:12px;font-family:inherit;font-size:14px;font-weight:800;cursor:pointer;margin-bottom:14px;transition:.15s}',
    '.sx-add-subject:active{background:#E0E7FF;border-color:var(--bl)}',
    // subject card interior
    '.sx .syl-body{padding:12px;background:var(--of)}',
    '.sx-prog{font-size:11px;font-weight:800;color:var(--gr);background:var(--lt);border:1px solid var(--b);padding:3px 8px;border-radius:50px;white-space:nowrap}',
    // chapter = a clean card
    '.sx .syl-chapter{display:block;padding:0;margin-bottom:8px;background:#fff;border:1px solid var(--b);border-radius:12px;box-shadow:0 2px 6px rgba(0,0,0,.02);font-size:14px;overflow:hidden;transition:.15s}',
    '.sx .syl-chapter:last-child{border-bottom:1px solid var(--b)}',
    '.sx .syl-chapter.open{border-color:#C7D2FE;box-shadow:0 0 0 2px rgba(67,97,238,.10)}',
    '.sx-row{display:flex;align-items:center;gap:10px;padding:12px;min-height:50px;cursor:pointer}',
    '.sx-row.locked{cursor:default}',
    '.sx-row:active{background:var(--of)}',
    '.sx .syl-chapter .chk{width:26px;height:26px;font-size:13px}',
    '.sx-main{flex:1;min-width:0}',
    '.sx-main .cname{flex:none;font-size:14px;font-weight:700;line-height:1.3;word-break:break-word}',
    '.sx-meta{font-size:10px;font-weight:800;margin-top:3px;color:var(--gr)}',
    '.sx-meta.me{color:var(--bl)}',
    '.sx-chev{color:var(--gr);font-size:12px;flex-shrink:0;width:12px;text-align:center}',
    '.sx-del{width:28px;height:28px;border-radius:10px;background:#FEE2E2;color:#EF4444;border:1.5px solid #FCA5A5;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:800;cursor:pointer;flex-shrink:0;padding:0}',
    // the 3-choice segmented control (same as the Command Center)
    '.sx-seg{display:flex;background:var(--lt);padding:4px;border-radius:10px;gap:4px;margin:0 12px 12px;animation:sxFade .18s ease}',
    '.sx-seg button{flex:1;border:none;background:transparent;padding:10px 0;border-radius:8px;font-family:inherit;font-size:13px;font-weight:700;color:var(--gr);cursor:pointer}',
    '.sx-seg button.on{background:#fff;box-shadow:0 2px 4px rgba(0,0,0,.06);color:var(--dk)}',
    '.sx-seg button.on.c{color:var(--gn)}',
    '.sx-seg button.on.o{color:var(--or)}',
    // inputs + buttons
    '.sx-in{width:100%;box-sizing:border-box;padding:12px 14px;font-family:inherit;font-size:14px;font-weight:600;border:1.5px solid var(--b);border-radius:12px;background:#fff;color:var(--dk);outline:none;transition:.15s}',
    '.sx-in:focus{border-color:var(--bl);box-shadow:0 0 0 3px rgba(67,97,238,.1)}',
    '.sx-in.bad{border-color:#EF4444;box-shadow:0 0 0 3px rgba(239,68,68,.1)}',
    '.sx-addch{display:flex;gap:8px;margin-top:12px}',
    '.sx-addch .sx-in{flex:1;width:auto}',
    '.sx-btn{background:var(--ru);color:#fff;border:none;border-radius:12px;padding:12px 18px;font-family:inherit;font-size:14px;font-weight:700;cursor:pointer;box-shadow:0 4px 12px rgba(217,79,43,.2);white-space:nowrap;transition:.15s}',
    '.sx-btn:active{transform:scale(.96)}',
    '.sx-sec{background:var(--lt);color:var(--dk);border:none;border-radius:12px;padding:12px 18px;font-family:inherit;font-size:14px;font-weight:700;cursor:pointer}',
    // pop-ups (add subject + update notice)
    '.sx-modal{display:none;position:fixed;inset:0;background:rgba(15,23,42,.6);z-index:10000;align-items:center;justify-content:center;-webkit-backdrop-filter:blur(2px);backdrop-filter:blur(2px);padding:20px}',
    '.sx-modal.show{display:flex}',
    '.sx-box{background:#fff;padding:22px;border-radius:20px;border:1px solid var(--b);width:100%;max-width:380px;max-height:88vh;overflow-y:auto;box-shadow:0 10px 30px rgba(0,0,0,.12);animation:sxFade .2s ease;color:var(--dk)}',
    '.sx-title{font-size:18px;font-weight:800;margin-bottom:16px}',
    '.sx-fld{margin-bottom:16px}',
    '.sx-lab{display:block;font-size:11px;font-weight:800;letter-spacing:.5px;text-transform:uppercase;color:var(--gr);margin-bottom:6px}',
    '.sx-chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}',
    '.sx-chip{padding:7px 12px;font-family:inherit;font-size:12px;font-weight:700;background:#fff;border:1px solid var(--b);border-radius:50px;color:var(--gr);cursor:pointer}',
    '.sx-chip:active{transform:scale(.96)}',
    '.sx-chip.on{background:var(--dk);color:#fff;border-color:var(--dk)}',
    '.sx-crow{display:flex;gap:8px;margin-bottom:8px}',
    '.sx-crow .sx-in{flex:1;width:auto}',
    '.sx-rm{width:46px;border-radius:12px;background:#FEE2E2;color:#EF4444;border:1.5px solid #FCA5A5;font-weight:800;cursor:pointer;flex-shrink:0}',
    '.sx-more{width:100%;background:var(--of);color:var(--bl);border:2px dashed rgba(67,97,238,.4);border-radius:12px;padding:11px;font-family:inherit;font-size:13px;font-weight:800;cursor:pointer}',
    '.sx-more:active{background:#E0E7FF;border-color:var(--bl)}',
    '.sx-actions{display:flex;gap:10px;margin-top:6px}',
    '.sx-actions .sx-sec{flex:1}',
    '.sx-actions .sx-btn{flex:1.4}',
    '.sx-err{color:#EF4444;font-size:12px;font-weight:700;margin-top:6px;min-height:14px}',
    '.sx-note{text-align:center}',
    '.sx-note-ic{width:56px;height:56px;border-radius:18px;background:#EEF2FF;display:flex;align-items:center;justify-content:center;font-size:28px;margin:0 auto 12px}',
    '.sx-note p{font-size:14px;font-weight:600;color:var(--gr);line-height:1.5;margin:0 0 18px}',
    // toast
    '#sylToast{position:fixed;left:50%;bottom:96px;transform:translateX(-50%);max-width:86%;background:#0F172A;color:#fff;font-family:"DM Sans",sans-serif;font-size:13px;font-weight:700;padding:11px 16px;border-radius:12px;z-index:10001;display:none;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.2)}'
  ].join('');
  css += '.sx-exam small{flex-basis:100%}.sx-exam{flex-wrap:wrap;display:flex;align-items:center;gap:8px;padding:0 12px 10px;font-size:12px;font-weight:800;color:var(--gr)}.sx-exam span{flex:1}.sx-exam button{min-width:58px;min-height:44px;border:1.5px solid var(--b);border-radius:30px;background:#fff;font:800 13px "DM Sans",sans-serif;color:var(--gr)}.sx-exam button.on{background:#C8FF00;border-color:#1B1B2F;color:#111118}';
  css += '.sx-bd{display:grid;grid-template-rows:0fr;transition:grid-template-rows .4s cubic-bezier(.22,1,.36,1)}.sx-bd>div{overflow:hidden}.sx .syl-chapter.open .sx-bd{grid-template-rows:1fr}.sx-in-bd{padding:0 12px 14px}.sx-chev{transition:transform .35s}.sx .syl-chapter.open .sx-chev{transform:rotate(180deg)}.sx .syl-chapter{border-radius:20px}';
  var st = document.createElement('style');
  st.textContent = css;
  document.head.appendChild(st);

  // ── tiny helpers ──
  function esc(x) {
    return String(x == null ? '' : x).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function clean(x) { return String(x == null ? '' : x).replace(/\s+/g, ' ').trim(); }
  var toastTimer = null;
  function toast(msg) {
    var t = document.getElementById('sylToast');
    if (!t) { t = document.createElement('div'); t.id = 'sylToast'; document.body.appendChild(t); }
    t.textContent = msg; t.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.style.display = 'none'; }, 2600);
  }
  function post(payload) {
    return fetch(WEB_APP_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify([payload])
    }).then(function (r) { return r.json(); });
  }

  // ── the "TTC PD update" pop-up: max 5 times per device, then never again (also stops once the feature is used) ──
  function noteCount() { return parseInt(lsGet(NOTE_KEY) || '0', 10) || 0; }
  function noteDone() { lsSet(NOTE_KEY, String(NOTE_MAX)); }
  var noticeEl = null;
  function showNotice() {
    if (!noticeEl) {
      noticeEl = document.createElement('div');
      noticeEl.className = 'sx sx-modal'; noticeEl.id = 'sxNotice';
      noticeEl.innerHTML =
        '<div class="sx-box sx-note">' +
          '<div class="sx-note-ic">' + window.__ttcIc('book') + '</div>' +
          '<div class="sx-title" style="margin-bottom:8px">TTC PD update</div>' +
          '<p>Now students can change, mark and add syllabus by themselves in the Syllabus section.</p>' +
          '<div class="sx-actions"><button type="button" class="sx-sec" data-sx="note-ok">Got it</button>' +
          '<button type="button" class="sx-btn" data-sx="note-go">Open Syllabus</button></div>' +
        '</div>';
      document.body.appendChild(noticeEl);
      noticeEl.addEventListener('click', function (e) {
        var b = e.target.closest ? e.target.closest('[data-sx]') : null;
        if (b && b.getAttribute('data-sx') === 'note-go') { noteDone(); noticeEl.classList.remove('show'); if (typeof goToTab === 'function') goToTab('syllabus'); }
        else if ((b && b.getAttribute('data-sx') === 'note-ok') || e.target === noticeEl) noticeEl.classList.remove('show');
      });
    }
    noticeEl.classList.add('show');
  }
  function maybeNotice() {
    if (noteShownThisLoad || noteCount() >= NOTE_MAX) return;
    if (document.visibilityState && document.visibilityState !== 'visible') return;
    noteShownThisLoad = true;                               // at most once per app opening…
    lsSet(NOTE_KEY, String(noteCount() + 1));               // …and at most 5 openings in total
    showNotice();
  }

  // ── local (instant) edits, mirrored on the server ──
  function sdata() {
    var s = currentStudent;
    if (!s) return null;
    if (!s.syllabus) s.syllabus = {};
    if (!s.sylMeta) s.sylMeta = {};
    return s;
  }
  function findSubject(s, name) {
    var low = String(name).toLowerCase();
    for (var k in s.syllabus) { if (s.syllabus.hasOwnProperty(k) && String(k).toLowerCase() === low) return k; }
    return null;
  }
  function drop(arr, v) { var i = arr.indexOf(v); if (i !== -1) arr.splice(i, 1); }

  // the parent's OWN completions must not light the red "new" dot
  function markSeen(subj, chap) {
    try {
      var cleanName = String(subj || 'General').replace(/</g, '&lt;').replace(/>/g, '&gt;').trim();
      var key = currentStudentId + '_syl_' + safeId(cleanName);
      var saved = [], raw = localStorage.getItem(key);
      if (raw) { var p = JSON.parse(raw); saved = Array.isArray(p) ? p : (p && Array.isArray(p.completed) ? p.completed : []); }
      if (saved.indexOf(chap) === -1) saved.push(chap);
      localStorage.setItem(key, JSON.stringify(saved));
    } catch (e) { }
  }
  function localSet(subj, chap, to) {
    var s = sdata(); var d = s && s.syllabus[subj]; if (!d) return;
    d.completed = d.completed || []; d.ongoing = d.ongoing || []; d.pending = d.pending || [];
    drop(d.completed, chap); drop(d.ongoing, chap); drop(d.pending, chap);
    (to === 'Completed' ? d.completed : (to === 'Ongoing' ? d.ongoing : d.pending)).push(chap);
    var m = (s.sylMeta[subj] = s.sylMeta[subj] || {});
    m[chap] = { p: 1, n: (m[chap] && m[chap].n) ? 1 : 0 };
    if (to === 'Completed') markSeen(subj, chap);
  }
  function localAdd(subjIn, chaps) {
    var s = sdata();
    var subj = findSubject(s, subjIn) || subjIn;
    if (!s.syllabus[subj]) s.syllabus[subj] = { completed: [], ongoing: [], pending: [] };
    var d = s.syllabus[subj]; d.completed = d.completed || []; d.ongoing = d.ongoing || []; d.pending = d.pending || [];
    var m = (s.sylMeta[subj] = s.sylMeta[subj] || {});
    chaps.forEach(function (c) {
      var exists = d.completed.concat(d.ongoing, d.pending).some(function (x) { return String(x).toLowerCase() === c.toLowerCase(); });
      if (exists) return;
      d.pending.push(c); m[c] = { p: 1, n: 1 };
    });
    return subj;
  }
  function localRemove(subj, chap) {
    var s = sdata(); var d = s && s.syllabus[subj]; if (!d) return;
    drop(d.completed || [], chap); drop(d.ongoing || [], chap); drop(d.pending || [], chap);
    if (s.sylMeta[subj]) delete s.sylMeta[subj][chap];
    if (!(d.completed || []).length && !(d.ongoing || []).length && !(d.pending || []).length) { delete s.syllabus[subj]; delete s.sylMeta[subj]; }
  }

  // ── rendering ──
  function render(s, force) {
    var container = document.getElementById('syllabusList');
    if (!container) return;
    container.classList.add('sx');
    if (!force) {                                           // the 30s auto-reload must never interrupt typing
      var a = document.activeElement;
      if (a && a.classList && a.classList.contains('syl-in')) return;
    }

    // remember what the parent was doing
    var open = {}, vals = {};
    Array.prototype.forEach.call(container.querySelectorAll('.syllabus-subject.open'), function (el) { open[el.getAttribute('data-name')] = 1; });
    Array.prototype.forEach.call(container.querySelectorAll('.syl-in'), function (el) { if (el.value) vals[el.getAttribute('data-s')] = el.value; });
    if (openNext) { open[openNext] = 1; openNext = null; }

    var html = '';
    if (!lsGet(TIP_KEY)) html += '<div class="sx-tip"><span>' + window.__ttcIc('info') + '</span><span>Tap a chapter to update Tuition, School and Exam.</span></div>';
    html += '<button type="button" class="sx-add-subject" id="sxAddBtn">＋ Add a subject</button>';

    var index = 0, any = false;
    var syl = (s && s.syllabus) || {};
    var meta = (s && s.sylMeta) || {};

    for (var subj in syl) {
      if (!syl.hasOwnProperty(subj)) continue;
      var data = syl[subj]; if (!data) continue;
      any = true;

      var cleanName = String(subj || 'General').replace(/</g, '&lt;').replace(/>/g, '&gt;').trim();
      var comp = data.completed || [], ongo = data.ongoing || [], pend = data.pending || [];

      // red "new completed chapter" dot — unchanged logic
      var sKey = 'syl_' + safeId(cleanName);
      var savedComp = [];
      try {
        var savedStr = localStorage.getItem(currentStudentId + '_' + sKey);
        if (savedStr) {
          var parsed = JSON.parse(savedStr);
          if (Array.isArray(parsed)) savedComp = parsed;
          else if (parsed && Array.isArray(parsed.completed)) savedComp = parsed.completed;
        }
      } catch (e) { }
      var isNew = false;
      for (var c = 0; c < comp.length; c++) { if (savedComp.indexOf(comp[c]) === -1) { isNew = true; break; } }

      var sm = meta[subj] || {};
      var total = comp.length + ongo.length + pend.length;
      var chapterRow = function (chapName, kind) {
        var m = sm[chapName] || { p: 0, n: 0 };
        var locked = (kind === 'done') && !m.p;              // only a teacher-confirmed Completed is locked
        var isOpen = (pickKey === subj + '\u0001' + chapName);
        var at = ' data-s="' + esc(subj) + '" data-c="' + esc(chapName) + '"';
        var chk, tag, nameCls;
        if (kind === 'done') {
          chk = '<div class="chk done">✓</div>'; nameCls = 'done';
          tag = '<div class="ctag done">Completed</div>';
        } else if (kind === 'ongoing') {
          chk = '<div class="chk" style="background:#FFF3E0; border-color:#FF6B35; color:#FF6B35;">↻</div>'; nameCls = '';
          tag = '<div class="ctag" style="background:#FFF3E0; color:#FF6B35; border: 1.5px solid #FF6B35;">Ongoing</div>';
        } else {
          chk = '<div class="chk pending">○</div>'; nameCls = 'pending';
          tag = '<div class="ctag pending">Upcoming</div>';
        }
        var metaLine = locked ? '<div class="sx-meta">' + window.__ttcIc('lock') + ' Marked by your teacher</div>' : (m.p ? '<div class="sx-meta me">' + window.__ttcIc('pencil') + ' Updated by you</div>' : '');
        var del = m.n ? '<button type="button" class="sx-del" data-act="del"' + at + ' title="Remove">✕</button>' : '';
        var seg = function (label, opts, cur, pre, off, note) {
          var i = opts.map(function (o) { return o[0]; }).indexOf(cur);
          return '<div class="sg-l">' + label + '<small>' + esc(note) + '</small></div><div class="sg' + (i < 0 ? ' none' : '') + '" style="--n:' + opts.length + ';--i:' + Math.max(i, 0) + ';--c:' + (opts[i] || opts[0])[2] + '">' + '<i></i>' +
            opts.map(function (o, k) { return '<button type="button" class="' + (k === i ? 'on' : '') + '"' + (off ? ' disabled' : '') + ' data-act="seg" data-p="' + pre + '" data-v="' + o[0] + '" data-k="' + k + '" data-col="' + o[2] + '"' + at + '>' + o[1] + '</button>'; }).join('') + '</div>';
        };
        var peers = function (pre) {
          var n = (s.peers || {})[pre + subj + '|||' + chapName];
          return n ? 'Classmates: ' + Object.keys(n).map(function (v) { return n[v] + ' ' + v; }).join(', ') : '';
        };
        var ek = subj + '|||' + chapName, fixed = (s.confirmed || {})[ek], A = '#F59E0B', B = '#2563EB', G = '#10B981';
        var h = '<div class="syl-chapter' + (isOpen ? ' open' : '') + '"><div class="sx-row" data-act="menu"' + at + '>' + chk +
          '<div class="sx-main"><div class="cname ' + nameCls + '">' + esc(chapName) + '</div>' + metaLine + '</div>' + del + tag + '<span class="sx-chev">▾</span></div><div class="sx-bd"><div><div class="sx-in-bd">';
        h += seg('Tuition', [['Pending', 'Upcoming', A], ['Ongoing', 'Ongoing', B], ['Completed', 'Completed', G]], kind === 'done' ? 'Completed' : (kind === 'ongoing' ? 'Ongoing' : 'Pending'), 'T', locked, locked ? 'Locked by teacher' : '');
        h += seg('School', [['Not started', 'Upcoming', A], ['Ongoing', 'Ongoing', B], ['Completed', 'Completed', G]], (s.exam || {})['S::' + ek], 'S::', false, peers('S::'));
        h += seg('Exam mein aayega?', [['Yes', 'Yes', G], ['No', 'No', '#F43F5E']], fixed || (s.exam || {})[ek], '', !!fixed, fixed ? 'Confirmed by Sir' : peers(''));
        return h + '</div></div></div></div>';
      };

      html += '<div class="syllabus-subject' + (open[subj] ? ' open' : '') + '" id="syl' + index + '" data-name="' + esc(subj) + '">';
      html += '<div class="syl-header" onclick="toggleSyllabus(' + index + ', \'' + sKey + '\', \'' + safeStrObj(comp) + '\')">';
      html += '<div class="syl-icon">' + window.__ttcIc('book') + '</div>';
      html += '<div class="syl-name" style="display:flex; align-items:center;">' + cleanName + '<div class="inner-dot ' + (isNew ? 'active' : '') + '" id="dot_' + sKey + '"></div></div>';
      html += '<span class="sx-prog">' + comp.length + '/' + total + '</span>';
      html += '<div class="syl-expand">▼</div></div><div class="syl-body">';
      comp.forEach(function (x) { html += chapterRow(x, 'done'); });
      ongo.forEach(function (x) { html += chapterRow(x, 'ongoing'); });
      pend.forEach(function (x) { html += chapterRow(x, 'pending'); });
      html += '<div class="sx-addch"><input class="syl-in sx-in" type="text" data-s="' + esc(subj) + '" maxlength="80" placeholder="Add a chapter…" autocomplete="off">' +
              '<button type="button" class="sx-btn" data-act="addch" data-s="' + esc(subj) + '">Add</button></div>';
      html += '</div></div>';
      index++;
    }

    if (!any) html += '<p style="text-align:center; color:#64748B; font-weight:600; margin-top:18px;">No syllabus yet — tap “＋ Add a subject” to start.</p>';
    container.innerHTML = html;

    // put back what the parent was doing
    Array.prototype.forEach.call(container.querySelectorAll('.syl-in'), function (el) {
      var v = vals[el.getAttribute('data-s')]; if (v) el.value = v;
    });
    if (typeof reevaluateTabDots === 'function') reevaluateTabDots();
  }

  // the dashboard calls populateSyllabus(s) on every load / 30s refresh
  window.populateSyllabus = function (s) {
    if (inflight > 0) return;                                // don't overwrite an edit that is still being saved
    render(s, false);
  };

  // ── talking to the server ──
  function refresh() {
    if (!currentStudentId) return;
    fetch(WEB_APP_URL + '?id=' + encodeURIComponent(currentStudentId))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (j.status === 'ok' && j.data && j.data[currentStudentId]) {
          STUDENTS = j.data; currentStudent = j.data[currentStudentId];
          render(currentStudent, true);
        }
      }).catch(function () { });
  }
  function scheduleRefresh() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () { if (inflight === 0) refresh(); }, 700);
  }
  function explain(j) {
    if (j.status === 'locked') return 'Your teacher marked this Completed — only the teacher can change it.';
    if (j.status === 'toomany') return 'Too many changes. Please try again in a few minutes.';
    if (j.status === 'notfound') return 'This chapter changed. Refreshing…';
    return (j.message || 'Could not save');
  }
  function send(payload) {
    inflight++;
    noteDone(); lsSet(TIP_KEY, '1');                         // they found the feature → no more pop-ups / tips
    return window.ttcToast(function () {
      return post(payload).then(function (j) {
        if (j.status !== 'success') throw { msg: explain(j), final: j.status !== 'error' };
        scheduleRefresh();
      });
    }).then(function (ok) { inflight--; scheduleRefresh(); return ok; });
  }
  function doExam(key, v) {
    var s = sdata(), map = (s.exam = s.exam || {}), old = map[key];
    if (old === v) return;
    map[key] = v; render(s, true);
    send({ type: 'EXAM_MARK', studentId: currentStudentId, key: key, value: v }).then(function (ok) {
      if (!ok) { map[key] = old; render(currentStudent, true); }
    });
  }

  // ── actions ──
  function doSet(subj, chap, to) {
    localSet(subj, chap, to); render(currentStudent, true);
    send({ type: 'SYL_SET', studentId: currentStudentId, subject: subj, chapter: chap, status: to });
  }
  function doAddChapter(subj, input) {
    var v = clean(input.value).slice(0, 80);
    if (!v) return;
    input.value = '';
    localAdd(subj, [v]); render(currentStudent, true);
    send({ type: 'SYL_ADD', studentId: currentStudentId, subject: subj, chapters: [v] });
  }
  function doAddSubject(name, chaps) {
    var real = localAdd(name, chaps);
    openNext = real;
    render(currentStudent, true);
    send({ type: 'SYL_ADD', studentId: currentStudentId, subject: name, chapters: chaps });
  }
  async function doRemove(subj, chap) {
    if (!(await window.ttcAsk('Remove chapter?', chap))) return;
    localRemove(subj, chap); render(currentStudent, true);
    send({ type: 'SYL_REMOVE', studentId: currentStudentId, subject: subj, chapter: chap });
  }

  // ── "Add a subject" pop-up ──
  var modal = null;
  function rowsBox() { return document.getElementById('sxRows'); }
  function renumber() {
    var rows = rowsBox().children;
    Array.prototype.forEach.call(rows, function (r, i) {
      r.querySelector('input').placeholder = 'Chapter ' + (i + 1);
      r.querySelector('.sx-rm').style.display = rows.length > 1 ? '' : 'none';
    });
  }
  function addRow(value, after, focus) {
    var box = rowsBox();
    if (box.children.length >= 20) { toast('You can add up to 20 chapters at a time'); return null; }
    var div = document.createElement('div'); div.className = 'sx-crow';
    div.innerHTML = '<input class="sx-in sx-cin" type="text" maxlength="80" autocomplete="off"><button type="button" class="sx-rm" data-sx="rm" title="Remove">✕</button>';
    if (after && after.nextSibling) box.insertBefore(div, after.nextSibling); else box.appendChild(div);
    var inp = div.querySelector('input'); inp.value = value || '';
    renumber();
    if (focus) inp.focus();
    return inp;
  }
  function setErr(msg, el) {
    document.getElementById('sxErr').textContent = msg || '';
    document.getElementById('sxSubj').classList.remove('bad');
    Array.prototype.forEach.call(rowsBox().querySelectorAll('.sx-in'), function (i) { i.classList.remove('bad'); });
    if (el) { el.classList.add('bad'); el.focus(); }
  }
  function ensureModal() {
    if (modal) return modal;
    modal = document.createElement('div');
    modal.className = 'sx sx-modal'; modal.id = 'sxAddModal';
    modal.innerHTML =
      '<div class="sx-box">' +
        '<div class="sx-title">Add a subject</div>' +
        '<div class="sx-fld"><label class="sx-lab" for="sxSubj">Subject</label>' +
          '<input class="sx-in" id="sxSubj" type="text" maxlength="40" placeholder="e.g. Science" autocomplete="off">' +
          '<div class="sx-chips" id="sxChips"></div></div>' +
        '<div class="sx-fld"><label class="sx-lab">Chapters</label><div id="sxRows"></div>' +
          '<button type="button" class="sx-more" data-sx="more">＋ Add another chapter</button>' +
          '<div class="sx-err" id="sxErr"></div></div>' +
        '<div class="sx-actions"><button type="button" class="sx-sec" data-sx="cancel">Cancel</button>' +
          '<button type="button" class="sx-btn" data-sx="save">Add subject</button></div>' +
      '</div>';
    document.body.appendChild(modal);

    modal.addEventListener('click', function (e) {
      var t = e.target;
      if (t === modal) { closeModal(); return; }
      var b = t.closest ? t.closest('[data-sx]') : null; if (!b) return;
      var act = b.getAttribute('data-sx');
      if (act === 'cancel') closeModal();
      else if (act === 'more') addRow('', null, true);
      else if (act === 'rm') { var row = b.parentNode; if (rowsBox().children.length > 1) { row.parentNode.removeChild(row); renumber(); } }
      else if (act === 'chip') {
        document.getElementById('sxSubj').value = b.getAttribute('data-v'); setErr('');
        syncChips(); var first = rowsBox().querySelector('.sx-cin'); if (first) first.focus();
      }
      else if (act === 'save') saveSubject();
    });
    modal.addEventListener('input', function (e) { if (e.target.id === 'sxSubj') { syncChips(); } setErr(''); });
    modal.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      var t = e.target;
      if (t.id === 'sxSubj') { e.preventDefault(); var f = rowsBox().querySelector('.sx-cin'); if (f) f.focus(); }
      else if (t.classList && t.classList.contains('sx-cin')) { e.preventDefault(); if (clean(t.value)) addRow('', t.parentNode, true); }
    });
    modal.addEventListener('paste', function (e) {            // pasting a list (one chapter per line) fills several rows
      var t = e.target;
      if (!(t.classList && t.classList.contains('sx-cin'))) return;
      var txt = (e.clipboardData || window.clipboardData) ? (e.clipboardData || window.clipboardData).getData('text') : '';
      if (!/\r?\n/.test(txt)) return;
      var lines = txt.split(/\r?\n/).map(clean).filter(Boolean);
      if (!lines.length) return;
      e.preventDefault();
      t.value = lines[0].slice(0, 80);
      var prev = t.parentNode;
      for (var i = 1; i < lines.length; i++) { var inp = addRow(lines[i].slice(0, 80), prev, false); if (!inp) break; prev = inp.parentNode; }
    });
    return modal;
  }
  function syncChips() {
    var v = clean(document.getElementById('sxSubj').value).toLowerCase();
    Array.prototype.forEach.call(document.querySelectorAll('#sxChips .sx-chip'), function (c) {
      c.classList.toggle('on', c.getAttribute('data-v').toLowerCase() === v);
    });
  }
  function openAdd() {
    var s = sdata();
    ensureModal();
    noteDone();
    document.getElementById('sxSubj').value = '';
    rowsBox().innerHTML = '';
    addRow('', null, false);
    setErr('');
    var have = {}; for (var k in ((s && s.syllabus) || {})) have[String(k).toLowerCase()] = 1;
    document.getElementById('sxChips').innerHTML = SUGGEST.filter(function (n) { return !have[n.toLowerCase()]; }).map(function (n) {
      return '<button type="button" class="sx-chip" data-sx="chip" data-v="' + esc(n) + '">' + esc(n) + '</button>';
    }).join('');
    modal.classList.add('show');
    setTimeout(function () { var i = document.getElementById('sxSubj'); if (i) i.focus(); }, 60);
  }
  function closeModal() { if (modal) modal.classList.remove('show'); }
  function saveSubject() {
    var nameEl = document.getElementById('sxSubj');
    var name = clean(nameEl.value).slice(0, 40);
    var seen = {}, chaps = [];
    Array.prototype.forEach.call(rowsBox().querySelectorAll('.sx-cin'), function (i) {
      var v = clean(i.value).slice(0, 80);
      if (v && !seen[v.toLowerCase()]) { seen[v.toLowerCase()] = 1; chaps.push(v); }
    });
    if (!name) { setErr('Please write the subject name', nameEl); return; }
    if (!chaps.length) { setErr('Add at least one chapter', rowsBox().querySelector('.sx-cin')); return; }
    closeModal();
    doAddSubject(name, chaps);
  }

  // ── one click handler for everything inside the Syllabus tab ──
  document.addEventListener('click', function (e) {
    var t = e.target;
    if (!t || !t.closest || !t.closest('#syllabusList')) return;
    if (t.closest('#sxAddBtn')) { openAdd(); return; }
    var el = t.closest('[data-act]');
    if (!el) return;
    var act = el.getAttribute('data-act');
    var subj = el.getAttribute('data-s'), chap = el.getAttribute('data-c');
    if (act === 'menu') { var row = el.parentNode; pickKey = row.classList.toggle('open') ? subj + '\u0001' + chap : null; }
    else if (act === 'seg') {
      var sg = el.parentNode, v = el.getAttribute('data-v'), p = el.getAttribute('data-p');
      sg.classList.remove('none'); sg.style.setProperty('--i', el.getAttribute('data-k')); sg.style.setProperty('--c', el.getAttribute('data-col'));
      sg.querySelectorAll('button').forEach(function (b) { b.classList.toggle('on', b === el); });
      setTimeout(function () { if (p === 'T') doSet(subj, chap, v); else doExam(p + subj + '|||' + chap, v); }, 450);
    }
    else if (act === 'del') doRemove(subj, chap);
    else if (act === 'exam') doExam(el.getAttribute('data-p') + subj + '|||' + chap, el.getAttribute('data-v'));
    else if (act === 'addch') doAddChapter(subj, el.parentNode.querySelector('.syl-in'));
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' && e.target && e.target.classList && e.target.classList.contains('syl-in')) {
      e.preventDefault();
      doAddChapter(e.target.getAttribute('data-s'), e.target);
    }
    if (e.key === 'Escape') { closeModal(); if (noticeEl) noticeEl.classList.remove('show'); }
  });

  // show the update pop-up a moment after the dashboard opens (works together with the push add-on's own hook)
  var _open = window.openDashboard;
  if (typeof _open === 'function') {
    window.openDashboard = function () {
      var r = _open.apply(this, arguments);
      setTimeout(maybeNotice, 1400);
      return r;
    };
  }

  // if a student is already showing, draw the new version right away
  if (typeof currentStudent !== 'undefined' && currentStudent) render(currentStudent, true);
})();

} catch (e) { console.error(e); }

// ===== ttc-hwdone.js =====
try {
/* Save toast, swinging bell, "I have done this H.W" with undo */
(function () {
  var st = document.createElement('style');
  st.textContent = '#tToast{position:fixed;left:50%;bottom:110px;transform:translateX(-50%);display:none;align-items:center;gap:10px;width:max-content;max-width:90vw;min-height:52px;padding:8px 16px;background:#fff;color:#111118;border:2px solid #1B1B2F;border-radius:18px;box-shadow:0 4px 0 #1B1B2F;font:800 13px Nunito,sans-serif;z-index:10002}'
    + '#tToast i{width:18px;height:18px;border-radius:50%;border:3px solid #10B981;flex:none}#tToast.spin i{border-color:#CBD5E1;border-top-color:#1B1B2F;animation:tSpin .8s linear infinite}#tToast.bad i{border-color:#EF4444}'
    + '#tToast button{min-height:40px;padding:0 14px;border:0;border-radius:30px;background:#F1F5F9;font:800 13px Nunito,sans-serif;color:#111118}@keyframes tSpin{to{transform:rotate(360deg)}}'
    + '#ttcBellHdr svg{transform-origin:50% 10%}#ttcBellHdr.ring svg{animation:tRing 1.1s ease-out}#ttcBellHdr.ring svg path:last-child{transform-origin:12px 3px;animation:tRing 1.1s ease-out .08s}'
    + '@keyframes tRing{15%{transform:rotate(22deg)}30%{transform:rotate(-18deg)}45%{transform:rotate(12deg)}60%{transform:rotate(-8deg)}75%{transform:rotate(4deg)}}'
    + '@media (prefers-reduced-motion:reduce){#ttcBellHdr.ring svg,#ttcBellHdr.ring svg path:last-child{animation:none}}';
  document.head.appendChild(st);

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
  st.textContent += '.hwd{margin-top:10px}.un{position:relative;display:inline-flex;align-items:center;gap:10px;min-height:44px;padding:0 18px;border:1px solid #E4E4E7;border-radius:30px;background:#fff;color:#18181B;font:700 13px "DM Sans",sans-serif;box-shadow:0 2px 8px rgba(0,0,0,.06);animation:unIn .35s cubic-bezier(.23,1,.32,1)}.un s{width:1px;height:16px;background:#E4E4E7}.un svg{position:absolute;left:0;top:0;width:100%;height:100%;overflow:visible}.un rect{x:1px;y:1px;width:calc(100% - 2px);height:calc(100% - 2px);rx:21px;fill:none;stroke:#18181B;stroke-width:1.5;stroke-dasharray:1;animation:unD 5s linear forwards}@keyframes unD{to{stroke-dashoffset:1}}@keyframes unIn{from{opacity:0;transform:translateY(8px);filter:blur(2px)}}.hwd p{margin:0;font:800 13px "DM Sans",sans-serif;color:#047857;animation:unIn .35s}.hw-row .hwd{grid-column:1/-1;display:none;margin:0}.hw-row.open .hwd{display:block}.hw-row{cursor:pointer}.hw-row .hw-task:after{content:" ▾";color:#94A3B8}';
  function button(host, key, done, mk) {
    var box = host.querySelector('.hwd');
    if (!box) { box = document.createElement('div'); box.className = 'hwd'; host.appendChild(box); }
    var state = done ? 'd' : 'i';
    if (box.dataset.s === state) return;
    box.dataset.s = state;
    box.innerHTML = done ? '<p>Noted! Bring this homework tomorrow to TTC.</p>' : '';
    var b = box.querySelector('button');
    if (b) b.onclick = function (e) { e.stopPropagation(); save(key, !done, this); };
  }
  st.textContent += '.tick{flex:none;width:44px;height:44px;border-radius:15px;border:2.5px solid #1B1B2F;background:#fff;display:flex;align-items:center;justify-content:center;cursor:pointer;transition:background .25s,transform .25s cubic-bezier(.34,1.8,.64,1)}.tick:active{transform:scale(.85)}.tick svg{width:24px;height:24px;fill:none;stroke:#CBD5E1;stroke-width:3.2;stroke-linecap:round;stroke-linejoin:round}.tick.on{background:#10B981}.tick.on svg{stroke:#fff;stroke-dasharray:30;animation:tDraw .4s ease-out}@keyframes tDraw{from{stroke-dashoffset:30}}#homeTodayHW .hw-row{grid-template-columns:105px 1fr 44px!important;cursor:default}#homeTodayHW .hw-row .hwd{display:block}#homeTodayHW .hw-row .hwd:empty{display:none}#homeTodayHW .hw-task:after{content:none}';
  function tick(parent, first, key, done, mk) {
    var b = parent.querySelector(':scope>.tick');
    if (!b) { b = document.createElement('button'); b.type = 'button'; b.innerHTML = '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>'; parent.insertBefore(b, first); }
    var cls = done ? 'tick on' : 'tick';
    if (b.className !== cls) b.className = cls;
    b.setAttribute('aria-label', done ? 'Marked done' : 'Mark this homework done'); b.setAttribute('aria-pressed', done);
    b.onclick = function (e) { e.stopPropagation(); if (!done || (until[mk] || 0) > Date.now()) save(key, !done, this); };
  }
  var ac;
  function scratch(lines) {   // pencil scratching, one stroke for each line struck
    try {
      ac = ac || new (window.AudioContext || window.webkitAudioContext)(); ac.resume();
      var len = 0.6 * lines, buf = ac.createBuffer(1, ac.sampleRate * len, ac.sampleRate), d = buf.getChannelData(0);
      for (var i = 0; i < d.length; i++) { var t = i / ac.sampleRate % 0.6 / 0.6; d[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * t) * (0.55 + 0.45 * Math.sin(t * 38)); }
      var n = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
      n.buffer = buf; f.type = 'bandpass'; f.frequency.value = 3200; f.Q.value = 0.8; g.gain.value = 0.5;
      n.connect(f).connect(g).connect(ac.destination); n.start();
    } catch (e) {}
  }
  function draw(s) {
    if (!s) return;
    var cards = document.querySelectorAll('#todayHWList .hw-card'), rows = document.querySelectorAll('#homeTodayHW .hw-row');
    var pending = [];
    (s.todayHomework || []).forEach(function (h, i) {
      var key = h.subject + '|||' + String(h.task).trim(), mk = currentStudentId + key;
      var done = mk in mine ? mine[mk] : (s.hwDone || []).indexOf(key) !== -1;
      if (!done) pending.push(h.subject + ': ' + h.task);
      if (cards[i]) {
        var chip = cards[i].querySelector('.status-chip'); if (chip) chip.style.display = 'none';
        strike(cards[i].querySelector('.htask'), done, mk);
        button(cards[i].querySelector('.hw-info'), key, done, mk);
        var old = cards[i].querySelector('.hw-check'); if (old) old.style.display = 'none';
        tick(cards[i], cards[i].firstChild, key, done, mk);
      }
      if (rows[i]) {
        strike(rows[i].querySelector('.hw-task'), done, mk);
        button(rows[i], key, done, mk);
        tick(rows[i], rows[i].querySelector('.hwd'), key, done, mk);
      }
    });
    if (window.ttcBooks) window.ttcBooks(pending);
  }
  function save(key, done, el) {
    var id = currentStudentId, mk = id + key;
    if (done && typeof confetti === 'function') {
      var r = el.getBoundingClientRect();
      confetti({ particleCount: 90, spread: 70, startVelocity: 32, disableForReducedMotion: true, origin: { x: (r.left + r.width / 2) / innerWidth, y: (r.top + r.height / 2) / innerHeight } });
    }
    fresh[mk] = done ? Date.now() : 0;
    if (done) { var card = el.closest('.hw-card,.hw-row'), txt = card && card.querySelector('.htask,.hw-task'); var range = document.createRange(); if (txt) range.selectNodeContents(txt); scratch(txt ? Math.max(1, range.getClientRects().length) : 1); }
    mine[mk] = done; until[mk] = done ? Date.now() + 6600 : 0; draw(currentStudent);
    window.ttcToast(function () {
      mine[mk] = done; draw(currentStudent);
      return fetch(WEB_APP_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify([{ type: 'HW_DONE', studentId: id, key: key, done: done }]) })
        .then(function (r) { return r.json(); })
        .then(function (j) { if (j.status !== 'success') throw 0; })
        .catch(function (e) { mine[mk] = !done; until[mk] = 0; draw(currentStudent); throw e; });
    }, done ? { steps: ['Ticking it off', 'Telling Sir'], done: function () {
      until[mk] = Date.now() + 5000;
      window.ttcUndo('Noted! Bring it tomorrow', function () { if (currentStudentId === id) save(key, false, el); });
    } } : { steps: ['Removing the tick', 'Telling Sir'] });
  }
  var home = window.populateHome;
  window.populateHome = function (s) {
    var open = [].map.call(document.querySelectorAll('#homeTodayHW .hw-row'), function (r) { return r.classList.contains('open'); });
    home(s);
    document.querySelectorAll('#homeTodayHW .hw-row').forEach(function (r, i) { if (open[i]) r.classList.add('open'); });
    draw(s);
  };
  window.populateHomework = function (s) { orig(s); draw(s); };
  if (currentStudent) window.populateHomework(currentStudent);
})();

} catch (e) { console.error(e); }

// ===== ttc-chips.js =====
try {
/* Suggestion chips: shows names that already exist while typing (used by PD and Master Portal) */
(function () {
  var portal = !!document.getElementById('main-ui');
  var st = document.createElement('style');
  st.textContent = '.tchips{display:flex;flex-wrap:wrap;gap:6px;flex-basis:100%;width:100%;margin-top:8px}.tchips button{min-height:44px;padding:6px 14px;border:1px solid #CBD5E1;border-radius:30px;background:#fff;color:#0F172A;font:700 13px "DM Sans",sans-serif}';
  document.head.appendChild(st);
  var low = function (x) { return String(x || '').toLowerCase(); };
  var key = function (x) { return low(x).replace(/[\s.,:_-]/g, ''); };
  var box = document.createElement('div'); box.className = 'tchips';

  function students() {
    if (portal) return Object.keys(ALL_STUDENTS).map(function (i) { return ALL_STUDENTS[i]; });
    return currentStudent ? [currentStudent] : [];
  }
  function subjects() {
    var out = [];
    students().forEach(function (s) { out = out.concat(Object.keys(s.syllabus || {}), Object.keys(s.lib || {})); });
    return out;
  }
  function chapters(subj) {
    var out = [];
    students().forEach(function (s) {
      [s.syllabus, s.lib].forEach(function (map) {
        Object.keys(map || {}).forEach(function (k) {
          if (subj && key(k) !== key(subj)) return;
          var v = map[k];
          out = out.concat(Array.isArray(v) ? v : [].concat(v.completed || [], v.ongoing || [], v.pending || []));
        });
      });
    });
    return out;
  }
  function field(name) { return students().map(function (s) { return s[name]; }); }
  function source(el) {
    var id = el.id, c = el.classList;
    if (id === 'grSchool' || id === 'newStuSchool') return field('school');
    if (id === 'grSection' || id === 'newStuSection') return field('section');
    if (id === 'edClass' || id === 'newStuClass') return field('class');
    if (id === 'edBoard' || id === 'newStuBoard') return field('board');
    if (id === 'newSylSubj' || id === 'sxSubj' || c.contains('newHwSubj')) return subjects();
    if (id === 'newSylChap') return chapters(document.getElementById('newSylSubj').value);
    if (c.contains('syl-in')) return chapters(el.getAttribute('data-s'));
    if (c.contains('sx-cin')) return chapters(document.getElementById('sxSubj').value);
    return null;
  }
  function unique(list) {
    var seen = {};
    return list.filter(function (v) { var k = key(v); if (!k || seen[k]) return false; seen[k] = 1; return true; }).map(String).sort();
  }
  function show(e) {
    var el = e.target;
    if (!el || el.tagName !== 'INPUT') return;
    var list = source(el);
    if (!list) return;
    var typed = key(el.value);
    var found = unique(list).filter(function (v) { return key(v).indexOf(typed) !== -1 && v !== el.value; }).slice(0, 8);
    box.textContent = '';
    found.forEach(function (v) {
      var b = document.createElement('button'); b.type = 'button'; b.textContent = v;
      b.onpointerdown = function (ev) { ev.preventDefault(); };
      b.onclick = function (ev) { ev.preventDefault(); ev.stopPropagation(); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); };
      box.appendChild(b);
    });
    el.parentNode.style.flexWrap = 'wrap';
    el.parentNode.appendChild(box);
  }
  document.addEventListener('focusin', show);
  document.addEventListener('input', show);
  // Same name typed with different capitals, spaces or dots becomes the existing spelling
  document.addEventListener('focusout', function (e) {
    var el = e.target;
    var list = el && el.tagName === 'INPUT' && source(el);
    if (!list) return;
    var same = unique(list).filter(function (v) { return key(v) === key(el.value); })[0];
    if (same) el.value = same;
  });

  // School and section on the admission form
  var parent = portal && document.getElementById('newStuParent');
  if (parent) {
    var row = document.createElement('div');
    row.innerHTML = '<div class="fld"><label>School</label><input type="text" id="newStuSchool" autocomplete="off"></div><div class="fld"><label>Section</label><input type="text" id="newStuSection" autocomplete="off"></div>';
    parent.parentNode.parentNode.insertBefore(row, parent.parentNode);
    var fire = window.fireWebhook;
    window.fireWebhook = function (payload) {
      if (payload[0] && payload[0].type === 'ADD_STUDENT') {
        ['School', 'Section'].forEach(function (f) { var i = document.getElementById('newStu' + f); payload[0][f.toLowerCase()] = i.value.trim(); i.value = ''; });
      }
      return fire(payload);
    };
  }
})();

} catch (e) { console.error(e); }

// ===== living hero =====
try {
/* Living hero: replaces the header visually. The old header stays in the page (hidden), so names, bell and logout keep working */
(function () {
  var head = document.querySelector('#dashboard .dash-header');
  if (!head) return;
  var host = document.createElement('div'); head.after(host);
  var root = host.attachShadow({ mode: 'open' }), api, loaded = '', pick = { m: -1, w: '' }, live = '', books = [], shown = '';
  function who() { return String((currentStudent || {}).gender).toLowerCase() === 'girl' ? 'girl' : 'boy'; }
  function text() {
    if (!api) return;
    var s = currentStudent; if (!s) return;
    root.querySelector('h1').textContent = s.name;
    root.querySelector('.chips>span').textContent = s.class + ' · ' + s.board;
    root.querySelector('.id').textContent = currentStudentId;
    var dot = document.getElementById('ttcBellDot');
    root.querySelector('.dot').hidden = !dot || dot.style.display === 'none';
    if (books.join('\n') !== shown) { shown = books.join('\n'); api.books(books); }
  }
  function apply() {
    if (!api) return;
    api.set(pick.m, pick.w ? pick.w === 'rain' : live === 'rain', pick.w ? pick.w === 'snow' : live === 'snow');
    root.querySelector('.pick b').textContent = pick.w ? (pick.w === 'rain' ? 'Rain' : 'Snow') : ['Auto', 'Morning', 'Afternoon', 'Evening', 'Night'][pick.m + 1];
    root.querySelectorAll('.menu button').forEach(function (b) {
      var v = b.dataset.v;
      b.classList.toggle('on', v === 'auto' ? pick.m < 0 && !pick.w : v === 'boy' || v === 'girl' ? v === who() : v === pick.w || v === String(pick.m));
    });
  }
  function build(H) {
    root.innerHTML = '<style>' + H.css + '.demo{display:none!important}.hero{margin-bottom:6px}.idrow{display:flex;gap:6px;align-items:center}' +
      '.pick,.menu{background:linear-gradient(135deg,#ffffff40,#ffffff14);backdrop-filter:blur(18px) saturate(1.7);-webkit-backdrop-filter:blur(18px) saturate(1.7);border:1px solid #ffffff80;color:#fff}' +
      '.pick{min-height:30px;padding:0 10px;border-radius:20px;font:600 11px Fredoka,sans-serif}.menu{position:absolute;right:12px;top:10px;z-index:9;width:240px;display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:8px;border-radius:20px;background:#1c0f18a8;box-shadow:0 14px 34px #0008;animation:pop .25s cubic-bezier(.34,1.5,.64,1)}' +
      '.menu button{min-height:32px;border:0;border-radius:12px;background:#ffffff1f;color:#fff;font:600 12px Fredoka,sans-serif}.menu button.on{background:#fff;color:#2b1a24}.menu button[data-v=auto]{grid-column:1/-1}@keyframes pop{from{opacity:0;transform:scale(.9) translateY(6px)}}' +
      '.dot{position:absolute;top:0;right:0;width:8px;height:8px;border-radius:50%;background:#ff5a2a}nav button{position:relative}</style>' + H.html;
    api = H.run({ querySelector: function (q) { return root.querySelector(q); }, querySelectorAll: function (q) { return root.querySelectorAll(q); },
      createElement: function (t) { return document.createElement(t); }, addEventListener: document.addEventListener.bind(document), get hidden() { return document.hidden; } });
    var nav = root.querySelectorAll('nav button');
    nav[1].insertAdjacentHTML('beforeend', '<i class="dot" hidden></i>');
    nav[1].onclick = function () { var b = document.getElementById('ttcBellHdr'); if (b) b.click(); };
    nav[2].onclick = function () { window.logout(); };
    var id = root.querySelector('.id'), row = document.createElement('div'); row.className = 'idrow';
    id.before(row); row.innerHTML = '<button type="button" class="pick" aria-haspopup="true"><b></b> ▾</button>'; row.appendChild(id);
    var menu = document.createElement('div'); menu.className = 'menu'; menu.hidden = true;
    menu.innerHTML = [['auto', 'Auto'], ['0', 'Morning'], ['1', 'Afternoon'], ['2', 'Evening'], ['3', 'Night'], ['rain', 'Rain'], ['snow', 'Snow']].map(function (o) { return '<button type="button" data-v="' + o[0] + '">' + o[1] + '</button>'; }).join('');
    root.querySelector('.hero').appendChild(menu);
    row.firstChild.onclick = function (e) { e.stopPropagation(); menu.hidden = !menu.hidden; };
    root.querySelector('.hero').addEventListener('click', function () { menu.hidden = true; });
    menu.onclick = function (e) {
      var v = e.target.dataset.v; if (!v) return;
      if (v === 'boy' || v === 'girl') { localStorage.setItem('ttc_who_' + currentStudentId, v); load(); return; }
      if (v === 'auto') pick = { m: -1, w: '' };
      else if (v === 'rain' || v === 'snow') pick.w = pick.w === v ? '' : v;
      else pick.m = +v;
      apply();
    };
    shown = ''; apply(); text();
  }
  function load() {   // only the chosen character is downloaded
    var w = who();
    if (w === loaded) return;
    loaded = w;
    var sc = document.createElement('script'); sc.src = 'hero-' + w + '.js?v=1';
    sc.onload = function () { if (api) api.stop(); build(window.TTC_HERO); head.style.display = 'none'; };
    sc.onerror = function () { loaded = ''; };   // old header stays if the hero cannot load
    document.head.appendChild(sc);
  }
  function weather() {   // live weather for Wardha
    fetch('https://api.open-meteo.com/v1/forecast?latitude=20.7453&longitude=78.6022&current=weather_code').then(function (r) { return r.json(); }).then(function (j) {
      var c = j.current.weather_code;
      live = (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95 ? 'rain' : ((c >= 71 && c <= 77) || c === 85 || c === 86 ? 'snow' : '');
      apply();
    }).catch(function () {});
  }
  window.ttcBooks = function (list) { books = list; text(); };
  var fill = window.populateDashboard, out = window.logout;
  window.populateDashboard = function () { fill.apply(this, arguments); if (currentStudent) { load(); text(); } };
  window.logout = function () { pick = { m: -1, w: '' }; shown = ''; apply(); out.apply(this, arguments); };
  var dot = document.getElementById('ttcBellDot');
  if (dot) new MutationObserver(text).observe(dot, { attributes: true });
  weather(); setInterval(weather, 900000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) weather(); });
})();
} catch (e) { console.error(e); }

// ===== no copying, screen stays awake =====
try { (function () {
  var st = document.createElement('style');
  st.textContent = 'body{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none}input,textarea{-webkit-user-select:text;user-select:text}img{-webkit-user-drag:none;pointer-events:auto}';
  document.head.appendChild(st);
  ['copy', 'cut', 'contextmenu', 'selectstart', 'dragstart'].forEach(function (n) {
    document.addEventListener(n, function (e) { var t = e.composedPath()[0]; if (!t || !/^(INPUT|TEXTAREA)$/.test(t.nodeName)) e.preventDefault(); });
  });
  var lock = null;
  async function awake() {
    if (!navigator.wakeLock || document.visibilityState !== 'visible' || (lock && !lock.released)) return;
    try { lock = await navigator.wakeLock.request('screen'); } catch (e) {}   // battery saver can refuse
  }
  awake();
  document.addEventListener('visibilitychange', awake);
  document.addEventListener('click', awake, true);   // some phones allow it only after a tap
})(); } catch (e) { console.error(e); }
