/* Notices window.
 *
 * Tapping the notice strip on Home opens every notice from the app owner in a
 * window over the app; on the master PC the Owner desk opens the same window
 * with a "Preview" ribbon, so the owner sees exactly what phones will show
 * before he publishes.
 *
 *   window.SSB_NOTICES.open(list, opts)     the window, newest notice first
 *   window.SSB_NOTICES.preview(list, opts)  the same window with the ribbon
 *   window.SSB_NOTICES.close()              true when a window was closed
 *   window.SSB_NOTICES.isOpen()             true while a window is up
 *
 * list: [{ text, at }]  text up to 280 letters, at 'YYYY-MM-DD'; anything
 *       without text is skipped, at most 20 are shown.
 * opts: { title, sendLabel, onSend, seenAt, onSeen }  all optional.
 *       onSend   shows the send button; pressing it closes the window first.
 *       seenAt   notices dated after it carry a "New" badge ('' = all new).
 *       onSeen   called with the newest date when open() shows the window
 *                (not for preview(): the owner looking is not a phone seeing).
 *
 * While a window is up its backdrop carries data-ntc-open (app.js's Android
 * Back handler looks for it and calls close()).
 *
 * Every string from the list goes in as text (textContent), never as markup.
 * Plain ES5, no dependencies: it runs in Electron and in old Android WebViews.
 * Classes are prefixed ntc- and styled by notices.css.
 */
