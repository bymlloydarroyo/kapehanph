/* Kapehan PH shared UI: sign in / create account, add + edit cafe form, confirm dialog, toasts, auto sign-out.
   Used by index.html and my-cafes.html. Needs security.js loaded first. */
(function () {
  "use strict";
  var KP = window.KP, $ = function (s, r) { return (r || document).querySelector(s); };
  var el = function (html) { var t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstChild; };
  var wasIn = false, pendingCb = null, mode = "in", busy = false;

  function toast(msg) {
    var t = $("#toast");
    if (!t) { t = el('<div id="toast" role="status" aria-live="polite"></div>'); document.body.append(t); }
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toast.t); toast.t = setTimeout(function () { t.classList.remove("show"); }, 3600);
  }
  function wireDialog(d) {
    d.addEventListener("click", function (e) { if (e.target === d || e.target.closest("[data-close]")) d.close(); });
  }
  function emit() { document.dispatchEvent(new Event("kp:auth")); }

  /* ---------- header ---------- */
  function refresh() {
    var s = KP.session(), a = $("#authBtn"), m = $("#myBtn");
    if (a) a.textContent = s ? "Sign out (" + s.name + ")" : "Sign in";
    if (m) m.hidden = !s;
  }

  /* ---------- sign in / create account ---------- */
  function authDialog() {
    var d = $("#auth");
    if (d) return d;
    d = el('<dialog id="auth" aria-labelledby="authTitle"><button class="x" data-close aria-label="Close">×</button><h2 id="authTitle">Sign in</h2>' +
      '<form id="authForm" novalidate>' +
      '<label id="nameWrap" hidden>Name<input id="a-name" maxlength="40" autocomplete="name"></label>' +
      '<label>Email<input id="a-email" type="email" maxlength="254" autocomplete="email"></label>' +
      '<label>Password<input id="a-pass" type="password" maxlength="128" autocomplete="current-password"></label>' +
      '<p class="hint" id="pwHint" hidden>At least 10 characters with a letter and a number.</p>' +
      '<input class="hp" id="a-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">' +
      '<div class="msg" id="authMsg" role="alert"></div>' +
      '<button class="btn pri" type="submit" id="authGo">Continue</button>' +
      '<button class="btn" type="button" id="authSwap">New here? Create an account</button></form></dialog>');
    document.body.append(d); wireDialog(d);
    $("#authSwap").onclick = function () { setMode(mode === "in" ? "up" : "in"); };
    $("#authForm").onsubmit = async function (e) {
      e.preventDefault(); if (busy) return;
      busy = true; $("#authGo").disabled = true; $("#authMsg").textContent = "";
      var r = mode === "in" ? await KP.signIn($("#a-email").value, $("#a-pass").value)
        : await KP.signUp($("#a-name").value, $("#a-email").value, $("#a-pass").value, $("#a-hp").value);
      busy = false; $("#authGo").disabled = false;
      if (!r.ok) { $("#authMsg").textContent = r.error; $("#a-pass").value = ""; return; }
      $("#authForm").reset(); d.close();
      var s = KP.session(); refresh(); emit();
      if (s) { toast("Welcome, " + s.name); var cb = pendingCb; pendingCb = null; if (cb) cb(); }
    };
    return d;
  }
  function setMode(m) {
    mode = m; $("#authTitle").textContent = m === "in" ? "Sign in" : "Create account";
    $("#nameWrap").hidden = m === "in"; $("#pwHint").hidden = m === "in";
    $("#a-pass").autocomplete = m === "in" ? "current-password" : "new-password";
    $("#authSwap").textContent = m === "in" ? "New here? Create an account" : "Have an account? Sign in";
    $("#authMsg").textContent = "";
  }
  function openAuth(msg) { var d = authDialog(); setMode("in"); $("#authMsg").textContent = msg || ""; d.showModal(); }
  function requireAuth(cb, msg) { if (KP.session()) { cb(); return; } pendingCb = cb; openAuth(msg); }

  /* ---------- add / edit cafe ---------- */
  var pad = function (h) { var m = Math.round((h % 1) * 60); return String(Math.floor(h) % 24).padStart(2, "0") + ":" + String(m).padStart(2, "0"); };
  function cafeForm(existing, done) {
    var d = $("#cafeDlg");
    if (!d) {
      d = el('<dialog id="cafeDlg" aria-labelledby="cafeTitle"><button class="x" data-close aria-label="Close">×</button><h2 id="cafeTitle">Submit a cafe</h2>' +
        '<form id="cafeForm" novalidate>' +
        '<label>Cafe name<input id="c-name" maxlength="60"></label>' +
        '<div class="row"><label>City or province<input id="c-city" maxlength="40" placeholder="e.g. Cebu City"></label><label>Area / street<input id="c-area" maxlength="60"></label></div>' +
        '<div class="row"><label>Opens<input id="c-open" type="time" value="08:00"></label><label>Closes<input id="c-close" type="time" value="21:00"></label></div>' +
        '<label>Short description<textarea id="c-desc" rows="3" maxlength="200"></textarea></label>' +
        '<input class="hp" id="c-hp" name="website" tabindex="-1" autocomplete="off" aria-hidden="true">' +
        '<div class="msg" id="cafeMsg" role="alert"></div>' +
        '<button class="btn pri" type="submit" id="cafeGo">Submit cafe</button></form></dialog>');
      document.body.append(d); wireDialog(d);
    }
    var f = $("#cafeForm"), msg = $("#cafeMsg");
    msg.textContent = ""; f.reset();
    $("#cafeTitle").textContent = existing ? "Edit cafe" : "Submit a cafe";
    $("#cafeGo").textContent = existing ? "Save changes" : "Submit cafe";
    if (existing) {
      $("#c-name").value = existing.name; $("#c-city").value = existing.city; $("#c-area").value = existing.area;
      $("#c-open").value = pad(existing.open); $("#c-close").value = pad(existing.close); $("#c-desc").value = existing.desc;
    }
    f.onsubmit = function (e) {
      e.preventDefault();
      if ($("#c-hp").value) { d.close(); return; }
      var input = { name: $("#c-name").value, city: $("#c-city").value, area: $("#c-area").value, open: $("#c-open").value, close: $("#c-close").value, desc: $("#c-desc").value };
      var r = existing ? KP.cafes.update(existing.id, input) : KP.cafes.add(input);
      if (!r.ok) { msg.textContent = r.error; return; }
      d.close(); toast(existing ? "Changes saved" : "Cafe submitted"); if (done) done(r.cafe);
    };
    d.showModal();
  }

  /* ---------- confirm (optionally asks for the password) ---------- */
  function confirmDlg(o) {
    return new Promise(function (resolve) {
      var d = $("#confirmDlg");
      if (d) d.remove();
      d = el('<dialog id="confirmDlg" aria-labelledby="cfTitle"><h2 id="cfTitle"></h2><p id="cfText"></p>' +
        '<label id="cfPw" hidden>Confirm your password<input id="cf-pass" type="password" maxlength="128" autocomplete="current-password"></label>' +
        '<div class="msg" id="cfMsg" role="alert"></div><div class="acts"><button class="btn" type="button" id="cfNo">Cancel</button><button class="btn danger" type="button" id="cfYes"></button></div></dialog>');
      document.body.append(d);
      $("#cfTitle").textContent = o.title; $("#cfText").textContent = o.text; $("#cfYes").textContent = o.label || "Confirm";
      $("#cfPw").hidden = !o.password;
      var finish = function (v) { d.close(); d.remove(); resolve(v); };
      $("#cfNo").onclick = function () { finish(null); };
      d.addEventListener("cancel", function () { resolve(null); });
      $("#cfYes").onclick = function () {
        if (o.password && !$("#cf-pass").value) { $("#cfMsg").textContent = "Enter your password to continue."; return; }
        finish({ password: $("#cf-pass") ? $("#cf-pass").value : "" });
      };
      d.showModal();
    });
  }

  /* ---------- init: header buttons, idle sign-out ---------- */
  function init() {
    var a = $("#authBtn");
    if (a) a.onclick = function () {
      if (KP.session()) { KP.signOut(); refresh(); emit(); toast("You have been signed out."); } else openAuth();
    };
    wasIn = !!KP.session(); refresh();
    var last = 0;
    ["pointerdown", "keydown"].forEach(function (ev) {
      addEventListener(ev, function () { var n = Date.now(); if (n - last > 20000) { last = n; KP.touch(); } }, { passive: true });
    });
    setInterval(function () {
      var now = !!KP.session();
      if (wasIn && !now) { toast("You were signed out to keep your account safe."); refresh(); emit(); }
      wasIn = now;
    }, 30000);
    addEventListener("storage", function () { refresh(); emit(); });
  }

  KP.ui = { init: init, toast: toast, requireAuth: requireAuth, openAuth: openAuth, cafeForm: cafeForm, confirm: confirmDlg, refresh: refresh };
})();
