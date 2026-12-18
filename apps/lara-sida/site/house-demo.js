/* The house-style demo's switches. Plain script, no dependency; the look itself is all in house.css. */
(function () {
  "use strict";
  var root = document.documentElement;
  var body = document.body;
  var sides = document.getElementById("sides");
  var specimen = document.getElementById("specimen");
  var strip = document.getElementById("strip");
  var mini = document.getElementById("mini");
  var dialog = document.getElementById("real-dialog");
  var PALETTES = [["learn", "Learn"], ["atlas", "Atlas"], ["walk", "Walk"], ["machine", "Machine"], ["wild", "Wild"]];
  var store = { get: function (k) { try { return localStorage.getItem(k); } catch (e) { return null; } }, set: function (k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode */ } } };

  function press(group, value) {
    group.querySelectorAll("button[data-value]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-value") === value)); });
  }
  function setPalette(value) {
    root.setAttribute("data-palette", value);
    press(document.querySelector('[data-control="palette"]'), value);
    strip.querySelectorAll(".demo-mini").forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-palette-pick") === value && b.getAttribute("data-scheme-pick") === currentScheme())); });
    store.set("lara-house-palette", value);
  }
  function currentScheme() {
    var t = root.getAttribute("data-theme");
    if (t) return t;
    return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  var clone = null;
  function setScheme(value) {
    press(document.querySelector('[data-control="scheme"]'), value);
    if (clone) { clone.remove(); clone = null; }
    specimen.removeAttribute("data-theme");
    sides.classList.toggle("is-both", value === "both");
    if (value === "system") root.removeAttribute("data-theme");
    else if (value === "both") {
      root.removeAttribute("data-theme");
      specimen.setAttribute("data-theme", "light");
      clone = specimen.cloneNode(true);
      clone.removeAttribute("id");
      clone.setAttribute("data-theme", "dark");
      clone.setAttribute("aria-hidden", "true");
      clone.setAttribute("inert", "");
      clone.querySelectorAll("[id]").forEach(function (el) { el.removeAttribute("id"); });
      sides.appendChild(clone);
    } else root.setAttribute("data-theme", value);
    store.set("lara-house-scheme", value);
    setPalette(root.getAttribute("data-palette") || "learn");
  }
  function setGround(value) {
    press(document.querySelector('[data-control="ground"]'), value);
    body.classList.remove("is-grid", "is-glow");
    if (value !== "plain") body.classList.add(value);
  }

  // The strip: every palette in light and in dark, each a button that puts the page in that look.
  PALETTES.forEach(function (p) {
    ["light", "dark"].forEach(function (scheme) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "demo-mini";
      b.setAttribute("data-palette", p[0]);
      b.setAttribute("data-theme", scheme);
      b.setAttribute("data-palette-pick", p[0]);
      b.setAttribute("data-scheme-pick", scheme);
      b.setAttribute("aria-label", "Use " + p[1] + ", " + scheme);
      b.appendChild(mini.content.cloneNode(true));
      b.querySelector("[data-name]").textContent = p[1];
      b.querySelector("[data-scheme]").textContent = scheme;
      b.addEventListener("click", function () { setScheme(scheme); setPalette(p[0]); });
      strip.appendChild(b);
    });
  });

  document.querySelectorAll("[data-control]").forEach(function (group) {
    group.addEventListener("click", function (e) {
      var b = e.target instanceof Element ? e.target.closest("button[data-value]") : null;
      if (!b) return;
      var v = b.getAttribute("data-value");
      var kind = group.getAttribute("data-control");
      if (kind === "palette") setPalette(v);
      else if (kind === "scheme") setScheme(v);
      else setGround(v);
    });
  });

  // The specimen's own controls behave, so the states can be seen.
  sides.addEventListener("click", function (e) {
    var t = e.target instanceof Element ? e.target : null;
    if (!t) return;
    var sw = t.closest('[data-demo="switch"]');
    if (sw) sw.setAttribute("aria-checked", String(sw.getAttribute("aria-checked") !== "true"));
    var seg = t.closest('[data-demo="seg"] > button');
    if (seg) press(seg.parentElement, null), seg.setAttribute("aria-pressed", "true");
    var menu = t.closest('[data-demo="menu"]');
    if (menu) {
      var open = menu.getAttribute("aria-expanded") !== "true";
      menu.setAttribute("aria-expanded", String(open));
      var panel = specimen.querySelector('[data-demo="panel"]');
      if (panel) panel.hidden = !open;
    }
    if (t.closest('[data-demo="open-dialog"]') && dialog && dialog.showModal) dialog.showModal();
  });
  function fill(input) {
    var min = Number(input.min || 0), max = Number(input.max || 100);
    input.style.setProperty("--fill", ((Number(input.value) - min) / (max - min)) * 100 + "%");
    var out = input.parentElement && input.parentElement.querySelector("output");
    if (out) out.textContent = input.value + " pt";
  }
  document.querySelectorAll('[data-demo="slider"]').forEach(function (s) { fill(s); s.addEventListener("input", function () { fill(s); }); });

  setGround("plain");
  setScheme(store.get("lara-house-scheme") || "system");
  setPalette(store.get("lara-house-palette") || "learn");
})();
