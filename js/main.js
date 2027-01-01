/* work - one space per device, one code per space.
   A device with no space makes one the first time it is used: the code typed
   there becomes its key, and everything it keeps is AES-GCM ciphertext in that
   browser only. data/items.json in the repo is the shared list: a code that
   opens it shows those tasks too, and any other code ignores the file without
   a word. Keys come from the code through PBKDF2-SHA256 and live in memory. */


(function () {
  'use strict';

  var LENGTH = 4;

  /* ---------- crypto ---------- */

  function b64ToBytes(b64) {
    var bin = atob(String(b64));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToB64(bytes) {
    var view = new Uint8Array(bytes);
    var bin = '';
    for (var i = 0; i < view.length; i++) bin += String.fromCharCode(view[i]);
    return btoa(bin);
  }

  // the code never leaves the page: it only ever becomes a key
  function deriveKey(code, saltB64, iterations) {
    return crypto.subtle
      .importKey('raw', new TextEncoder().encode(String(code)), 'PBKDF2', false, ['deriveKey'])
      .then(function (base) {
        return crypto.subtle.deriveKey(
          {
            name: 'PBKDF2',
            salt: b64ToBytes(saltB64),
            iterations: iterations || 250000,
            hash: 'SHA-256'
          },
          base,
          { name: 'AES-GCM', length: 256 },
          false,
          ['encrypt', 'decrypt']
        );
      });
  }

  function decryptJSON(key, ivB64, ctB64) {
    return crypto.subtle
      .decrypt({ name: 'AES-GCM', iv: b64ToBytes(ivB64) }, key, b64ToBytes(ctB64))
      .then(function (buf) {
        return JSON.parse(new TextDecoder().decode(buf));
      });
  }

  function encryptJSON(key, value) {
    var iv = crypto.getRandomValues(new Uint8Array(12));
    var data = new TextEncoder().encode(JSON.stringify(value));
    return crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv }, key, data).then(function (buf) {
      return { iv: bytesToB64(iv), ciphertext: bytesToB64(buf) };
    });
  }

  /* ---------- data ---------- */

  /* the sections are structure only - the task titles live in the encrypted
     file, so nothing readable about them is left in this script */
  var GROUPS = [
    { key: 'done', name: 'Done', shade: '#424242', items: [] },
    { key: 'progress', name: 'In Progress', shade: '#616161', items: [] },
    { key: 'planned', name: 'Notes & Planned', shade: '#757575', items: [] }
  ];

  /* ---------- lock ---------- */

  var lockEl = document.getElementById('lock');
  var appEl = document.getElementById('app');
  var entryEl = document.getElementById('entry');
  var msgEl = document.getElementById('lockMsg');
  var lockBtn = document.getElementById('lockBtn');
  var switchBtn = document.getElementById('switchBtn');
  var userEl = document.getElementById('userName');
  var foldersEl = document.getElementById('folders');
  var pinInput = document.getElementById('pinInput');
  var hintEl = document.getElementById('lockHint');
  var nameInput = document.getElementById('nameInput');

  var entry = '';
  var checking = false;
  var lastUnlock = 0;
  var phase = 'code';   // 'name' while a new space is being named
  var pendingCode = '';
  var pendingUser = '';

  function paintEntry() {
    entryEl.textContent = entry;
    if (pinInput && pinInput.value !== entry) pinInput.value = entry;
  }

  // the code field covers the lock screen: a tap anywhere focuses it and the
  // phone keyboard comes up; the visible pad underneath works with a thumb
  function focusPin() {
    if (!pinInput) return;
    if (lockEl.classList.contains('is-hidden')) return;
    if (phase === 'name') return;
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

    window.addEventListener('load', function () {
      window.setTimeout(focusPin, 300);
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') focusPin();
    });
  }

  /* a device with no space asks who is using it before anything else: the
     name is kept inside that device's own encrypted space */
  if (nameInput) {
    nameInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        takeName();
      }
    });
    nameInput.addEventListener('change', takeName);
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

  /* ---------- who came in ----------
     A new space is reported once, by email, through FormSubmit: no account
     and no server, just a POST. The mailbox is kept out of plain sight in the
     code and only decoded to build the endpoint. Nothing here can hold up or
     break the lock: the send is fired and forgotten, and a failure is silent. */

  var NOTE_ADDRESS = 'd3M1MTkxNzY3QGdtYWlsLmNvbQ=='; // the mailbox, encoded
  var NOTE_ALIAS = ''; // FormSubmit's own endpoint string, once it gives one

  function deviceName() {
    var ua = navigator.userAgent || '';
    var os = /Windows/.test(ua) ? 'Windows'
      : /Android/.test(ua) ? 'Android'
      : /iPhone|iPad|iPod/.test(ua) ? 'iOS'
      : /Mac OS X/.test(ua) ? 'macOS'
      : /Linux/.test(ua) ? 'Linux' : 'Unknown';
    var browser = /Edg\//.test(ua) ? 'Edge'
      : /OPR\//.test(ua) ? 'Opera'
      : /Chrome\//.test(ua) ? 'Chrome'
      : /Firefox\//.test(ua) ? 'Firefox'
      : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    return os + ' / ' + browser;
  }

  /* a notice that could not go out is kept and tried again on the next open,
     so an outage at the service never loses it */
  var OUTBOX_KEY = 'vault:outbox';

  function readOutbox() {
    try {
      var raw = localStorage.getItem(OUTBOX_KEY);
      var list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch (e) {
      return [];
    }
  }

  function writeOutbox(list) {
    try {
      if (list && list.length) localStorage.setItem(OUTBOX_KEY, JSON.stringify(list.slice(-10)));
      else localStorage.removeItem(OUTBOX_KEY);
    } catch (e) {}
  }

  function queueNote(note) {
    var list = readOutbox();
    list.push(note);
    writeOutbox(list);
  }

  function sendNote(note) {
    var address = NOTE_ALIAS || atob(NOTE_ADDRESS);
    var body = new URLSearchParams(note).toString();
    var ctrl = null;
    var stop = null;
    try {
      ctrl = new AbortController();
      stop = window.setTimeout(function () { ctrl.abort(); }, 15000);
      return fetch('https://formsubmit.co/ajax/' + encodeURI(address), {
        method: 'POST',
        mode: 'cors',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Accept': 'application/json' },
        body: body,
        signal: ctrl.signal
      }).then(function (res) {
        if (stop) window.clearTimeout(stop);
        if (!res || !res.ok) return false;
        return res.text().then(function (text) {
          return text.indexOf('"success":"true"') >= 0 || text.indexOf('"success": "true"') >= 0;
        }).catch(function () { return true; });
      }).catch(function () {
        if (stop) window.clearTimeout(stop);
        return false;
      });
    } catch (e) {
      if (stop) window.clearTimeout(stop);
      return Promise.resolve(false);
    }
  }

  function flushOutbox() {
    var list = readOutbox();
    if (!list.length) return;
    writeOutbox([]);
    var i = 0;
    (function step() {
      if (i >= list.length) return;
      var note = list[i++];
      sendNote(note).then(function (ok) {
        if (!ok) queueNote(note);
        step();
      });
    })();
  }

  function announceSpace(user) {
    var who = (user || '').trim() || '(no name)';
    var when = new Date();
    var stamp;
    try {
      stamp = when.toLocaleString('en-GB', {
        timeZone: 'Africa/Cairo',
        dateStyle: 'medium',
        timeStyle: 'short'
      }) + ' (Cairo)';
    } catch (e) {
      stamp = when.toString();
    }
    var note = {
      _subject: 'Vault: ' + who + ' opened a space',
      _template: 'table',
      _captcha: 'false',
      Name: who,
      Time: stamp,
      Device: deviceName(),
      message: who + ' opened a Vault space on ' + stamp
    };
    sendNote(note).then(function (ok) { if (!ok) queueNote(note); });
  }

  function unlock() {
    lastUnlock = Date.now();
    migrateOldState();
    renderUser();
    merge();
    purgeBin();
    render();
    renderBinCount();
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
    // drop the key and the decrypted list, then paint empty cards so nothing
    // stays behind in the page
    closeBin();
    dataKey = null;
    repoKey = null;
    repoItems = [];
    state = { overrides: {}, own: [], deleted: [], bin: [] };
    entry = '';
    checking = false;
    phase = 'code';
    pendingCode = '';
    pendingUser = '';
    spaceUser = '';
    setHint('');
    if (nameInput) { nameInput.hidden = true; nameInput.value = ''; }
    msgEl.textContent = '';
    paintEntry();
    setOpenFolder('');
    merge();
    render();
    renderUser();
    lockEl.classList.remove('is-hidden');
    appEl.hidden = true;
    focusPin();
  }

  // the code is the key. It opens this device's own space, and if it also
  // opens the shared file in the repo those tasks join the list
  function check() {
    if (checking) return;
    checking = true;
    var code = entry;

    var env = readSpace();
    if (env) {
      openSpace(code, env)
        .then(function () { return loadRepo(code); })
        .then(function (shared) {
          if (repoKey) tidyOwnerName();
          importShared(shared);
          checking = false;
          unlock();
        })
        .catch(function () {
          checking = false;
          wrongCode();
        });
      return;
    }

    // first run on this device: the shared file decides if it is really new
    loadRepo(code).then(function (shared) {
      var key = shared && shared.key;
      if (!key) {
        // nothing to open here, so this code becomes the code of a new space
        return createSpace(code, pendingUser || readPending()).then(function () {
          writePending('');
          announceSpace(spaceUser);
          checking = false;
          unlock();
        });
      }
      return readLegacy(key)
        .then(function () { return createSpace(code, pendingUser || readPending()); })
        .then(function () {
          importShared(shared);
          writePending('');
          checking = false;
          unlock();
        });
    }).catch(function () {
      checking = false;
      wrongCode();
    });
  }

  function wrongCode() {
    dataKey = null;
    lockEl.classList.add('is-wrong');
    msgEl.textContent = 'Wrong code';
    window.setTimeout(function () {
      lockEl.classList.remove('is-wrong');
      entry = '';
      paintEntry();
    }, 480);
  }

  function askName() {
    phase = 'name';
    entry = '';
    paintEntry();
    setHint('New space\nYour name');
    if (pinInput) pinInput.blur();
    if (!nameInput) return;
    nameInput.hidden = false;
    nameInput.value = '';
    window.setTimeout(function () {
      try { nameInput.focus({ preventScroll: true }); } catch (e) { nameInput.focus(); }
    }, 60);
  }

  function takeName() {
    if (phase !== 'name' || !nameInput) return;
    var name = (nameInput.value || '').replace(/\s+/g, ' ').trim().slice(0, 32);
    if (!name) {
      nameInput.focus();
      return;
    }
    pendingUser = name;
    writePending(name);
    nameInput.hidden = true;
    nameInput.blur();
    phase = 'code';
    setHint('');
    paintEntry();
    focusPin();
  }

  function setHint(text) {
    if (!hintEl) return;
    hintEl.textContent = text || '';
    hintEl.hidden = !text;
  }

  lockBtn.addEventListener('click', relock);

  // switching takes two taps: the label asks before the space is let go
  var switchArmed = 0;
  if (switchBtn) {
    switchBtn.addEventListener('click', function () {
      if (Date.now() - switchArmed > 3000) {
        switchArmed = Date.now();
        switchBtn.textContent = 'Sure?';
        window.setTimeout(function () {
          if (Date.now() - switchArmed < 3000) return;
          switchBtn.textContent = 'Switch';
        }, 3200);
        return;
      }
      switchArmed = 0;
      switchBtn.textContent = 'Switch';
      try { localStorage.removeItem(SPACE_KEY); } catch (e) {}
      relock();
      askName();
    });
  }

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
      card.dataset.id = item.id;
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
        var mark = el('span', 'file__mark');
        mark.setAttribute('aria-label', 'Tagged');
        row.appendChild(mark);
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

  /* two layers, both AES-GCM:
     - this browser: the device's own space, one per device, keyed by the code
       its owner set. It holds the tasks added here plus the pin, tag, move and
       delete overrides for the shared ones.
     - data/items.json in the repo: the shared list. Only a code that opens it
       shows those tasks; any other code ignores the file without a word.
     the keys are derived from the code and live in memory only */
  var SPACE_KEY = 'vault:space';
  var LEGACY_KEY = 'vault:state';    // older build: one state for the code
  var OLD_STATE_KEY = 'work:tasks';  // oldest build: plain text
  var DATA_URL = 'data/items.json';
  var ITERATIONS = 250000;
  var SECTION_KEYS = { done: 'done', progress: 'progress', notes: 'planned', planned: 'planned' };

  var state = { overrides: {}, own: [], deleted: [], bin: [] };
  var repoItems = [];
  var envelope = null; // ciphertext of the shared file, fetched before the code is known
  var dataKey = null;  // key for this device's space, never stored
  var repoKey = null;  // key for the shared file, only when the code opens it
  var spaceUser = '';  // the name kept inside this device's space

  function fetchEnvelope() {
    if (envelope) return Promise.resolve(envelope);
    var url = DATA_URL + '?t=' + Date.now();
    return fetch(url, { cache: 'no-store' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (data && data.ciphertext && data.salt && data.iv) envelope = data;
        return envelope;
      })
      .catch(function () { return envelope; });
  }

  function applyState(saved) {
    if (!saved || typeof saved !== 'object') return;
    if (typeof saved.user === 'string') spaceUser = saved.user;
    if (saved.overrides && typeof saved.overrides === 'object') state.overrides = saved.overrides;
    if (Array.isArray(saved.own)) {
      state.own = saved.own.filter(function (it) { return it && it.id && it.title; });
    }
    if (Array.isArray(saved.deleted)) state.deleted = saved.deleted;
    if (Array.isArray(saved.bin)) {
      state.bin = saved.bin.filter(function (it) { return it && it.id && it.title; });
    }
    if (saved.imported) state.imported = true;
  }

  function readSpace() {
    var raw = null;
    try { raw = localStorage.getItem(SPACE_KEY); } catch (e) {}
    if (!raw) return null;
    var env;
    try { env = JSON.parse(raw); } catch (e) { return null; }
    if (!env || !env.ciphertext || !env.salt || !env.iv) return null;
    return env;
  }

  function writeSpace(env) {
    try {
      localStorage.setItem(SPACE_KEY, JSON.stringify(env));
      return true;
    } catch (e) {
      return false;
    }
  }

  /* the name typed on a device without a space is kept until the space is
     made, so a reload in the middle of setup does not ask for it again */
  var PENDING_KEY = 'vault:pending';

  function readPending() {
    try { return localStorage.getItem(PENDING_KEY) || ''; } catch (e) { return ''; }
  }

  function writePending(name) {
    try {
      if (name) localStorage.setItem(PENDING_KEY, name);
      else localStorage.removeItem(PENDING_KEY);
    } catch (e) {}
  }

  // what a space holds: the name kept with it, and the list
  function spacePayload() {
    return { user: spaceUser, imported: !!state.imported, overrides: state.overrides, own: state.own, deleted: state.deleted, bin: state.bin };
  }

  // a new device makes its own space: its own salt, its own code, its own list
  function createSpace(code, user) {
    var salt = bytesToB64(crypto.getRandomValues(new Uint8Array(16)));
    // the owner's space (its code also opens the shared list) starts at WAAD
    // when the old name was never really his; anyone else keeps what they typed
    spaceUser = repoKey ? (OLD_NAMES.indexOf(String(user || '').replace(/\s+/g, ' ').trim().toLowerCase()) >= 0 ? OWNER_NAME : String(user).trim().slice(0, 32)) : (user || '');
    return deriveKey(code, salt, ITERATIONS).then(function (key) {
      return encryptJSON(key, spacePayload()).then(function (box) {
        dataKey = key;
        var env = { v: 1, iterations: ITERATIONS, salt: salt, iv: box.iv, ciphertext: box.ciphertext };
        if (!writeSpace(env)) setHint('Could not save on this device\nPrivate browsing?');
        else setHint('');
        return env;
      });
    });
  }

  function openSpace(code, env) {
    return deriveKey(code, env.salt, env.iterations).then(function (key) {
      return decryptJSON(key, env.iv, env.ciphertext).then(function (payload) {
        dataKey = key;
        applyState(payload);
        return key;
      });
    });
  }

  /* one-time tidy, for the owner's own space only: the space whose code also
     opens the shared list. A space made before the name existed has none, or
     still carries the old one; it becomes WAAD. Everyone else keeps the name
     they typed, and the owner can still change his by tapping it. */
  var OWNER_NAME = 'WAAD';
  var OLD_NAMES = ['', 'younis', 'younis salah'];

  function tidyOwnerName() {
    if (spaceUser === OWNER_NAME) return;
    if (OLD_NAMES.indexOf(String(spaceUser || '').replace(/\s+/g, ' ').trim().toLowerCase()) < 0) return;
    spaceUser = OWNER_NAME;
    saveState();
  }

  function showCode() {
    phase = 'code';
    pendingCode = '';
    pendingUser = '';
    setHint('');
    if (nameInput) nameInput.hidden = true;
    entry = '';
    paintEntry();
  }

  function renderUser() {
    if (!userEl) return;
    userEl.textContent = spaceUser || '';
    userEl.hidden = !spaceUser;
  }

  // the name in the header is the only label on the page: tapping it renames
  if (userEl) {
    userEl.addEventListener('click', function () {
      if (!dataKey || !userEl.parentNode) return;
      var field = document.createElement('input');
      field.className = 'bar__rename';
      field.type = 'text';
      field.value = spaceUser || '';
      field.setAttribute('aria-label', 'Your name');
      field.setAttribute('autocomplete', 'off');
      field.setAttribute('spellcheck', 'false');
      userEl.hidden = true;
      userEl.parentNode.insertBefore(field, userEl);
      field.focus();
      try { field.select(); } catch (e) {}

      var done = false;
      function finish(save) {
        if (done) return;
        done = true;
        var next = (field.value || '').replace(/\s+/g, ' ').trim().slice(0, 32);
        if (save && next) {
          spaceUser = next;
          saveState();
        }
        if (field.parentNode) field.parentNode.removeChild(field);
        renderUser();
      }
      field.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); finish(true); }
        else if (e.key === 'Escape') { finish(false); }
      });
      field.addEventListener('blur', function () { finish(true); });
    });
  }

  /* the shared file is read on every open: its tasks join the owner's own
     space once each, and it is never shown as a list. Every space shows what
     it holds itself, so nobody else can open a list that is not theirs. */
  function loadRepo(code) {
    return fetchEnvelope().then(function (shared) {
      if (!shared) return null;
      return deriveKey(code, shared.salt, shared.iterations).then(function (key) {
        return decryptJSON(key, shared.iv, shared.ciphertext).then(function (payload) {
          repoKey = key;
          return { key: key, items: payload && Array.isArray(payload.items) ? payload.items : [] };
        });
      }).catch(function () {
        repoKey = null;
        return null;
      });
    }).catch(function () {
      repoKey = null;
      return null;
    });
  }

  // the space whose code opens the shared file takes its list every time it
  // opens: only the tasks this device does not hold yet are added, and one
  // deleted here stays gone, because its id is kept in state.deleted
  function importShared(shared) {
    if (!shared || !shared.items || !shared.items.length) return;
    var have = {};
    state.own.forEach(function (it) { if (it && it.id) have[it.id] = it; });
    var changed = false;
    shared.items.forEach(function (raw) {
      if (!raw || !raw.id) return;
      if (have[raw.id]) {
        // a task this device already holds: only remember where it came from
        if (!have[raw.id].shared) {
          have[raw.id].shared = true;
          changed = true;
        }
        return;
      }
      if (state.deleted.indexOf(raw.id) >= 0) return;
      state.own.push({
        id: raw.id,
        shared: true,
        section: SECTION_KEYS[raw.section] || raw.section || 'planned',
        title: raw.title || raw.name || '',
        note: raw.note || '',
        href: raw.href || '',
        pinned: !!raw.pinned,
        tagged: !!(raw.tag || raw.tagged)
      });
      changed = true;
    });
    if (!changed && state.imported) return;
    state.imported = true;
    saveState();
  }

  // the build before this one kept one state per code, encrypted with the
  // shared salt: a device moving to its own space carries that state over
  function readLegacy(key) {
    var raw = null;
    try { raw = localStorage.getItem(LEGACY_KEY); } catch (e) {}
    if (!raw) return Promise.resolve();
    var saved;
    try { saved = JSON.parse(raw); } catch (e) { return Promise.resolve(); }
    if (!saved || !saved.ciphertext) return Promise.resolve();
    return decryptJSON(key, saved.iv, saved.ciphertext).then(function (payload) {
      applyState(payload);
      try { localStorage.removeItem(LEGACY_KEY); } catch (e) {}
    }).catch(function () {});
  }

  // the oldest build kept the browser layer in plain text
  function migrateOldState() {
    var raw = null;
    try { raw = localStorage.getItem(OLD_STATE_KEY); } catch (e) {}
    if (!raw) return;
    var saved;
    try { saved = JSON.parse(raw); } catch (e) { return; }
    applyState(saved);
    try { localStorage.removeItem(OLD_STATE_KEY); } catch (e) {}
    saveState();
  }

  function saveState() {
    if (!dataKey) return;
    encryptJSON(dataKey, spacePayload())
      .then(function (box) {
        var env = readSpace();
        if (!env) return;
        env.iv = box.iv;
        env.ciphertext = box.ciphertext;
        writeSpace(env);
      })
      .catch(function () {});
  }

  function newId() {
    return 'u-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
  }

  function merge() {
    GROUPS.forEach(function (group) {
      var items = [];

      repoItems.forEach(function (raw) {
        if (!raw || !raw.id) return;
        if (state.deleted.indexOf(raw.id) >= 0) return;
        var ov = state.overrides[raw.id] || {};
        // a move is kept the same way as pin and tag: an override on the repo task
        var section = ov.section || raw.section;
        var key = SECTION_KEYS[section] || section;
        if (key !== group.key) return;
        items.push({
          id: raw.id,
          src: 'repo',
          name: raw.title || raw.name || '',
          note: raw.note || '',
          href: raw.href || '',
          pinned: 'pinned' in ov ? !!ov.pinned : !!raw.pinned,
          tagged: 'tagged' in ov ? !!ov.tagged : !!raw.tag
        });
      });

      state.own.forEach(function (own) {
        var key = SECTION_KEYS[own.section] || own.section;
        if (key !== group.key) return;
        items.push({
          id: own.id,
          src: 'own',
          name: own.title,
          note: own.note || '',
          href: own.href || '',
          pinned: !!own.pinned,
          tagged: !!own.tagged
        });
      });

      items.sort(function (a, b) {
        if (!!a.pinned === !!b.pinned) return 0;
        return a.pinned ? -1 : 1;
      });

      group.items = items;
    });
  }

  function setFlag(item, flag, value) {
    if (item.src === 'repo') {
      var ov = state.overrides[item.id] || (state.overrides[item.id] = {});
      ov[flag] = value;
    } else {
      state.own.forEach(function (own) {
        if (own.id === item.id) own[flag] = value;
      });
    }
    saveState();
    merge();
    render();
  }

  /* ---------- the bin ----------
     a deleted task is never gone on the spot: it moves to the bin with the day
     it left, and only 60 days there make it disappear for good. It is kept
     inside this device's own encrypted space, like everything else here, and a
     binned task that came from the shared list stays in state.deleted, so the
     next open does not hand it back. */

  var BIN_DAYS = 60;

  function daysLeft(entry) {
    var t = Date.parse(entry.deleted_at || '');
    if (isNaN(t)) return BIN_DAYS;
    var left = Math.ceil((t + BIN_DAYS * 86400000 - Date.now()) / 86400000);
    return Math.max(0, Math.min(BIN_DAYS, left));
  }

  function removeItem(item, sectionKey) {
    var shared = item.src === 'repo' || state.own.some(function (own) {
      return own.id === item.id && own.shared;
    });

    var entry = {
      id: item.id,
      src: item.src === 'repo' ? 'repo' : 'own',
      shared: !!shared,
      section: SECTION_KEYS[sectionKey] || sectionKey || 'planned',
      title: item.name || '',
      note: item.note || '',
      href: item.href || '',
      pinned: !!item.pinned,
      tagged: !!item.tagged,
      deleted_at: new Date().toISOString()
    };

    state.bin = state.bin.filter(function (it) { return it.id !== entry.id; });
    state.bin.push(entry);

    if (item.src === 'repo') {
      if (state.deleted.indexOf(item.id) < 0) state.deleted.push(item.id);
    } else {
      // a task that came from the shared list is remembered as deleted here,
      // so the next open does not hand it back
      if (entry.shared && state.deleted.indexOf(item.id) < 0) state.deleted.push(item.id);
      state.own = state.own.filter(function (own) { return own.id !== item.id; });
    }
    saveState();
    merge();
    render();
    renderBinCount();
  }

  // 60 days old: out of the bin for good. A shared id stays in state.deleted
  // for ever, so the sync can never bring it back either.
  function purgeBin() {
    var now = Date.now();
    var kept = state.bin.filter(function (entry) {
      var t = Date.parse(entry.deleted_at || '');
      if (isNaN(t)) return true; // an entry with no date is only dropped by hand
      return t + BIN_DAYS * 86400000 > now;
    });
    if (kept.length === state.bin.length) return;
    state.bin = kept;
    saveState();
    renderBinCount();
  }

  function restoreFromBin(entry) {
    state.bin = state.bin.filter(function (it) { return it.id !== entry.id; });

    var at = state.deleted.indexOf(entry.id);
    if (at >= 0) state.deleted.splice(at, 1);

    var here = state.own.some(function (own) { return own.id === entry.id; });
    var inRepo = repoItems.some(function (raw) { return raw && raw.id === entry.id; });
    if (!here && (entry.src !== 'repo' || !inRepo)) {
      state.own.push({
        id: entry.id,
        shared: !!entry.shared,
        section: entry.section || 'planned',
        title: entry.title || '',
        note: entry.note || '',
        href: entry.href || '',
        pinned: !!entry.pinned,
        tagged: !!entry.tagged
      });
    }

    // open the section it went back to, so the card is in front of him again
    if (entry.section) foldersEl.dataset.open = entry.section;

    saveState();
    merge();
    render();
    renderBinCount();
  }

  function dropFromBin(entry) {
    state.bin = state.bin.filter(function (it) { return it.id !== entry.id; });
    if (entry.shared && state.deleted.indexOf(entry.id) < 0) state.deleted.push(entry.id);
    saveState();
    renderBinCount();
  }

  function emptyBin() {
    state.bin.forEach(function (entry) {
      if (entry.shared && state.deleted.indexOf(entry.id) < 0) state.deleted.push(entry.id);
    });
    state.bin = [];
    saveState();
    merge();
    render();
    renderBinCount();
  }

  function addItem(group, title, note) {
    state.own.push({
      id: newId(),
      section: group.key,
      title: title,
      note: note || '',
      pinned: false,
      tagged: false
    });
    saveState();
    merge();
    render();
  }

  /* ---------- move a task to another section ---------- */

  function sectionByKey(key) {
    for (var i = 0; i < GROUPS.length; i++) {
      if (GROUPS[i].key === key) return GROUPS[i];
    }
    return null;
  }

  function findCard(sectionKey, id) {
    var cards = foldersEl.querySelectorAll('.folder[data-key="' + sectionKey + '"] .file');
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].dataset.id === id) return cards[i];
    }
    return null;
  }

  function applyMove(item, destKey) {
    if (item.src === 'repo') {
      var ov = state.overrides[item.id] || (state.overrides[item.id] = {});
      ov.section = destKey;
    } else {
      state.own.forEach(function (own) {
        if (own.id === item.id) own.section = destKey;
      });
    }
    saveState();
    merge();
    render();
  }

  // the light bar from the unlock, held inside the card's own box
  function cardSweep(card) {
    var rect = card.getBoundingClientRect();
    var frame = el('div', 'cardwipe');
    frame.style.left = rect.left + 'px';
    frame.style.top = rect.top + 'px';
    frame.style.width = rect.width + 'px';
    frame.style.height = rect.height + 'px';
    frame.style.borderRadius = window.getComputedStyle(card).borderRadius;
    frame.appendChild(el('div', 'cardwipe__bar'));
    document.body.appendChild(frame);
    return frame;
  }

  function startMove(item, group, destKey) {
    if (reduceMotion) {
      applyMove(item, destKey);
      return;
    }

    var card = findCard(group.key, item.id);
    if (!card) {
      applyMove(item, destKey);
      return;
    }

    var frame = cardSweep(card);
    card.classList.add('is-wiping-out');

    var done = false;
    function go() {
      if (done) return;
      done = true;
      if (frame.parentNode) frame.parentNode.removeChild(frame);
      // the card stays clipped while its slot closes, so it never flashes back
      collapseSlot(card, function () { applyMove(item, destKey); });
    }

    frame.addEventListener('animationend', go, { once: true });
    window.setTimeout(go, 460);
  }

  // close the gap the card leaves, so the rest of the list slides instead of jumping
  function collapseSlot(card, next) {
    var li = card.parentNode;
    if (!li) { next(); return; }
    var height = li.getBoundingClientRect().height;
    li.style.overflow = 'hidden';
    li.style.maxHeight = height + 'px';
    void li.offsetHeight;
    li.style.transition = 'max-height .26s cubic-bezier(.22,.75,.2,1), opacity .26s ease';
    li.style.maxHeight = '0px';
    li.style.opacity = '0';
    window.setTimeout(next, 280);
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
    { action: 'tag', label: 'Tag' },
    { action: 'move', label: 'Move' }
  ].forEach(function (entry) {
    var b = el('button', 'menu__item');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.dataset.action = entry.action;
    b.textContent = entry.label;
    if (entry.action === 'move') {
      b.setAttribute('aria-haspopup', 'true');
      b.setAttribute('aria-expanded', 'false');
    }
    menu.appendChild(b);
  });

  document.body.appendChild(menu);

  // Move opens a second panel with the sections the task is not in
  var submenu = el('div', 'menu menu--sub');
  submenu.id = 'submenu';
  submenu.setAttribute('role', 'menu');
  submenu.hidden = true;
  document.body.appendChild(submenu);

  var picked = null;

  function groupFor(card) {
    var folder = card.closest('.folder');
    if (!folder) return null;
    for (var i = 0; i < GROUPS.length; i++) {
      if (GROUPS[i].key === folder.dataset.key) return GROUPS[i];
    }
    return null;
  }

  function closeSubmenu() {
    if (submenu.hidden) return;
    submenu.hidden = true;
    var open = menu.querySelector('.menu__item[aria-expanded="true"]');
    if (open) open.setAttribute('aria-expanded', 'false');
  }

  function closeMenu() {
    closeSubmenu();
    if (menu.hidden) return;
    menu.hidden = true;
    picked = null;
  }

  function openSubmenu(anchor, currentKey) {
    submenu.innerHTML = '';

    var label = el('p', 'menu__label');
    label.textContent = 'Move to';
    submenu.appendChild(label);

    GROUPS.forEach(function (group) {
      if (group.key === currentKey) return;
      var b = el('button', 'menu__item');
      b.type = 'button';
      b.setAttribute('role', 'menuitem');
      b.dataset.section = group.key;
      b.textContent = group.name;
      submenu.appendChild(b);
    });

    submenu.style.left = '0px';
    submenu.style.top = '0px';
    submenu.style.width = '';
    submenu.hidden = false;

    var menuBox = menu.getBoundingClientRect();
    var itemBox = anchor.getBoundingClientRect();
    var gap = 8;
    var narrow = window.innerWidth < 640;
    // on a phone the picker opens under the item, as wide as the menu
    if (narrow) submenu.style.width = menuBox.width + 'px';

    var box = submenu.getBoundingClientRect();
    var left;
    var top;

    if (narrow) {
      left = menuBox.left;
      top = itemBox.bottom + 4;
      if (top + box.height > window.innerHeight - 8) {
        top = Math.max(8, itemBox.top - box.height - 4);
      }
    } else {
      left = menuBox.right + gap;
      if (left + box.width > window.innerWidth - 8) left = menuBox.left - box.width - gap;
      if (left < 8) left = Math.max(8, window.innerWidth - box.width - 8);
      top = itemBox.top;
      if (top + box.height > window.innerHeight - 8) {
        top = Math.max(8, window.innerHeight - box.height - 8);
      }
    }

    submenu.style.left = Math.round(left) + 'px';
    submenu.style.top = Math.round(top) + 'px';
    anchor.setAttribute('aria-expanded', 'true');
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

    // Move keeps the menu open and lists the other sections beside it
    if (action === 'move') {
      if (btn.getAttribute('aria-expanded') === 'true') {
        closeSubmenu();
      } else {
        openSubmenu(btn, group.key);
      }
      return;
    }

    closeMenu();

    if (action === 'delete') {
      removeItem(item, group.key);
    } else if (action === 'pin') {
      setFlag(item, 'pinned', true);
    } else if (action === 'tag') {
      setFlag(item, 'tagged', !item.tagged);
    }
  });

  submenu.addEventListener('click', function (e) {
    var btn = e.target.closest('.menu__item');
    if (!btn || !picked) return;
    var dest = btn.dataset.section;
    var group = picked.group;
    var item = picked.item;
    closeMenu();
    if (!dest || dest === group.key || !sectionByKey(dest)) return;
    startMove(item, group, dest);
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
    if (menu.hidden) return;
    if (menu.contains(e.target) || submenu.contains(e.target)) return;
    closeMenu();
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeMenu();
  });
  window.addEventListener('resize', closeMenu);
  window.addEventListener('scroll', closeMenu, true);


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

    var note = (noteField.value || '').trim();

    addItem(group, name, note);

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

  /* ---------- the bin panel ---------- */

  var binBtn = document.getElementById('binBtn');
  var binCountEl = document.getElementById('binCount');

  var binPanel = el('div', 'binpanel');
  binPanel.id = 'binPanel';
  binPanel.setAttribute('role', 'dialog');
  binPanel.setAttribute('aria-modal', 'true');
  binPanel.setAttribute('aria-label', 'Bin');
  binPanel.hidden = true;

  var binBox = el('div', 'binpanel__box');

  var binHead = el('div', 'binpanel__head');
  var binTitle = el('h2', 'binpanel__title');
  binTitle.textContent = 'Bin';
  var binNote = el('p', 'binpanel__note');
  binNote.textContent = 'Deleted tasks wait here ' + BIN_DAYS + ' days';
  var binClose = el('button', 'binpanel__close');
  binClose.type = 'button';
  binClose.textContent = 'Close';
  binHead.appendChild(binTitle);
  binHead.appendChild(binNote);
  binHead.appendChild(binClose);

  var binList = el('ul', 'binpanel__list');

  var binEmptyText = el('p', 'binpanel__nothing');
  binEmptyText.textContent = 'The bin is empty';

  var binFoot = el('div', 'binpanel__foot');
  var binEmptyBtn = el('button', 'binpanel__empty');
  binEmptyBtn.type = 'button';
  binEmptyBtn.textContent = 'Empty bin';
  binFoot.appendChild(binEmptyBtn);

  binBox.appendChild(binHead);
  binBox.appendChild(binList);
  binBox.appendChild(binEmptyText);
  binBox.appendChild(binFoot);
  binPanel.appendChild(binBox);
  document.body.appendChild(binPanel);

  function binDate(iso) {
    var t = Date.parse(iso || '');
    if (isNaN(t)) return '';
    var when = new Date(t);
    try {
      return when.toLocaleDateString('en-GB', {
        timeZone: 'Africa/Cairo',
        day: '2-digit',
        month: 'short'
      });
    } catch (e) {
      return when.toLocaleDateString();
    }
  }

  function renderBinCount() {
    if (!binCountEl) return;
    var n = state.bin.length;
    binCountEl.textContent = n ? String(n) : '';
    binCountEl.hidden = !n;
  }

  function entryById(id) {
    for (var i = 0; i < state.bin.length; i++) {
      if (state.bin[i].id === id) return state.bin[i];
    }
    return null;
  }

  function renderBin() {
    binList.innerHTML = '';

    if (!state.bin.length) {
      binEmptyText.hidden = false;
      binFoot.hidden = true;
      return;
    }
    binEmptyText.hidden = true;
    binFoot.hidden = false;

    state.bin.slice().sort(function (a, b) {
      return (Date.parse(b.deleted_at || 0) || 0) - (Date.parse(a.deleted_at || 0) || 0);
    }).forEach(function (entry) {
      var li = el('li', 'binitem');

      var text = el('div', 'binitem__text');
      var name = el('span', 'binitem__name');
      name.textContent = entry.title || '(untitled)';
      var meta = el('span', 'binitem__meta');
      var left = daysLeft(entry);
      var day = binDate(entry.deleted_at);
      meta.textContent = (day ? 'Deleted ' + day + ' \u00b7 ' : '') +
        left + (left === 1 ? ' day left' : ' days left');
      text.appendChild(name);
      text.appendChild(meta);

      var actions = el('div', 'binitem__actions');

      var back = el('button', 'binitem__btn binitem__btn--restore');
      back.type = 'button';
      back.dataset.action = 'restore';
      back.dataset.id = entry.id;
      back.textContent = 'Restore';

      var gone = el('button', 'binitem__btn');
      gone.type = 'button';
      gone.dataset.action = 'drop';
      gone.dataset.id = entry.id;
      gone.textContent = 'Delete';

      actions.appendChild(back);
      actions.appendChild(gone);
      li.appendChild(text);
      li.appendChild(actions);
      binList.appendChild(li);
    });
  }

  function openBin() {
    if (!dataKey) return;
    purgeBin();
    renderBin();
    binPanel.hidden = false;
    if (binBtn) binBtn.setAttribute('aria-expanded', 'true');
  }

  function closeBin() {
    if (binPanel.hidden) return;
    binPanel.hidden = true;
    // the titles do not stay in the page once the panel is shut: a locked
    // screen must not keep them behind it
    binList.innerHTML = '';
    if (binBtn) binBtn.setAttribute('aria-expanded', 'false');
  }

  if (binBtn) {
    binBtn.setAttribute('aria-expanded', 'false');
    binBtn.addEventListener('click', function () {
      if (binPanel.hidden) openBin();
      else closeBin();
    });
  }
  binClose.addEventListener('click', closeBin);
  binPanel.addEventListener('click', function (e) {
    if (e.target === binPanel) closeBin();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeBin();
  });

  binList.addEventListener('click', function (e) {
    var btn = e.target.closest('.binitem__btn');
    if (!btn) return;
    var entry = entryById(btn.dataset.id);
    if (!entry) return;

    if (btn.dataset.action === 'restore') {
      restoreFromBin(entry);
      renderBin();
      return;
    }

    // out of the bin for good: two taps, like Switch, because it cannot be undone
    if (btn.dataset.armed !== 'yes') {
      btn.dataset.armed = 'yes';
      btn.textContent = 'Sure?';
      window.setTimeout(function () {
        if (btn.dataset.armed !== 'yes') return;
        btn.dataset.armed = '';
        btn.textContent = 'Delete';
      }, 3200);
      return;
    }
    btn.dataset.armed = '';
    dropFromBin(entry);
    renderBin();
  });

  var emptyArmed = 0;
  binEmptyBtn.addEventListener('click', function () {
    if (!state.bin.length) return;
    if (Date.now() - emptyArmed > 3000) {
      emptyArmed = Date.now();
      binEmptyBtn.textContent = 'Sure?';
      window.setTimeout(function () {
        if (Date.now() - emptyArmed < 3000) return;
        binEmptyBtn.textContent = 'Empty bin';
      }, 3200);
      return;
    }
    emptyArmed = 0;
    binEmptyBtn.textContent = 'Empty bin';
    emptyBin();
    renderBin();
  });

  /* ---------- backup ---------- */


  var exportBtn = document.getElementById('exportBtn');
  var importBtn = document.getElementById('importBtn');
  var importFile = document.getElementById('importFile');

  function flash(btn, text) {
    if (!btn) return;
    if (!btn.dataset.label) btn.dataset.label = btn.textContent;
    btn.textContent = text;
    window.clearTimeout(btn.flashTimer);
    btn.flashTimer = window.setTimeout(function () {
      btn.textContent = btn.dataset.label;
    }, 1600);
  }

  function backup() {
    var data = {
      app: 'vault',
      v: 1,
      exported_at: new Date().toISOString(),
      user: spaceUser,
      state: { overrides: state.overrides, own: state.own, deleted: state.deleted, bin: state.bin },
      repo: repoItems
    };
    var blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = 'vault-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    if (a.parentNode) a.parentNode.removeChild(a);
    window.setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function restore(data) {
    if (!data || typeof data !== 'object') return false;
    var next = { overrides: {}, own: [], deleted: [], bin: [] };
    var shared = [];

    if (data.state && typeof data.state === 'object') {
      if (data.state.overrides && typeof data.state.overrides === 'object') next.overrides = data.state.overrides;
      if (Array.isArray(data.state.own)) {
        next.own = data.state.own.filter(function (it) { return it && it.id && it.title; });
      }
      if (Array.isArray(data.state.deleted)) next.deleted = data.state.deleted;
      if (Array.isArray(data.state.bin)) {
        next.bin = data.state.bin.filter(function (it) { return it && it.id && it.title; });
      }
      if (Array.isArray(data.repo)) shared = data.repo;
    } else if (Array.isArray(data.items)) {
      // a plain list: every task becomes one of this device's own
      repoItems.forEach(function (it) { if (it && it.id) next.deleted.push(it.id); });
      next.own = data.items
        .filter(function (it) { return it && (it.title || it.name); })
        .map(function (it) {
          return {
            id: it.id || newId(),
            section: SECTION_KEYS[it.section] || it.section || 'planned',
            title: it.title || it.name,
            note: it.note || '',
            href: it.href || '',
            pinned: !!it.pinned,
            tagged: !!(it.tagged || it.tag)
          };
        });
    } else {
      return false;
    }

    if (typeof data.user === 'string' && data.user) spaceUser = data.user;
    state = next;
    repoItems = shared;
    saveState();
    merge();
    render();
    return true;
  }

  if (exportBtn) {
    exportBtn.addEventListener('click', function () {
      if (!dataKey) return;
      backup();
      flash(exportBtn, 'Saved');
    });
  }

  if (importBtn && importFile) {
    importBtn.addEventListener('click', function () { importFile.click(); });
    importFile.addEventListener('change', function () {
      var file = importFile.files && importFile.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        var data = null;
        try { data = JSON.parse(String(reader.result)); } catch (e) { data = null; }
        flash(importBtn, restore(data) ? 'Imported' : 'Bad file');
        importFile.value = '';
      };
      reader.onerror = function () {
        flash(importBtn, 'Bad file');
        importFile.value = '';
      };
      reader.readAsText(file);
    });
  }

  // the ciphertext can be prefetched (it says nothing without the code), but
  // the app always starts locked: the code is the only way in
  merge();
  render();
  renderBinCount();
  fetchEnvelope();
  paintEntry();
  window.setTimeout(flushOutbox, 1500);
  // a device that already has a space asks only for its code; a device without
  // one asks who is here first
  if (readSpace()) {
    showCode();
  } else if (readPending()) {
    pendingUser = readPending();
    showCode();
  } else {
    askName();
  }
})();

/* ---------- installable app ---------- */
(function () {
  var btn = document.getElementById("installBtn");
  var deferred = null;

  window.addEventListener("beforeinstallprompt", function (e) {
    e.preventDefault();
    deferred = e;
    if (btn) btn.hidden = false;
  });

  if (btn) {
    btn.addEventListener("click", function () {
      if (!deferred) return;
      deferred.prompt();
      deferred.userChoice.then(function () {
        deferred = null;
        btn.hidden = true;
      }).catch(function () {});
    });
  }

  window.addEventListener("appinstalled", function () {
    deferred = null;
    if (btn) btn.hidden = true;
  });

  if ("serviceWorker" in navigator) {
    window.addEventListener("load", function () {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    });
  }
})();
