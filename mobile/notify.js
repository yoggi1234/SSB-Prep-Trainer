/*
 * Phone notifications: WAT tips, News, App updates.
 *
 * The page decides what to say and when (src/renderer/notify-core.js builds
 * the plan from the WAT model sentences, the news board and Settings); this
 * module only talks to @capacitor/local-notifications:
 *
 *   - one channel, "Tips and news" (default importance),
 *   - the permission prompt (Android 13+), asked once by the page,
 *   - scheduling the plan: the old schedule is cancelled first, every
 *     notification is inexact (isExactNotification: false, allowWhileIdle),
 *     so the app never needs the exact-alarm permission,
 *   - a tap opens the app and hands the notification's extra data to the page.
 *
 * Ids: 70000-78999 are the scheduled plan, 79000+ the ones sent at once.
 * On the desktop none of this exists.
 */
(function () {
  'use strict';

  var SSB = window.SSB || (window.SSB = {});
  var store = SSB.store;
  var net = SSB.net;

  var CHANNEL = 'tips-news';
  var PLAN_KEY = 'ssb-notify-ids';
  var PLAN_FIRST = 70000;
  var PLAN_LAST = 78999;
  var channelMade = null;
  var pendingTap = null;

  function plugin() {
    var P = window.Capacitor && window.Capacitor.Plugins;
    return P && P.LocalNotifications && net.nativeHttp() ? P.LocalNotifications : null;
  }

  function channel() {
    var ln = plugin();
    if (!ln) return Promise.resolve(false);
    if (!channelMade) {
      channelMade = ln.createChannel({
        id: CHANNEL,
        name: 'Tips and news',
        description: 'WAT tips, news lines and app updates',
        importance: 3,
        visibility: 1
      }).then(function () { return true; }, function () { return false; });
    }
    return channelMade;
  }

  // The plan's items ({ id, at, title, body, extra }) as the plugin wants them.
  function toPlugin(n, now) {
    var out = {
      id: n.id,
      title: String(n.title || ''),
      body: String(n.body || ''),
      // Pulled down, a News notification shows the whole headline and where it
      // is from under the short line (owner, 2026-12-12: "3 lines more").
      largeBody: String(n.largeBody || n.body || ''),
      channelId: CHANNEL,
      smallIcon: 'ic_stat_ssb',
      iconColor: '#64bf71',
      autoCancel: true,
      isExactNotification: false,
      extra: n.extra || {}
    };
    if (!now) out.schedule = { at: new Date(n.at), allowWhileIdle: true };
    return out;
  }

  function granted() {
    var ln = plugin();
    if (!ln) return Promise.resolve(false);
    return ln.checkPermissions().then(function (p) { return p && p.display === 'granted'; }, function () { return false; });
  }

  // Cancel what this app scheduled before: the ids it saved, and anything
  // pending in the plan's id range (a plan saved by an older run).
  function cancelPlan() {
    var ln = plugin();
    var ids = store.readJson(PLAN_KEY, []);
    return ln.getPending().then(function (r) {
      (r && r.notifications || []).forEach(function (n) {
        if (n.id >= PLAN_FIRST && n.id <= PLAN_LAST && ids.indexOf(n.id) < 0) ids.push(n.id);
      });
    }, function () {}).then(function () {
      if (!ids.length) return;
      return ln.cancel({ notifications: ids.map(function (id) { return { id: id }; }) }).catch(function () {});
    }).then(function () { store.writeJson(PLAN_KEY, []); });
  }

  (function wireTaps() {
    var ln = plugin();
    if (!ln || !ln.addListener) return;
    try {
      ln.addListener('localNotificationActionPerformed', function (a) {
        var extra = (a && a.notification && a.notification.extra) || {};
        // The page takes it from here once it has booted (window.__ssbNotifyTap);
        // a tap that started the app waits in pendingTap until then.
        if (typeof window.__ssbNotifyTap === 'function') {
          try { window.__ssbNotifyTap(extra); } catch (_) {}
        } else pendingTap = extra;
      });
    } catch (_) {}
  })();

  SSB.notify = {
    api: {
      // { supported, granted } - the page shows the Settings card only when supported.
      notifyStatus: function () {
        if (!plugin()) return Promise.resolve({ supported: false, granted: false });
        return granted().then(function (g) { return { supported: true, granted: g }; });
      },

      // Asks Android for permission (the system prompt on Android 13+; older
      // versions allow notifications by default) and makes the channel.
      notifyPermission: function () {
        var ln = plugin();
        if (!ln) return Promise.resolve({ supported: false, granted: false });
        return ln.requestPermissions().then(function (p) { return p && p.display === 'granted'; }, function () { return false; })
          .then(function (g) { return channel().then(function () { return { supported: true, granted: g }; }); });
      },

      // Replaces the whole schedule with this plan (an empty plan just clears it).
      notifySchedule: function (plan) {
        var ln = plugin();
        if (!ln) return Promise.resolve({ ok: false, error: 'unsupported' });
        var list = (plan || []).filter(function (n) { return n && n.id >= PLAN_FIRST && n.id <= PLAN_LAST && n.at > Date.now(); }).slice(0, 200);
        return granted().then(function (g) {
          if (!g) return cancelPlan().then(function () { return { ok: false, error: 'not-allowed' }; });
          return channel().then(cancelPlan).then(function () {
            if (!list.length) return { ok: true, count: 0 };
            return ln.schedule({ notifications: list.map(function (n) { return toPlugin(n, false); }) }).then(function () {
              store.writeJson(PLAN_KEY, list.map(function (n) { return n.id; }));
              return { ok: true, count: list.length };
            });
          });
        }).catch(function (err) {
          return { ok: false, error: String((err && err.message) || err) };
        });
      },

      // Shows these at once (the news that just came in, an update, the test button).
      notifyNow: function (list) {
        var ln = plugin();
        if (!ln) return Promise.resolve({ ok: false, error: 'unsupported' });
        var items = (list || []).filter(function (n) { return n && n.id >= 79000; });
        return granted().then(function (g) {
          if (!g) return { ok: false, error: 'not-allowed' };
          if (!items.length) return { ok: true, count: 0 };
          return channel().then(function () {
            return ln.schedule({ notifications: items.map(function (n) { return toPlugin(n, true); }) });
          }).then(function () { return { ok: true, count: items.length }; });
        }).catch(function (err) {
          return { ok: false, error: String((err && err.message) || err) };
        });
      },

      // The extra data of a tap that opened the app before the page was ready.
      notifyTapTake: function () {
        var t = pendingTap;
        pendingTap = null;
        return Promise.resolve(t);
      }
    }
  };
})();
