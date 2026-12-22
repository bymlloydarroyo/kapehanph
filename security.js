/* Kapehan PH security + data layer (runs in the browser).
   - Passwords: PBKDF2-SHA256, 600,000 iterations, random salt per user (old SHA-256 accounts upgrade on next sign in)
   - Sessions: random id, tab-only (sessionStorage), 30 min idle timeout, 8 h maximum, one active session per account
   - Brute force: 5 wrong passwords locks that email with growing delays
   - Input: every field is cleaned and length-limited on the way in AND again when loaded
   - Ownership: edit/remove only works on cafes whose owner id matches the signed-in user
   IMPORTANT: this is a front-end demo. Browser storage can be edited by whoever owns the device, so for a real
   public launch move accounts and cafes to a backend (Supabase / Firebase with row-level rules). See README. */
(function () {
  "use strict";
  var UK = "kp_users", CK = "kp_cafes", LK = "kp_lock", SK = "kp_s";
  var ITER = 600000, IDLE = 30 * 60 * 1000, ABSOLUTE = 8 * 60 * 60 * 1000;
  var enc = new TextEncoder();

  var store = {
    get: function (k, d) { try { var v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set: function (k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del: function (k) { try { localStorage.removeItem(k); } catch (e) {} }
  };
  var sess = {
    get: function (k) { try { return JSON.parse(sessionStorage.getItem(k)); } catch (e) { return null; } },
    set: function (k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
    del: function (k) { try { sessionStorage.removeItem(k); } catch (e) {} }
  };

  var MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" };
  var esc = function (s) { return String(s == null ? "" : s).replace(/[&<>"'`]/g, function (c) { return MAP[c]; }); };
  var clean = function (s, max) {
    return String(s == null ? "" : s).replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, max);
  };
  var b64 = function (u8) { return btoa(String.fromCharCode.apply(null, u8)); };
  var unb64 = function (s) { return Uint8Array.from(atob(s), function (c) { return c.charCodeAt(0); }); };
  var rand = function (n) { return crypto.getRandomValues(new Uint8Array(n)); };
  var hasOwn = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };

  async function derive(pass, salt, iter) {
    var key = await crypto.subtle.importKey("raw", enc.encode(pass), "PBKDF2", false, ["deriveBits"]);
    return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt, iterations: iter }, key, 256));
  }
  function same(a, b) { if (a.length !== b.length) return false; var d = 0; for (var i = 0; i < a.length; i++) d |= a[i] ^ b[i]; return d === 0; }
  async function legacySha(s) {
    var d = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s)));
    return Array.prototype.map.call(d, function (b) { return b.toString(16).padStart(2, "0"); }).join("");
  }

  var COMMON = ["password", "1234567890", "qwertyuiop", "password123", "iloveyou123", "kapehan123", "123456789a"];
  function passwordIssue(p) {
    p = String(p || "");
    if (p.length < 10) return "Use at least 10 characters.";
    if (p.length > 128) return "Password is too long (128 characters max).";
    if (!/[a-z]/i.test(p) || !/\d/.test(p)) return "Include at least one letter and one number.";
    if (COMMON.indexOf(p.toLowerCase()) > -1) return "That password is too common.";
    return "";
  }
  function validEmail(e) { return e.length <= 254 && /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(e); }

  /* ---------- one-time migration from the earlier demo keys ---------- */
  (function migrate() {
    var oldU = store.get("users", null), oldC = store.get("userCafes", null);
    if (oldU && !store.get(UK, null)) store.set(UK, oldU);
    if (oldC && !store.get(CK, null)) store.set(CK, oldC);
    store.del("users"); store.del("userCafes"); store.del("session");
  })();

  /* ---------- brute-force protection ---------- */
  function lockMinutes(email) {
    var l = store.get(LK, {})[email];
    return l && l.until > Date.now() ? Math.ceil((l.until - Date.now()) / 60000) : 0;
  }
  function recordFail(email) {
    var L = store.get(LK, {}), now = Date.now();
    Object.keys(L).forEach(function (k) { if (L[k].until && L[k].until < now - 3600000) delete L[k]; });
    var l = L[email] || { n: 0, until: 0 };
    l.n++;
    if (l.n >= 5) l.until = now + Math.min(60, 5 * Math.pow(2, l.n - 5)) * 60000;
    L[email] = l; store.set(LK, L);
  }
  function clearFails(email) { var L = store.get(LK, {}); delete L[email]; store.set(LK, L); }

  /* ---------- sessions ---------- */
  function startSession(email, u) {
    var users = store.get(UK, {}), sid = b64(rand(24)), now = Date.now();
    users[email].sid = sid; store.set(UK, users);
    sess.set(SK, { email: email, uid: u.uid, name: u.name, sid: sid, exp: now + ABSOLUTE, last: now });
  }
  function session() {
    var s = sess.get(SK);
    if (!s) return null;
    var u = store.get(UK, {})[s.email], now = Date.now();
    if (!u || u.sid !== s.sid || now > s.exp || now - s.last > IDLE) { signOut(); return null; }
    return { email: s.email, uid: s.uid, name: s.name };
  }
  function touch() { var s = sess.get(SK); if (s) { s.last = Date.now(); sess.set(SK, s); } }
  function signOut() {
    var s = sess.get(SK);
    if (s) { var users = store.get(UK, {}); if (users[s.email] && users[s.email].sid === s.sid) { users[s.email].sid = null; store.set(UK, users); } }
    sess.del(SK);
  }

  /* ---------- accounts ---------- */
  async function signUp(name, email, pass, honeypot) {
    if (honeypot) return { ok: true };
    email = String(email || "").trim().toLowerCase();
    name = clean(name, 40) || email.split("@")[0].slice(0, 40);
    if (!validEmail(email)) return { ok: false, error: "Enter a valid email address." };
    var pi = passwordIssue(pass); if (pi) return { ok: false, error: pi };
    var users = store.get(UK, {});
    if (hasOwn(users, email)) return { ok: false, error: "We could not create that account. Try signing in instead." };
    var salt = rand(16), hash = await derive(pass, salt, ITER);
    users = store.get(UK, {});
    users[email] = { uid: crypto.randomUUID(), name: name, salt: b64(salt), hash: b64(hash), iter: ITER, sid: null, created: Date.now() };
    store.set(UK, users);
    startSession(email, users[email]);
    return { ok: true };
  }

  var GENERIC = "Email or password is incorrect.";
  async function signIn(email, pass) {
    email = String(email || "").trim().toLowerCase();
    pass = String(pass || "").slice(0, 128);
    var wait = lockMinutes(email);
    if (wait) return { ok: false, error: "Too many attempts. Try again in " + wait + " min." };
    var users = store.get(UK, {}), u = hasOwn(users, email) ? users[email] : null, good = false;
    if (u && u.salt) good = same(await derive(pass, unb64(u.salt), u.iter || ITER), unb64(u.hash));
    else if (u && u.h) good = (await legacySha(pass)) === u.h;
    else await derive(pass, rand(16), ITER); /* keep timing similar when the email is unknown */
    if (!good) { recordFail(email); return { ok: false, error: GENERIC }; }
    clearFails(email);
    users = store.get(UK, {}); u = users[email];
    if (!u.salt) { /* upgrade an old account to PBKDF2 and give it an owner id */
      var salt = rand(16);
      u.salt = b64(salt); u.hash = b64(await derive(pass, salt, ITER)); u.iter = ITER; u.uid = u.uid || crypto.randomUUID(); delete u.h;
      var all = store.get(CK, []);
      all.forEach(function (c) { if (c && !c.uid && c.user === u.name) c.uid = u.uid; });
      store.set(CK, all);
    }
    store.set(UK, users);
    startSession(email, u);
    return { ok: true };
  }

  async function deleteAccount(pass) {
    var s = session(); if (!s) return { ok: false, error: "Please sign in first." };
    var users = store.get(UK, {}), u = users[s.email];
    if (!u || !same(await derive(String(pass || "").slice(0, 128), unb64(u.salt), u.iter || ITER), unb64(u.hash))) return { ok: false, error: "Password is incorrect." };
    store.set(CK, store.get(CK, []).filter(function (c) { return c && c.uid !== s.uid; }));
    delete users[s.email]; store.set(UK, users); sess.del(SK);
    return { ok: true };
  }

  /* ---------- cafes ---------- */
  function num(v, lo, hi) { v = +v; return isFinite(v) && v >= lo && v <= hi ? v : null; }
  function sanitizeCafe(r) {
    if (!r || typeof r !== "object") return null;
    var id = typeof r.id === "string" || typeof r.id === "number" ? String(r.id).slice(0, 64) : null;
    if (!id) return null;
    var c = {
      id: "u-" + id.replace(/^u-/, ""), uid: typeof r.uid === "string" ? r.uid.slice(0, 64) : null, user: clean(r.user, 40),
      name: clean(r.name, 60), city: clean(r.city, 40), area: clean(r.area, 60), desc: clean(r.desc, 200),
      open: num(r.open, 0, 24), close: num(r.close, 0, 24), hrs: "", lat: null, lng: null, rating: null, reviews: 0,
      wifi: false, outdoor: false, created: +r.created || 0, updated: +r.updated || 0
    };
    return c.name && c.city ? c : null;
  }
  function validateCafe(i) {
    i = i || {};
    var name = clean(i.name, 60), city = clean(i.city, 40), area = clean(i.area, 60), desc = clean(i.desc, 200);
    var t = function (v) { var m = /^(\d{2}):(\d{2})$/.exec(v || ""); return !m || +m[1] > 23 || +m[2] > 59 ? null : +m[1] + +m[2] / 60; };
    var open = t(i.open), close = t(i.close), bad = function (e) { return { ok: false, error: e }; };
    if (name.length < 2) return bad("Cafe name needs at least 2 characters.");
    if (city.length < 2) return bad("Enter the city or province.");
    if (area.length < 2) return bad("Enter the area or street.");
    if (desc.length < 10) return bad("Description needs at least 10 characters.");
    if (open == null || close == null) return bad("Enter valid opening and closing times.");
    if (open === close) return bad("Opening and closing time cannot be the same.");
    return { ok: true, data: { name: name, city: city, area: area, desc: desc, open: open, close: close } };
  }
  var rawCafes = function () { var a = store.get(CK, []); return Array.isArray(a) ? a : []; };
  function list() { return rawCafes().map(sanitizeCafe).filter(Boolean); }
  function mine() { var s = session(); return s ? list().filter(function (c) { return c.uid === s.uid; }) : []; }
  function add(input) {
    var s = session(); if (!s) return { ok: false, error: "Please sign in first." };
    var v = validateCafe(input); if (!v.ok) return v;
    var all = rawCafes(), own = all.filter(function (c) { return c && c.uid === s.uid; });
    if (own.length >= 30) return { ok: false, error: "You have reached the limit of 30 cafes." };
    var last = own.reduce(function (m, c) { return Math.max(m, +c.created || 0); }, 0);
    if (Date.now() - last < 8000) return { ok: false, error: "Please wait a few seconds before submitting again." };
    var c = Object.assign({ id: "u-" + crypto.randomUUID(), uid: s.uid, user: s.name, created: Date.now(), updated: Date.now() }, v.data);
    all.push(c); store.set(CK, all);
    return { ok: true, cafe: sanitizeCafe(c) };
  }
  function update(id, input) {
    var s = session(); if (!s) return { ok: false, error: "Please sign in first." };
    var v = validateCafe(input); if (!v.ok) return v;
    var all = rawCafes(), c = all.find(function (x) { return x && sanitizeCafe(x) && sanitizeCafe(x).id === id; });
    if (!c || c.uid !== s.uid) return { ok: false, error: "You can only edit your own cafes." };
    Object.assign(c, v.data, { updated: Date.now() }); store.set(CK, all);
    return { ok: true, cafe: sanitizeCafe(c) };
  }
  function remove(id) {
    var s = session(); if (!s) return { ok: false, error: "Please sign in first." };
    var all = rawCafes(), c = all.find(function (x) { return x && sanitizeCafe(x) && sanitizeCafe(x).id === id; });
    if (!c || c.uid !== s.uid) return { ok: false, error: "You can only remove your own cafes." };
    store.set(CK, all.filter(function (x) { return x !== c; }));
    return { ok: true };
  }

  var fmtHour = function (h) { h = h % 24; var m = Math.round((h % 1) * 60), hh = Math.floor(h); return (hh % 12 || 12) + (m ? ":" + String(m).padStart(2, "0") : "") + (hh >= 12 ? " PM" : " AM"); };

  window.KP = {
    esc: esc, clean: clean, store: store, session: session, touch: touch, signUp: signUp, signIn: signIn, signOut: signOut,
    deleteAccount: deleteAccount, passwordIssue: passwordIssue, validEmail: validEmail, fmtHour: fmtHour,
    cafes: { list: list, mine: mine, add: add, update: update, remove: remove }
  };
})();
