/* work - one code to get in.
   PIN_HASH is the SHA-256 of the 4-digit code. Default code: 1101.
   To change it: open this page, open the browser console, run
     await workHashPin('1234')
   and paste the hex it prints into PIN_HASH below. */
const PIN_HASH = '36ab771eba23f49d7ae43af88c601f3de8fccb201250906a4085444ae765f2db';

(function () {
  'use strict';

  var STORE_KEY = 'work:unlocked';
  var LENGTH = 4;

  /* ---------- sha-256 ---------- */

  function toHex(buffer) {
    var bytes = new Uint8Array(buffer);
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      out += bytes[i].toString(16).padStart(2, '0');
    }
    return out;
  }

  function sha256(text) {
    var data = new TextEncoder().encode(text);
    return crypto.subtle.digest('SHA-256', data).then(toHex);
  }

  // handy when you want a new hash without leaving the page
  window.workHashPin = function (pin) {
    return sha256(String(pin));
  };

  /* ---------- data ---------- */

  var GROUPS = [
    {
      key: 'done',
      name: 'Done',
      shade: '#424242',
      items: [
        { name: 'NSA post 8' },
        { name: 'WORK folder link registered' },
        { name: 'Controlling deck round 3' },
        { name: 'Portfolio site fixes', note: 'Grid, taxonomy, mobile scroll.' }
      ]
    },
    {
      key: 'progress',
      name: 'In Progress',
      shade: '#616161',
      items: [
        {
          name: 'Portfolio website',
          note: 'Live build.',
          href: 'https://younisalah.github.io/bild-preview/'
        },
        { name: 'MABT5LASH crumpled 3D paper', note: 'Crumpled paper study in 3D.' }
      ]
    },
    {
      key: 'planned',
      name: 'Notes & Planned',
      shade: '#757575',
      items: [
        { name: 'Controlling deck review' },
        { name: 'Accounting file' },
        { name: 'Science & Technology file' },
        { name: 'NSA post 9' },
        { name: 'NSA January designs', note: '13 frames.' },
        { name: 'Dar Al-Tibb edits 3 to 10' },
        { name: 'vamset re-render' },
        { name: 'Glass shards effect', note: 'On Youssef\u2019s video.' },
        { name: 'Math catch-up' },
        { name: 'First music track' }
      ]
    }
  ];

  /* ---------- lock ---------- */

  var lockEl = document.getElementById('lock');
  var appEl = document.getElementById('app');
  var entryEl = document.getElementById('entry');
  var msgEl = document.getElementById('lockMsg');
  var keypadEl = document.getElementById('keypad');
  var lockBtn = document.getElementById('lockBtn');
  var foldersEl = document.getElementById('folders');
  var pinInput = document.getElementById('pinInput');

  var entry = '';
  var checking = false;
  var lastUnlock = 0;

  // invisible tap grid: 1-9, then clear / 0 / delete
  var KEYS = [
    { key: '1' }, { key: '2' }, { key: '3' },
    { key: '4' }, { key: '5' }, { key: '6' },
    { key: '7' }, { key: '8' }, { key: '9' },
    { key: 'C', aria: 'Clear' }, { key: '0' }, { key: 'DEL', aria: 'Delete' }
  ];

  KEYS.forEach(function (k) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'key';
    b.textContent = k.key === 'DEL' ? 'DEL' : k.key;
    b.dataset.key = k.key;
    b.setAttribute('aria-label', k.aria || k.key);
    keypadEl.appendChild(b);
  });

  function paintEntry() {
    entryEl.textContent = entry;
    if (pinInput && pinInput.value !== entry) pinInput.value = entry;
  }

  // the code field covers the lock screen: a tap anywhere focuses it and the
  // phone keyboard comes up; the visible pad underneath works with a thumb
  function focusPin() {
    if (!pinInput) return;
    if (lockEl.classList.contains('is-hidden')) return;
    if (document.activeElement === pinInput) return;
    try { pinInput.focus({ preventScroll: true }); } catch (e) { pinInput.focus(); }
  }

  if (pinInput) {
    pinInput.addEventListener('input', function () {
      var digits = pinInput.value.replace(/[^0-9]/g, '').slice(0, LENGTH);
      if (pinInput.value !== digits) pinInput.value = digits;
      if (digits === entry) return;
      entry = digits;
      paintEntry();
      if (entry.length === LENGTH) check();
    });

    pinInput.addEventListener('pointerdown', focusPin);
    lockEl.addEventListener('pointerdown', focusPin);
    lockEl.addEventListener('touchstart', focusPin, { passive: true });

    // the keyboard stays up while the code is still open
    pinInput.addEventListener('blur', function () {
      window.setTimeout(function () {
        if (checking) return;
        if (document.visibilityState !== 'visible') return;
        if (lockEl.classList.contains('is-hidden')) return;
        focusPin();
      }, 90);
    });

    // the visible pad is only a fallback: when the phone keyboard is up the
    // screen gets shorter, so the pad steps aside
    var viewport = window.visualViewport;

    function keyboardUp() {
      if (!viewport) return false;
      return (window.innerHeight - viewport.height) > 120;
    }

    function syncPad() {
      var up = keyboardUp();
      lockEl.classList.toggle('kb-open', up);
      lockEl.classList.toggle('pad-only', !up);
    }

    if (viewport) {
      viewport.addEventListener('resize', syncPad);
      viewport.addEventListener('scroll', syncPad);
    }
    window.addEventListener('resize', syncPad);
    pinInput.addEventListener('focus', syncPad);
    pinInput.addEventListener('blur', function () {
      window.setTimeout(syncPad, 120);
    });
    syncPad();

    window.addEventListener('load', function () {
      window.setTimeout(focusPin, 300);
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') focusPin();
    });
  }

  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function swapToApp() {
    appEl.hidden = false;
  }

  // a thin white line sweeps down the screen and uncovers the cards behind it
  function sweep() {
    var bar = document.createElement('div');
    bar.className = 'sweep';
    bar.setAttribute('aria-hidden', 'true');
    document.body.appendChild(bar);

    lockEl.classList.add('is-wiping');
    window.setTimeout(function () {
      lockEl.classList.add('is-hidden');
      lockEl.classList.remove('is-wiping');
      if (bar.parentNode) bar.parentNode.removeChild(bar);
    }, 460);
  }

  function unlock() {
    try { sessionStorage.setItem(STORE_KEY, '1'); } catch (e) {}
    lastUnlock = Date.now();
    if (pinInput) {
      pinInput.value = '';
      pinInput.blur();
    }

    swapToApp();

    if (reduceMotion) {
      lockEl.classList.add('is-hidden');
      return;
    }

    // let the cards paint underneath before the wipe starts
    requestAnimationFrame(function () {
      requestAnimationFrame(sweep);
    });
  }

  function relock() {
    try { sessionStorage.removeItem(STORE_KEY); } catch (e) {}
    lockEl.classList.remove('kb-open');
    entry = '';
    checking = false;
    msgEl.textContent = '';
    paintEntry();
    setOpenFolder('');
    lockEl.classList.remove('is-hidden');
    appEl.hidden = true;
    focusPin();
  }

  function press(k) {
    if (checking) return;
    if (k === 'C') {
      entry = '';
      paintEntry();
      return;
    }
    if (k === 'DEL') {
      entry = entry.slice(0, -1);
      paintEntry();
      return;
    }
    if (entry.length >= LENGTH) return;
    entry += k;
    paintEntry();
    if (entry.length === LENGTH) check();
  }

  function check() {
    checking = true;
    sha256(entry).then(function (hash) {
      if (hash === PIN_HASH) {
        unlock();
        return;
      }
      lockEl.classList.add('is-wrong');
      msgEl.textContent = 'Wrong code';
      window.setTimeout(function () {
        lockEl.classList.remove('is-wrong');
        entry = '';
        paintEntry();
        checking = false;
      }, 480);
    }).catch(function () {
      msgEl.textContent = 'Code check unavailable';
      entry = '';
      paintEntry();
      checking = false;
    });
  }

  keypadEl.addEventListener('click', function (e) {
    var btn = e.target.closest('.key');
    if (btn) press(btn.dataset.key);
  });

  document.addEventListener('keydown', function (e) {
    if (lockEl.classList.contains('is-hidden')) {
      if (e.key === 'Escape') setOpenFolder('');
      return;
    }
    if (/^[0-9]$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('DEL');
    else if (e.key === 'Escape' || e.key === 'Delete') press('C');
  });

  lockBtn.addEventListener('click', relock);
  // the corner has no label: it locks on hover, and on tap for touch screens
  lockBtn.addEventListener('mouseenter', function () {
    if (Date.now() - lastUnlock < 800) return;
    relock();
  });

  /* ---------- cards ---------- */

  function el(tag, cls) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    return n;
  }

  function buildFolder(group) {
    var sec = el('section', 'folder');
    sec.dataset.key = group.key;
    sec.style.setProperty('--shade', group.shade);

    var head = el('button', 'folder__head');
    head.type = 'button';
    head.setAttribute('aria-expanded', 'false');

    var name = el('span', 'folder__name');
    name.textContent = group.name;

    var count = el('span', 'folder__count');
    count.textContent = group.items.length;

    head.appendChild(name);
    head.appendChild(count);

    var body = el('div', 'folder__body');
    var list = el('ul', 'files');

    group.items.forEach(function (item, i) {
      var li = el('li');
      var card = el('article', 'file');
      card.dataset.idx = String(i);
      if (item.pinned) card.classList.add('is-pinned');
      if (item.tagged) card.classList.add('is-tagged');

      var row = el('button', 'file__row');
      row.type = 'button';
      row.setAttribute('aria-expanded', 'false');

      var icon = el('span', 'file__icon');
      icon.setAttribute('aria-hidden', 'true');

      var label = el('span', 'file__name');
      label.textContent = item.name;

      var plus = el('span', 'file__plus');
      plus.setAttribute('aria-hidden', 'true');
      plus.textContent = '+';

      row.appendChild(icon);
      row.appendChild(label);
      if (item.tagged) {
        var red = el('span', 'file__red');
        red.setAttribute('aria-label', 'Tagged');
        row.appendChild(red);
      }
      row.appendChild(plus);

      var wrap = el('div', 'file__body');
      var clip = el('div');
      var pad = el('div', 'file__pad');

      if (item.note) {
        var note = el('p', 'file__note');
        note.textContent = item.note;
        pad.appendChild(note);
      }

      var foot = el('div', 'file__foot');
      var tag = el('span', 'file__tag');
      tag.textContent = group.name;
      foot.appendChild(tag);

      if (item.href) {
        var link = el('a', 'file__link');
        link.href = item.href;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = 'open';
        foot.appendChild(link);
      }

      pad.appendChild(foot);
      clip.appendChild(pad);
      wrap.appendChild(clip);

      card.appendChild(row);
      card.appendChild(wrap);
      li.appendChild(card);
      list.appendChild(li);
    });

    body.appendChild(list);

    var addWrap = el('div', 'folder__add');

    var addBtn = el('button', 'addbtn');
    addBtn.type = 'button';
    addBtn.setAttribute('aria-label', 'Add a task');
    addBtn.setAttribute('aria-expanded', 'false');
    var plusGlyph = el('span');
    plusGlyph.setAttribute('aria-hidden', 'true');
    plusGlyph.textContent = '+';
    addBtn.appendChild(plusGlyph);

    var form = el('form', 'addform');
    form.hidden = true;

    var nameField = el('input', 'addform__input');
    nameField.type = 'text';
    nameField.name = 'name';
    nameField.placeholder = 'Task name';
    nameField.setAttribute('aria-label', 'Task name');

    var noteField = el('textarea', 'addform__note');
    noteField.name = 'note';
    noteField.rows = 2;
    noteField.placeholder = 'Notes (optional)';
    noteField.setAttribute('aria-label', 'Notes');

    var actions = el('div', 'addform__actions');

    var saveBtn = el('button', 'addform__save');
    saveBtn.type = 'submit';
    saveBtn.textContent = 'Add';

    var cancelBtn = el('button', 'addform__cancel');
    cancelBtn.type = 'button';
    cancelBtn.textContent = 'Cancel';

    actions.appendChild(saveBtn);
    actions.appendChild(cancelBtn);
    form.appendChild(nameField);
    form.appendChild(noteField);
    form.appendChild(actions);

    addWrap.appendChild(addBtn);
    addWrap.appendChild(form);
    body.appendChild(addWrap);

    sec.appendChild(head);
    sec.appendChild(body);
    return sec;
  }

  /* ---------- task state ---------- */

  var STATE_KEY = 'work:tasks';

  function loadState() {
    var raw = null;
    try { raw = localStorage.getItem(STATE_KEY); } catch (e) {}
    if (!raw) return;
    var saved;
    try { saved = JSON.parse(raw); } catch (e) { return; }
    if (!saved) return;
    GROUPS.forEach(function (group) {
      if (Array.isArray(saved[group.key])) {
        group.items = saved[group.key].filter(function (it) {
          return it && it.name;
        });
      }
    });
  }

  function saveState() {
    try {
      var plain = {};
      GROUPS.forEach(function (group) {
        plain[group.key] = group.items.map(function (it) {
          return {
            name: it.name,
            note: it.note || '',
            href: it.href || '',
            pinned: !!it.pinned,
            tagged: !!it.tagged
          };
        });
      });
      localStorage.setItem(STATE_KEY, JSON.stringify(plain));
    } catch (e) {}
  }

  function render() {
    var openKey = foldersEl.dataset.open || '';
    foldersEl.innerHTML = '';
    GROUPS.forEach(function (group) {
      foldersEl.appendChild(buildFolder(group));
    });
    if (openKey) {
      var sec = foldersEl.querySelector('.folder[data-key="' + openKey + '"]');
      if (sec) {
        foldersEl.dataset.open = openKey;
        sec.classList.add('is-open');
        sec.querySelector('.folder__head').setAttribute('aria-expanded', 'true');
      } else {
        foldersEl.removeAttribute('data-open');
      }
    }
  }

  /* ---------- card menu: delete / pin / tag ---------- */

  var menu = el('div', 'menu');
  menu.id = 'menu';
  menu.setAttribute('role', 'menu');
  menu.hidden = true;

  [
    { action: 'delete', label: 'Delete' },
    { action: 'pin', label: 'Pin' },
    { action: 'tag', label: 'Tag' }
  ].forEach(function (entry) {
    var b = el('button', 'menu__item');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.dataset.action = entry.action;
    b.textContent = entry.label;
    menu.appendChild(b);
  });

  document.body.appendChild(menu);

  var picked = null;

  function groupFor(card) {
    var folder = card.closest('.folder');
    if (!folder) return null;
    for (var i = 0; i < GROUPS.length; i++) {
      if (GROUPS[i].key === folder.dataset.key) return GROUPS[i];
    }
    return null;
  }

  function closeMenu() {
    if (menu.hidden) return;
    menu.hidden = true;
    picked = null;
  }

  function openMenu(x, y, group, item) {
    picked = { group: group, item: item };
    menu.hidden = false;
    menu.style.left = '0px';
    menu.style.top = '0px';
    var box = menu.getBoundingClientRect();
    var left = Math.max(8, Math.min(x, window.innerWidth - box.width - 8));
    var top = Math.max(8, Math.min(y, window.innerHeight - box.height - 8));
    menu.style.left = left + 'px';
    menu.style.top = top + 'px';
  }

  menu.addEventListener('click', function (e) {
    var btn = e.target.closest('.menu__item');
    if (!btn || !picked) return;
    var group = picked.group;
    var item = picked.item;
    var action = btn.dataset.action;

    if (action === 'delete') {
      group.items = group.items.filter(function (it) { return it !== item; });
    } else if (action === 'pin') {
      group.items = [item].concat(group.items.filter(function (it) { return it !== item; }));
      item.pinned = true;
    } else if (action === 'tag') {
      item.tagged = !item.tagged;
    }

    saveState();
    closeMenu();
    render();
  });

  foldersEl.addEventListener('contextmenu', function (e) {
    var card = e.target.closest('.file');
    if (!card) return;
    e.preventDefault();
    var group = groupFor(card);
    if (!group) return;
    var item = group.items[Number(card.dataset.idx)];
    if (!item) return;
    openMenu(e.clientX, e.clientY, group, item);
  });

  // long press on a touch screen opens the same menu
  var pressTimer = null;
  var pressAt = null;
  var pressFired = false;

  foldersEl.addEventListener('touchstart', function (e) {
    var card = e.target.closest('.file');
    if (!card || e.touches.length !== 1) return;
    var touch = e.touches[0];
    pressAt = { x: touch.clientX, y: touch.clientY };
    pressFired = false;
    clearTimeout(pressTimer);
    pressTimer = setTimeout(function () {
      var group = groupFor(card);
      if (!group) return;
      var item = group.items[Number(card.dataset.idx)];
      if (!item) return;
      pressFired = true;
      openMenu(pressAt.x, pressAt.y, group, item);
    }, 500);
  }, { passive: true });

  foldersEl.addEventListener('touchmove', function (e) {
    if (!pressAt) return;
    var touch = e.touches[0];
    if (Math.abs(touch.clientX - pressAt.x) > 10 || Math.abs(touch.clientY - pressAt.y) > 10) {
      clearTimeout(pressTimer);
      pressAt = null;
    }
  }, { passive: true });

  function endPress() {
    clearTimeout(pressTimer);
    pressAt = null;
  }

  foldersEl.addEventListener('touchend', endPress);
  foldersEl.addEventListener('touchcancel', endPress);

  document.addEventListener('pointerdown', function (e) {
    if (!menu.hidden && !menu.contains(e.target)) closeMenu();
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeMenu();
  });
  window.addEventListener('resize', closeMenu);
  window.addEventListener('scroll', closeMenu, true);

  loadState();
  render();

  function setOpenFolder(key) {
    var current = foldersEl.dataset.open || '';
    var next = current === key ? '' : key;

    if (next) foldersEl.dataset.open = next;
    else foldersEl.removeAttribute('data-open');

    Array.prototype.forEach.call(foldersEl.children, function (sec) {
      var open = sec.dataset.key === next;
      sec.classList.toggle('is-open', open);
      sec.querySelector('.folder__head').setAttribute('aria-expanded', String(open));
      if (!open) {
        Array.prototype.forEach.call(sec.querySelectorAll('.file.is-open'), function (f) {
          f.classList.remove('is-open');
          f.querySelector('.file__row').setAttribute('aria-expanded', 'false');
        });
      }
    });
  }

  function showForm(btn, show) {
    var wrap = btn.closest('.folder__add');
    var form = wrap.querySelector('.addform');
    form.hidden = !show;
    btn.hidden = show;
    if (show) {
      var field = form.querySelector('.addform__input');
      if (field) field.focus();
    }
  }

  foldersEl.addEventListener('submit', function (e) {
    var form = e.target.closest('.addform');
    if (!form) return;
    e.preventDefault();
    var group = groupFor(form);
    if (!group) return;

    var nameField = form.querySelector('.addform__input');
    var noteField = form.querySelector('.addform__note');
    var name = (nameField.value || '').trim();
    if (!name) {
      nameField.focus();
      return;
    }

    var item = { name: name };
    var note = (noteField.value || '').trim();
    if (note) item.note = note;

    group.items.push(item);
    saveState();
    render();

    var body = foldersEl.querySelector('.folder[data-key="' + group.key + '"] .folder__body');
    if (body) body.scrollTop = body.scrollHeight;
  });

  foldersEl.addEventListener('click', function (e) {
    var addBtn = e.target.closest('.addbtn');
    if (addBtn) {
      showForm(addBtn, true);
      return;
    }
    var cancel = e.target.closest('.addform__cancel');
    if (cancel) {
      var wrap = cancel.closest('.folder__add');
      wrap.querySelector('.addbtn').hidden = false;
      wrap.querySelector('.addform').hidden = true;
      return;
    }
    var head = e.target.closest('.folder__head');
    if (head) {
      setOpenFolder(head.closest('.folder').dataset.key);
      return;
    }
    if (pressFired) { pressFired = false; return; }
    var row = e.target.closest('.file__row');
    if (row) {
      var card = row.closest('.file');
      var open = card.classList.toggle('is-open');
      row.setAttribute('aria-expanded', String(open));
      return;
    }
    var closed = e.target.closest('.folder:not(.is-open)');
    if (closed) setOpenFolder(closed.dataset.key);
  });

  /* ---------- boot ---------- */

  var remembered = false;
  try { remembered = sessionStorage.getItem(STORE_KEY) === '1'; } catch (e) {}

  if (remembered) {
    lockEl.classList.add('is-hidden');
    appEl.hidden = false;
  }

  paintEntry();
})();
