const CACHE_NAME = 'ttc-pd-cache-v1';

// Install event
self.addEventListener('install', (event) => {
  self.skipWaiting();
});

// Activate event
self.addEventListener('activate', (event) => {
  event.waitUntil(clients.claim());
});

// A basic fetch listener is strictly required by browsers 
// to pass the PWA installability criteria.
self.addEventListener('fetch', (event) => {
  event.respondWith(
    fetch(event.request).catch(() => {
      return new Response('You are offline.', {
        status: 503,
        statusText: 'Service Unavailable'
      });
    })
  );
});

// ══════════ TTC PUSH NOTIFICATIONS ══════════

// Label for the contextual button, per tab (Android shows max 2 buttons)
var TTC_TABS = {
  homework: 'View homework',
  progress: 'View progress',
  tests:    'View tests',
  syllabus: 'View syllabus',
  reviews:  'View reviews'
};

// Short, distinctive TTC buzz: tap-tap-pause-long
var TTC_VIBRATE = [100, 60, 100, 60, 300];

self.addEventListener('push', function (event) {
  var d = {};
  try { d = event.data ? event.data.json() : {}; } catch (e) {}
  var p = d.data || d.notification || d;               // FCM data-only message → d.data
  var tab = p.tab || 'home';

  // Every notification always gets "Open TTC PD".
  // Notifications about a specific tab also get a button that jumps straight to it.
  var actions = [];
  if (TTC_TABS[tab]) actions.push({ action: 'view', title: TTC_TABS[tab] });
  actions.push({ action: 'open', title: 'Open TTC PD' });

  event.waitUntil(self.registration.showNotification(p.title || 'TTC', {
    body: p.body || '',
    icon: 'icon.png',          // big icon
    badge: 'whitettc.png',     // small status-bar icon (white on transparent PNG)
    vibrate: TTC_VIBRATE,
    actions: actions,
    tag: p.tag || 'ttc',
    renotify: true,
    data: { tab: tab }
  }));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var dataTab = (event.notification.data && event.notification.data.tab) || 'home';

  // "Open TTC PD" button → dashboard home.
  // "View …" button or tapping the notification itself → the notification's tab.
  var tab = (event.action === 'open') ? 'home' : dataTab;

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
      for (var i = 0; i < list.length; i++) {
        if ('focus' in list[i]) {                       // app already open → just switch tab
          list[i].postMessage({ type: 'ttc-open-tab', tab: tab });
          return list[i].focus();
        }
      }
      return clients.openWindow(self.registration.scope + '#tab=' + tab);   // app closed → launch it
    })
  );
});
