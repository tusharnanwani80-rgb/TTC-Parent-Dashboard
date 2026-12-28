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