(function () {
  'use strict';

  var MAX_ITEMS = 20;
  var MAX_TEXT = 280;
  var DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var SVG_NS = 'http://www.w3.org/2000/svg';

  // Fixed drawings, built with createElementNS (no markup strings at all).
  // The bugle is drawn a little large and fitted into the box by BUGLE_FIT
  // (stroke widened to match, so it is as heavy as the other icons).
  var BUGLE_FIT = { transform: 'translate(12 12) scale(.88) translate(-12.9 -10.1)', 'stroke-width': '2.05' };
  var ICONS = {
    // A bugle sounding: mouthpiece low left, the loop of tubing, the flared
    // bell up to the right and two short marks of the call.
    bugle: [
      ['path', { d: 'M2.5 17.5l1.6-1.6' }, BUGLE_FIT],
      ['path', { d: 'M3.3 16.7l9.2-5.6' }, BUGLE_FIT],
      ['path', { d: 'M12.5 11.1c2.1-.9 3.6-2.6 4.6-5.6l3.4 5.9c-3.1-.2-5.2.4-7 1.7z', fill: 'currentColor', 'fill-opacity': '0.25' }, BUGLE_FIT],
      ['path', { d: 'M6.4 14.8l2 3.4a2.2 2.2 0 0 0 3 .8l2.2-1.3a2.2 2.2 0 0 0 .8-3l-.9-1.6' }, BUGLE_FIT],
      ['path', { d: 'M19.5 3.5l1-1.5M22 6.5l1.4-.6' }, BUGLE_FIT]
    ],
    close: [
      ['path', { d: 'M6 6l12 12M18 6L6 18' }]
    ],
    eye: [
      ['path', { d: 'M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z' }],
      ['circle', { cx: '12', cy: '12', r: '2.8' }]
    ],
    send: [
      ['path', { d: 'M21 3L10.5 13.5' }],
      ['path', { d: 'M21 3l-6.5 18-4-7.5L3 9.5z' }]
    ]
  };

  var cur = null; // the window on screen: { root, card, prev, onKey }
  var uid = 0;

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = String(text);
    return e;
  }

  function icon(name, cls) {
    var s = document.createElementNS(SVG_NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('class', cls || 'ntc-svg');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('focusable', 'false');
    s.setAttribute('fill', 'none');
    s.setAttribute('stroke', 'currentColor');
    s.setAttribute('stroke-width', '1.8');
    s.setAttribute('stroke-linecap', 'round');
    s.setAttribute('stroke-linejoin', 'round');
    var parts = ICONS[name] || [];
    for (var i = 0; i < parts.length; i++) {
      var p = document.createElementNS(SVG_NS, parts[i][0]);
      for (var j = 1; j < parts[i].length; j++) {
        var attrs = parts[i][j];
        for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) p.setAttribute(k, attrs[k]);
      }
      s.appendChild(p);
    }
    return s;
  }

  function validDate(at) {
    var m = DATE_RE.exec(at);
    if (!m) return false;
    var mo = +m[2];
    var d = +m[3];
    return mo >= 1 && mo <= 12 && d >= 1 && d <= 31;
  }

  // '2026-11-29' -> '29 Nov 2026', the same on every phone whatever its locale.
  function niceDate(at) {
    var m = DATE_RE.exec(at);
    return +m[3] + ' ' + MONTHS[+m[2] - 1] + ' ' + m[1];
  }

  // Keep the good entries, newest first. Equal dates keep the list's order
  // (the Owner desk puts a new notice at the top), undated ones go last.
  function clean(list) {
    var out = [];
    if (!list || Object.prototype.toString.call(list) !== '[object Array]') return out;
    for (var i = 0; i < list.length; i++) {
      var b = list[i];
      if (!b || typeof b !== 'object' || typeof b.text !== 'string') continue;
      var text = b.text.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^\s+|\s+$/g, '');
      if (!text) continue;
      if (text.length > MAX_TEXT) text = text.slice(0, MAX_TEXT);
      var at = typeof b.at === 'string' ? b.at.replace(/^\s+|\s+$/g, '') : '';
      out.push({ text: text, at: validDate(at) ? at : '', i: i });
    }
    out.sort(function (a, b) {
      if (a.at !== b.at) return a.at < b.at ? 1 : -1;
      return a.i - b.i;
    });
    return out.slice(0, MAX_ITEMS);
  }

  // A caller's mistake must not leave a broken window behind; report it later.
  function call(fn, arg) {
    if (typeof fn !== 'function') return;
    try {
      fn(arg);
    } catch (err) {
      setTimeout(function () { throw err; }, 0);
    }
  }

  function focusEl(e) {
    if (!e || typeof e.focus !== 'function') return;
    try {
      e.focus({ preventScroll: true });
    } catch (err) {
      try { e.focus(); } catch (err2) { /* nothing focusable */ }
    }
  }

  function focusables(card) {
    var all = card.querySelectorAll('button, [href], input, select, textarea, [tabindex]');
    var out = [];
    for (var i = 0; i < all.length; i++) {
      var e = all[i];
      if (e.disabled || e.getAttribute('tabindex') === '-1') continue;
      if (!e.offsetWidth && !e.offsetHeight) continue;
      out.push(e);
    }
    return out;
  }

  // Tab and Shift+Tab go round the window and never fall back into the app.
  function trapTab(e, card) {
    var list = focusables(card);
    var active = document.activeElement;
    if (!list.length) {
      e.preventDefault();
      focusEl(card);
      return;
    }
    var first = list[0];
    var last = list[list.length - 1];
    var inside = active && card.contains(active);
    if (e.shiftKey) {
      if (!inside || active === first || active === card) {
        e.preventDefault();
        focusEl(last);
      }
    } else if (!inside || active === last) {
      e.preventDefault();
      focusEl(first);
    }
  }

  function teardown(c) {
    window.removeEventListener('keydown', c.onKey, true);
    if (c.root.parentNode) c.root.parentNode.removeChild(c.root);
  }

  function close() {
    if (!cur) return false;
    var c = cur;
    cur = null;
    teardown(c);
    var back = c.prev;
    // The app may have redrawn the screen meanwhile; find the same element again.
    if (back && !document.documentElement.contains(back)) back = back.id ? document.getElementById(back.id) : null;
    if (back && back !== document.body) focusEl(back);
    return true;
  }

  function show(list, opts, isPreview) {
    opts = opts && typeof opts === 'object' ? opts : {};
    var items = clean(list);
    var title = typeof opts.title === 'string' && opts.title.replace(/^\s+|\s+$/g, '') ? opts.title : 'Notices';
    var sendLabel = typeof opts.sendLabel === 'string' && opts.sendLabel.replace(/^\s+|\s+$/g, '') ? opts.sendLabel : 'Send your sets / suggestion';
    var seenAt = typeof opts.seenAt === 'string' ? opts.seenAt : null;

    // One window at a time: a second call replaces the first but still hands
    // focus back to whatever had it before the first one opened.
    var prev = document.activeElement;
    if (cur) {
      prev = cur.prev;
      teardown(cur);
      cur = null;
    }

    uid += 1;
    var titleId = 'ntc-title-' + uid;
    var newCount = 0;

    var root = el('div', 'ntc-root' + (isPreview ? ' ntc-is-preview' : ''));
    // app.js's Android Back handler looks for [data-ntc-open] to know a
    // window is up (SSB_NOTICES.isOpen() says the same).
    root.setAttribute('data-ntc-open', '');
    var card = el('div', 'ntc-card');
    card.setAttribute('role', 'dialog');
    card.setAttribute('aria-modal', 'true');
    card.setAttribute('aria-labelledby', titleId);
    card.setAttribute('tabindex', '-1');

    // Head: bugle, title, count, close.
    var head = el('div', 'ntc-head');
    var badge = el('span', 'ntc-horn');
    badge.appendChild(icon('bugle', 'ntc-svg'));
    var heads = el('div', 'ntc-heads');
    var h = el('h2', 'ntc-title', title);
    h.id = titleId;
    var sub = el('p', 'ntc-sub');
    heads.appendChild(h);
    heads.appendChild(sub);
    var x = el('button', 'ntc-x');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    x.title = 'Close';
    x.appendChild(icon('close', 'ntc-svg'));
    x.addEventListener('click', close);
    head.appendChild(badge);
    head.appendChild(heads);
    head.appendChild(x);
    card.appendChild(head);

    if (isPreview) {
      var rib = el('div', 'ntc-ribbon');
      rib.id = 'ntc-rib-' + uid;
      rib.appendChild(icon('eye', 'ntc-svg'));
      rib.appendChild(el('span', '', 'Preview — this is what phones will see'));
      card.setAttribute('aria-describedby', rib.id);
      card.appendChild(rib);
    }

    // The list scrolls on its own; the head and the send button stay put.
    var bodyEl = el('div', 'ntc-body');
    if (items.length) {
      var ol = el('ol', 'ntc-list');
      for (var i = 0; i < items.length; i++) {
        var it = items[i];
        var isNew = seenAt !== null && it.at !== '' && it.at > seenAt;
        if (isNew) newCount += 1;
        var li = el('li', 'ntc-item' + (isNew ? ' ntc-new' : ''));
        if (it.at || isNew) {
          var meta = el('div', 'ntc-meta');
          if (it.at) {
            var t = el('time', 'ntc-date', niceDate(it.at));
            t.setAttribute('datetime', it.at);
            meta.appendChild(t);
          }
          if (isNew) meta.appendChild(el('span', 'ntc-tag', 'New'));
          li.appendChild(meta);
        }
        li.appendChild(el('p', 'ntc-text', it.text));
        ol.appendChild(li);
      }
      bodyEl.appendChild(ol);
    } else {
      var empty = el('div', 'ntc-empty');
      empty.appendChild(icon('bugle', 'ntc-svg'));
      empty.appendChild(el('p', '', 'No notices yet.'));
      bodyEl.appendChild(empty);
    }
    card.appendChild(bodyEl);

    sub.textContent = !items.length ? 'From the app owner'
      : items.length + (items.length === 1 ? ' notice' : ' notices') + ' from the app owner' + (newCount ? ' · ' + newCount + ' new' : '');

    if (typeof opts.onSend === 'function') {
      var foot = el('div', 'ntc-foot');
      var send = el('button', 'ntc-send');
      send.type = 'button';
      send.appendChild(icon('send', 'ntc-svg'));
      send.appendChild(el('span', '', sendLabel));
      var onSend = opts.onSend;
      send.addEventListener('click', function () {
        close();
        call(onSend);
      });
      foot.appendChild(send);
      card.appendChild(foot);
    }

    root.appendChild(card);

    // Close on a tap on the dim backdrop, but not when a text selection that
    // began inside the card ends outside it.
    var downOnBack = false;
    root.addEventListener(window.PointerEvent ? 'pointerdown' : 'mousedown', function (e) {
      downOnBack = e.target === root;
    });
    root.addEventListener('click', function (e) {
      if (e.target === root && downOnBack) close();
      downOnBack = false;
    });

    var me = { root: root, card: card, prev: prev, onKey: null };
    // Escape closes. Every other key is kept from the app while the window is
    // up (arrow keys would move the Home tiles underneath); the browser's own
    // handling (scrolling, pressing the focused button) still happens.
    me.onKey = function (e) {
      if (cur !== me) return;
      if (e.key === 'Escape' || e.key === 'Esc' || e.keyCode === 27) {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (e.key === 'Tab' || e.keyCode === 9) trapTab(e, card);
      e.stopPropagation();
    };
    window.addEventListener('keydown', me.onKey, true);

    document.body.appendChild(root);
    cur = me;

    // A long list gets a tab stop so it can be scrolled from the keyboard.
    if (bodyEl.scrollHeight > bodyEl.clientHeight + 1) {
      bodyEl.setAttribute('tabindex', '0');
      bodyEl.setAttribute('aria-label', title);
    }
    focusEl(card);

    if (!isPreview && items.length && items[0].at) call(opts.onSeen, items[0].at);
    return card;
  }

  window.SSB_NOTICES = {
    open: function (list, opts) { return show(list, opts, false); },
    preview: function (list, opts) { return show(list, opts, true); },
    close: close,
    isOpen: function () { return !!cur; }
  };
})();
