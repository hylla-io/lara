/* Lära: the few behaviours the screens need. No library, no inline script. */
(function () {
  "use strict";
  var root = document.documentElement;
  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function all(sel, el) { return Array.prototype.slice.call((el || document).querySelectorAll(sel)); }

  // Appearance, stage palette and accent: chosen once, shared by every screen.
  function apply() {
    var t = get("lara-theme"), s = get("lara-stage"), a = get("lara-accent");
    if (t === "light" || t === "dark") root.dataset.theme = t; else delete root.dataset.theme;
    if (s && s !== "classic") root.dataset.stage = s; else delete root.dataset.stage;
    if (a && a !== "blue") root.dataset.accent = a; else delete root.dataset.accent;
  }
  apply();

  function ready(fn) { if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", fn); else fn(); }

  ready(function () {
    // Mark the saved choices on their buttons.
    [["lara-theme", "system"], ["lara-stage", "classic"], ["lara-accent", "blue"]].forEach(function (p) {
      var v = get(p[0]) || p[1];
      all('[data-pref="' + p[0] + '"]').forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.v === v)); });
    });

    // ---- the menu ----
    var menu = document.getElementById("menu"), scrim = document.getElementById("scrim"), opener = null;
    function openMenu(btn) {
      if (!menu) return;
      opener = btn;
      var side = btn.dataset.side || "";
      menu.classList.toggle("right", side.indexOf("left") < 0 && btn.classList.contains("float"));
      menu.hidden = false; if (scrim) scrim.hidden = false;
      btn.setAttribute("aria-expanded", "true");
      var f = menu.querySelector("a[aria-current],button,a[href]"); if (f) f.focus({ preventScroll: true });
    }
    function closeMenu() {
      if (!menu || menu.hidden) return;
      menu.hidden = true; if (scrim) scrim.hidden = true;
      if (opener) { opener.setAttribute("aria-expanded", "false"); opener.focus({ preventScroll: true }); }
    }
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") closeMenu(); });
    if (scrim) scrim.addEventListener("click", closeMenu);

    // ---- the floating button: tap opens, drag moves it to the nearest corner ----
    all(".menu-btn").forEach(function (btn) {
      if (btn.classList.contains("float")) {
        var saved = get("lara-menu-side"); if (saved) btn.dataset.side = saved;
        var start = null, moved = false;
        btn.addEventListener("pointerdown", function (e) {
          start = { x: e.clientX, y: e.clientY }; moved = false;
          try { btn.setPointerCapture(e.pointerId); } catch (x) {}
        });
        btn.addEventListener("pointermove", function (e) {
          if (!start) return;
          var dx = e.clientX - start.x, dy = e.clientY - start.y;
          if (!moved && Math.abs(dx) + Math.abs(dy) < 8) return;
          moved = true; btn.classList.add("dragging");
          btn.style.transform = "translate(" + dx + "px," + dy + "px) scale(1.08)";
        });
        btn.addEventListener("pointerup", function (e) {
          if (!start) return;
          btn.classList.remove("dragging"); btn.style.transform = "";
          if (moved) {
            var box = btn.parentElement.getBoundingClientRect();
            var left = e.clientX < box.left + box.width / 2, bottom = e.clientY > box.top + box.height / 2;
            var side = (bottom ? "bottom-" : "") + (left ? "left" : "right");
            if (side === "right") side = ""; if (side === "") delete btn.dataset.side; else btn.dataset.side = side;
            set("lara-menu-side", side);
            btn.dataset.moved = "1";
          }
          start = null;
        });
      }
      btn.addEventListener("click", function () {
        if (btn.dataset.moved === "1") { btn.dataset.moved = ""; return; }
        if (menu && menu.hidden) openMenu(btn); else closeMenu();
      });
    });
    // a screen drawn with the menu already open
    if (menu && !menu.hidden) { var b = document.querySelector(".menu-btn"); if (b) { opener = b; b.setAttribute("aria-expanded", "true"); } }

    document.addEventListener("click", function (e) {
      var t = e.target.closest ? e.target : null; if (!t) return;

      // one of a few (option 1's depth switch); data-pane shows the matching block
      var sb = t.closest(".seg button,.tools .tool,.toolpill .tool[data-kind=tool],.swatches .sw");
      if (sb) {
        var g = sb.closest(".seg,.tools,.toolpill,.swatches");
        all("button", g).forEach(function (x) { if (x.closest(".seg,.tools,.toolpill,.swatches") === g && (!x.dataset.kind || x.dataset.kind === sb.dataset.kind)) x.setAttribute("aria-pressed", String(x === sb)); });
        if (sb.dataset.pane && g.dataset.panes) {
          all("[data-pane-of=\"" + g.dataset.panes + "\"]").forEach(function (p) { p.hidden = p.dataset.paneName !== sb.dataset.pane; });
        }
        if (sb.dataset.pref) { set(sb.dataset.pref, sb.dataset.v); apply(); }
        return;
      }

      // a switch
      var sw = t.closest("[role=switch]");
      if (sw) {
        var on = sw.getAttribute("aria-checked") !== "true";
        sw.setAttribute("aria-checked", String(on));
        if (sw.dataset.zen !== undefined) { all(".toolpill").forEach(function (p) { p.hidden = on; }); set("lara-zen", on ? "1" : "0"); }
        return;
      }

      // a single choice in a list; the primary button takes its label and price
      var ch = t.closest(".choice [role=radio]");
      if (ch) {
        var list = ch.closest(".choice");
        all("[role=radio]", list).forEach(function (x) { x.setAttribute("aria-checked", String(x === ch)); });
        var go = list.dataset.go && document.getElementById(list.dataset.go);
        if (go && ch.dataset.label) go.innerHTML = ch.dataset.label + (ch.dataset.cost ? ' <span class="cost">' + ch.dataset.cost + "</span>" : "");
        var np = document.getElementById("np-name");
        if (np && ch.dataset.name) { np.textContent = ch.dataset.name; var nd = document.getElementById("np-note"); if (nd) nd.textContent = ch.dataset.note || ""; }
        return;
      }

      // show the next hidden item (hints, one at a time)
      var rv = t.closest("[data-reveal]");
      if (rv) {
        var box = document.getElementById(rv.dataset.reveal);
        var next = box && box.querySelector("[data-step][hidden]");
        if (next) { next.hidden = false; var h = next.querySelector("h3,b,p"); if (h) { h.tabIndex = -1; h.focus({ preventScroll: false }); } }
        var left = box ? box.querySelectorAll("[data-step][hidden]").length : 0;
        var lab = rv.querySelector(".left"); if (lab) lab.textContent = left ? left + " left" : "none left";
        if (!left) rv.disabled = true;
        return;
      }

      // play and pause on the stage
      var pl = t.closest("[data-play]");
      if (pl) {
        var playing = pl.getAttribute("aria-label") === "Pause";
        pl.setAttribute("aria-label", playing ? "Play" : "Pause");
        var st = document.querySelector(".scene"); if (st) st.classList.toggle("paused", playing);
        all("[data-play-icon]").forEach(function (u) { u.setAttribute("href", playing ? "#i-play" : "#i-pause"); });
      }
    });
  });
})();
