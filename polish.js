"use strict";
/* ScanGate motion polish. Transform/opacity only, rAF-driven, no layout
   reads inside animation loops. Stands down fully for reduced motion;
   tilt/parallax only on fine pointers with room to move. */
(function () {
  var reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduced) return;
  var finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  var butter = function (p) { return 1 - Math.pow(1 - p, 4); };

  /* ---- Scroll progress + header shadow (one passive listener, rAF-throttled) ---- */
  var bar = document.createElement("div");
  bar.className = "polish-progress";
  bar.setAttribute("aria-hidden", "true");
  document.body.appendChild(bar);
  var header = document.querySelector(".command-bar, .bar");
  var scrollQueued = false;
  function onScroll() {
    if (scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(function () {
      scrollQueued = false;
      var max = document.documentElement.scrollHeight - window.innerHeight;
      var p = max > 0 ? Math.min(1, window.scrollY / max) : 0;
      bar.style.transform = "scaleX(" + p + ")";
      if (header) header.classList.toggle("is-scrolled", window.scrollY > 8);
    });
  }
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  /* ---- Scroll reveal: hide only what starts below the fold, stagger
         siblings, then settle (drop classes) so hover transforms stay snappy ---- */
  var targets = [];
  document.querySelectorAll(".reveal").forEach(function (el) {
    if (el.getBoundingClientRect().top > window.innerHeight * 0.92) targets.push(el);
  });
  document.querySelectorAll(".lane, .panel-spaced").forEach(function (el) {
    targets.push(el);
  });
  if ("IntersectionObserver" in window && targets.length) {
    var groups = new Map();
    targets.forEach(function (el) {
      var parent = el.parentElement;
      var i = groups.get(parent) || 0;
      groups.set(parent, i + 1);
      el.style.setProperty("--d", Math.min(i, 5) * 90 + "ms");
      el.classList.add("will-reveal");
    });
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        io.unobserve(entry.target);
        entry.target.classList.add("is-in");
        setTimeout(function () {
          entry.target.classList.remove("will-reveal", "is-in");
          entry.target.style.removeProperty("--d");
        }, 1250);
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -6% 0px" });
    targets.forEach(function (el) { io.observe(el); });
  }

  /* ---- Hero stat count-up, preserving each stat's own format ---- */
  document.querySelectorAll(".hero-stats dt").forEach(function (el, idx) {
    var raw = el.textContent.trim();
    var match = raw.match(/^([^\d]*)(\d+)(.*)$/);
    if (!match) return;
    var end = parseInt(match[2], 10);
    if (end <= 1) return; /* 0 and <1s stay as printed */
    var prefix = match[1], suffix = match[3];
    var delay = 520 + idx * 80, duration = 1100, start = null;
    el.textContent = prefix + "0" + suffix;
    function step(now) {
      if (start === null) start = now;
      var p = Math.min(1, Math.max(0, (now - start - delay) / duration));
      el.textContent = prefix + Math.round(end * butter(p)) + suffix;
      if (p < 1) requestAnimationFrame(step);
      else el.textContent = raw;
    }
    requestAnimationFrame(step);
  });

  if (!finePointer) return;

  /* ---- Card tilt: pointer-tracked target, rAF lerp toward it ---- */
  document.querySelectorAll(".privacy-card, .method-steps li, .lane").forEach(function (card) {
    var tx = 0, ty = 0, cx = 0, cy = 0, raf = null, hovering = false;
    function loop() {
      cx += (tx - cx) * 0.14;
      cy += (ty - cy) * 0.14;
      card.style.transform =
        "perspective(900px) translateY(-4px) rotateX(" + cy.toFixed(3) +
        "deg) rotateY(" + cx.toFixed(3) + "deg)";
      if (hovering || Math.abs(tx - cx) > 0.01 || Math.abs(ty - cy) > 0.01) {
        raf = requestAnimationFrame(loop);
      } else {
        raf = null;
        card.style.transform = "";
        card.classList.remove("is-tilting");
      }
    }
    card.addEventListener("pointerenter", function () {
      hovering = true;
      card.classList.add("is-tilting");
      if (!raf) raf = requestAnimationFrame(loop);
    });
    card.addEventListener("pointermove", function (e) {
      var r = card.getBoundingClientRect();
      tx = ((e.clientX - r.left) / r.width - 0.5) * 5;
      ty = -((e.clientY - r.top) / r.height - 0.5) * 5;
    });
    card.addEventListener("pointerleave", function () {
      hovering = false;
      tx = 0; ty = 0;
      if (!raf) raf = requestAnimationFrame(loop);
    });
  });

  /* ---- Gantry cursor parallax: ring drifts toward, readout against ---- */
  var hero = document.querySelector(".hero");
  var svg = document.querySelector(".gantry-svg");
  var readout = document.querySelector(".gantry-readout");
  if (hero && svg && readout && window.innerWidth > 1080) {
    var px = 0, py = 0, qx = 0, qy = 0, pRaf = null, inside = false;
    function pLoop() {
      qx += (px - qx) * 0.07;
      qy += (py - qy) * 0.07;
      svg.style.transform = "translate3d(" + (qx * 7).toFixed(2) + "px," + (qy * 5).toFixed(2) + "px,0)";
      readout.style.transform = "translate3d(" + (qx * -4).toFixed(2) + "px," + (qy * -3).toFixed(2) + "px,0)";
      if (inside || Math.abs(px - qx) > 0.001 || Math.abs(py - qy) > 0.001) {
        pRaf = requestAnimationFrame(pLoop);
      } else {
        pRaf = null;
        svg.style.transform = "";
        readout.style.transform = "";
      }
    }
    hero.addEventListener("pointermove", function (e) {
      var r = hero.getBoundingClientRect();
      px = (e.clientX - r.left) / r.width - 0.5;
      py = (e.clientY - r.top) / r.height - 0.5;
      inside = true;
      if (!pRaf) pRaf = requestAnimationFrame(pLoop);
    });
    hero.addEventListener("pointerleave", function () {
      inside = false;
      px = 0; py = 0;
      if (!pRaf) pRaf = requestAnimationFrame(pLoop);
    });
  }
})();
