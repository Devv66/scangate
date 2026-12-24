/* ScanGate scene layer — you are standing inside the scanner gantry.
   Cursor moves the vanishing point, the scan beam and the aperture ring;
   scroll dollies the camera through the bore and shifts the scene hue;
   click fires a scan pulse; the verdict slams real gate doors shut, sweeps
   a scanline, then opens onto the result. Tunnel colour follows the live
   gate state (READY / NEEDS INFO / SAFETY REVIEW).
   Decorative and participatory only: analysis, data and core.js untouched.
   Guards: prefers-reduced-motion = full stop, hidden tab pauses rAF,
   DPR capped, coarse pointers get a lighter scene, transforms/opacity only. */
(function () {
  "use strict";
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  var fine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  var small = window.innerWidth < 760;
  var light = !fine || small; /* mobile / touch: reduced scene */

  /* ---------- Scene furniture ---------- */
  var canvas = document.createElement("canvas");
  canvas.className = "fx-canvas";
  canvas.setAttribute("aria-hidden", "true");
  document.body.prepend(canvas);
  var ctx = canvas.getContext("2d");

  var bar = document.createElement("div");
  bar.className = "fx-progress";
  bar.setAttribute("aria-hidden", "true");
  document.body.appendChild(bar);

  var ring = document.createElement("div");
  ring.className = "fx-ring";
  ring.setAttribute("aria-hidden", "true");
  ring.innerHTML = '<span class="fx-ring-spin"></span><span class="fx-ring-core"></span>';
  if (fine) document.body.appendChild(ring);

  var chip = document.createElement("div");
  chip.className = "fx-chip";
  chip.textContent = light
    ? "Scroll to pass through the gate"
    : "Move to aim - Scroll to dolly - Click to scan";
  document.body.appendChild(chip);
  setTimeout(function () { chip.classList.add("is-gone"); }, 7000);

  /* ---------- Kinetic typography: hero headline, word by word ---------- */
  var h1 = document.querySelector(".hero-copy h1");
  if (h1) {
    var wordIndex = 0;
    (function split(node) {
      Array.prototype.slice.call(node.childNodes).forEach(function (child) {
        if (child.nodeType === 3) {
          var frag = document.createDocumentFragment();
          child.textContent.split(/(\s+)/).forEach(function (part) {
            if (!part) return;
            if (/^\s+$/.test(part)) { frag.appendChild(document.createTextNode(" ")); return; }
            var outer = document.createElement("span");
            outer.className = "fx-word";
            var inner = document.createElement("span");
            inner.className = "fx-word-in";
            inner.style.setProperty("--fx-w", wordIndex++);
            inner.textContent = part;
            outer.appendChild(inner);
            frag.appendChild(outer);
          });
          node.replaceChild(frag, child);
        } else if (child.nodeType === 1) {
          split(child);
        }
      });
    })(h1);
    h1.classList.add("fx-kinetic");
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { h1.classList.add("is-live"); });
    });
  }

  /* ---------- Staggered reveals (app.js still owns .is-in) ---------- */
  var reveals = Array.prototype.slice.call(document.querySelectorAll(".reveal"));
  var siblingCount = new Map();
  reveals.forEach(function (el) {
    var parent = el.parentElement;
    var n = siblingCount.get(parent) || 0;
    siblingCount.set(parent, n + 1);
    el.style.setProperty("--fx-d", Math.min(n, 5) * 110 + "ms");
  });
  if ("IntersectionObserver" in window) {
    var settleIO = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        settleIO.unobserve(entry.target);
        /* After the reveal transition, drop it so per-frame tilt/parallax
           transforms are not smoothed into lag. */
        setTimeout(function () { entry.target.classList.add("fx-settled"); }, 950);
      });
    }, { threshold: 0.12 });
    reveals.forEach(function (el) { settleIO.observe(el); });
  } else {
    reveals.forEach(function (el) { el.classList.add("fx-settled"); });
  }

  /* ---------- Animated counters (hero stats, exact final text) ---------- */
  var counters = Array.prototype.slice.call(document.querySelectorAll(".hero-stats dt"));
  function runCounter(el) {
    if (el.dataset.fxCounted) return; /* once only: never capture mid-count text */
    el.dataset.fxCounted = "1";
    var finalText = el.textContent;
    var parts = finalText.split(/(\d+)/);
    var numbers = parts.filter(function (p) { return /^\d+$/.test(p); })
      .map(function (p) { return parseInt(p, 10); });
    if (!numbers.length || numbers.every(function (n) { return n === 0; })) return;
    el.classList.add("fx-counting");
    /* Safety: exact final text lands even if rAF is starved/throttled */
    setTimeout(function () {
      el.textContent = finalText;
      el.classList.remove("fx-counting");
    }, 1700);
    var t0 = performance.now(), dur = 1100;
    (function tick(now) {
      var p = Math.min((now - t0) / dur, 1);
      var eased = 1 - Math.pow(1 - p, 3);
      var i = 0;
      el.textContent = parts.map(function (part) {
        return /^\d+$/.test(part)
          ? String(Math.round(numbers[i++] * eased))
          : part;
      }).join("");
      if (p < 1) requestAnimationFrame(tick);
      else { el.textContent = finalText; el.classList.remove("fx-counting"); }
    })(t0);
  }
  if ("IntersectionObserver" in window && counters.length) {
    var counterIO = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        counterIO.unobserve(entry.target);
        runCounter(entry.target);
      });
    }, { threshold: 0.5 });
    counters.forEach(function (el) { counterIO.observe(el); });
  }

  /* ---------- Gate doors + scanline on verdict ---------- */
  var chamber = document.getElementById("result");
  var verdictEl = document.getElementById("verdict");
  var gantry = document.getElementById("gantry");
  if (chamber) {
    ["fx-door fx-door-left", "fx-door fx-door-right", "fx-scanline"].forEach(function (cls) {
      var d = document.createElement("div");
      d.className = cls;
      d.setAttribute("aria-hidden", "true");
      chamber.appendChild(d);
    });
  }
  var lastVerdict = verdictEl ? verdictEl.textContent : "";
  var gateTimer = 0, gateCooldownUntil = 0;
  function fireGate() {
    if (!chamber) return;
    chamber.classList.remove("fx-gate-run");
    void chamber.offsetWidth; /* restart door/scanline animations */
    chamber.classList.add("fx-gate-run");
    if (gantry) {
      gantry.classList.remove("fx-pop");
      void gantry.offsetWidth;
      gantry.classList.add("fx-pop");
    }
    var r = chamber.getBoundingClientRect();
    pulses.push({
      x: r.left + r.width / 2, y: Math.max(80, Math.min(innerHeight - 80, r.top + 120)),
      r: 10, life: 1
    });
    setTimeout(function () { chamber.classList.remove("fx-gate-run"); }, 1250);
  }
  if (verdictEl && "MutationObserver" in window) {
    new MutationObserver(function () {
      var now = verdictEl.textContent;
      if (now === lastVerdict) return;
      lastVerdict = now;
      /* Live typing can flip verdicts fast: debounce + cooldown so the
         doors punctuate real changes instead of strobing. */
      clearTimeout(gateTimer);
      gateTimer = setTimeout(function () {
        if (performance.now() < gateCooldownUntil) return;
        gateCooldownUntil = performance.now() + 1400;
        fireGate();
      }, 420);
    }).observe(verdictEl, { childList: true, characterData: true, subtree: true });
  }
  setTimeout(fireGate, 900); /* opening beat: doors greet the visitor */

  /* ---------- Canvas scene state ---------- */
  var W = 0, H = 0;
  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, light ? 1.25 : 1.6);
    W = innerWidth; H = innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  addEventListener("resize", resize);

  var m = {
    x: innerWidth / 2, y: innerHeight / 2,
    tx: innerWidth / 2, ty: innerHeight / 2, seen: false
  };
  var scrollP = 0, scrollV = 0, lastY = scrollY;
  var pulses = [], trail = [];

  if (fine) {
    addEventListener("pointermove", function (e) {
      m.tx = e.clientX; m.ty = e.clientY; m.seen = true;
      ring.classList.add("is-on");
      trail.push({ x: e.clientX, y: e.clientY, life: 1 });
      if (trail.length > 40) trail.shift();
      var t = e.target;
      var hot = t && t.closest &&
        t.closest("a, button, textarea, input, .queue-card, .prep-tab, label");
      ring.classList.toggle("is-hover", !!hot);
    }, { passive: true });
    addEventListener("pointerdown", function (e) {
      ring.classList.add("is-down");
      pulses.push({ x: e.clientX, y: e.clientY, r: 8, life: 1 });
      chip.classList.add("is-gone");
    }, { passive: true });
    addEventListener("pointerup", function () {
      ring.classList.remove("is-down");
    }, { passive: true });
    document.addEventListener("mouseleave", function () {
      ring.classList.remove("is-on");
    });
  } else {
    /* Touch: a tap still fires a scan pulse, nothing follows the finger. */
    addEventListener("pointerdown", function (e) {
      pulses.push({ x: e.clientX, y: e.clientY, r: 8, life: 1 });
      chip.classList.add("is-gone");
    }, { passive: true });
  }
  addEventListener("scroll", function () {
    var max = document.documentElement.scrollHeight - innerHeight;
    scrollP = max > 0 ? Math.min(scrollY / max, 1) : 0;
    scrollV = scrollY - lastY;
    lastY = scrollY;
    bar.style.transform = "scaleX(" + scrollP.toFixed(4) + ")";
    document.documentElement.style.setProperty("--fx-scroll", scrollP.toFixed(4));
  }, { passive: true });

  /* ---------- 3D tilt cards + glare ---------- */
  var panels = Array.prototype.slice.call(
    document.querySelectorAll(".panel, .privacy-card, .method-steps li"));
  panels.forEach(function (el) {
    el.classList.add("fx-tilt");
    if (getComputedStyle(el).position === "static") el.style.position = "relative";
    el._rx = 0; el._ry = 0; el._trx = 0; el._try = 0;
    if (!fine) return;
    el.addEventListener("pointermove", function (e) {
      var r = el.getBoundingClientRect();
      var px = (e.clientX - r.left) / r.width;
      var py = (e.clientY - r.top) / r.height;
      el.style.setProperty("--fx-mx", (px * 100).toFixed(1) + "%");
      el.style.setProperty("--fx-my", (py * 100).toFixed(1) + "%");
      el._try = (px - 0.5) * 7;
      el._trx = (0.5 - py) * 6;
    });
    el.addEventListener("pointerleave", function () { el._trx = 0; el._try = 0; });
  });

  /* ---------- Magnetic buttons & queue cards ---------- */
  if (fine) {
    document.querySelectorAll(".btn, .queue-card, .prep-tab").forEach(function (el) {
      el.classList.add("fx-magnetic");
      el.addEventListener("pointermove", function (e) {
        var r = el.getBoundingClientRect();
        el.style.transform =
          "translate(" + ((e.clientX - r.left - r.width / 2) * 0.16).toFixed(1) + "px," +
          ((e.clientY - r.top - r.height / 2) * 0.3).toFixed(1) + "px) scale(1.03)";
      });
      el.addEventListener("pointerleave", function () { el.style.transform = ""; });
      el.addEventListener("blur", function () { el.style.transform = ""; });
    });
  }

  var heroCopy = document.querySelector(".hero-copy");
  var sectionHeads = Array.prototype.slice.call(document.querySelectorAll(".section-head"));

  /* Referral packets streaming through the bore toward the viewer */
  var packets = [];
  var packetCount = light ? 26 : 72;
  for (var i = 0; i < packetCount; i++) {
    packets.push({ a: Math.random() * 6.283, z: Math.random(), s: 0.5 + Math.random() });
  }

  /* Scene colour: verdict state, gently hue-shifted by scroll depth */
  var COL = {
    ready: [14, 124, 107], needs: [224, 149, 42],
    safety: [224, 90, 76], idle: [127, 160, 148]
  };
  var SCROLL_TINT = [181, 106, 8]; /* amber end of the journey */
  var cur = COL.idle.slice();

  function draw(t) {
    var state = gantry && gantry.dataset ? gantry.dataset.state : "idle";
    var base = COL[state] || COL.idle;
    var target = [0, 1, 2].map(function (c) {
      return base[c] + (SCROLL_TINT[c] - base[c]) * scrollP * 0.28;
    });
    for (var c = 0; c < 3; c++) cur[c] += (target[c] - cur[c]) * 0.045;
    var rgb = cur.map(Math.round).join(",");
    document.documentElement.style.setProperty("--fx-accent", "rgb(" + rgb + ")");
    document.documentElement.style.setProperty(
      "--fx-glow", "rgba(" + rgb + ",0.5)");
    document.documentElement.style.setProperty(
      "--fx-sheen", "rgba(" + rgb + ",0.14)");

    ctx.clearRect(0, 0, W, H);

    /* Vanishing point follows the cursor; scroll dollies the camera in */
    var vpx = W / 2 + (m.x - W / 2) * 0.34;
    var vpy = H * 0.46 + (m.y - H / 2) * 0.26 - scrollP * H * 0.18;
    var dolly = 1 + scrollP * 0.9 + Math.min(Math.abs(scrollV) * 0.004, 0.22);
    var R = Math.max(W, H) * 0.62 * dolly;

    /* Gate seam: two light doors at the bore centre open as you scroll */
    var seam = 6 + scrollP * W * 0.16;
    ctx.lineWidth = 1.4;
    [-1, 1].forEach(function (side) {
      var grad = ctx.createLinearGradient(0, vpy - R * 0.5, 0, vpy + R * 0.5);
      grad.addColorStop(0, "rgba(" + rgb + ",0)");
      grad.addColorStop(0.5, "rgba(" + rgb + ",0.34)");
      grad.addColorStop(1, "rgba(" + rgb + ",0)");
      ctx.strokeStyle = grad;
      ctx.beginPath();
      ctx.moveTo(vpx + side * seam, vpy - R * 0.5);
      ctx.lineTo(vpx + side * seam, vpy + R * 0.5);
      ctx.stroke();
    });

    /* Bore rings rushing past, with gantry position ticks */
    var ringCount = light ? 7 : 11;
    var speed = 0.055 + Math.min(Math.abs(scrollV) * 0.0016, 0.09);
    for (var k = 0; k < ringCount; k++) {
      var z = (k / ringCount + t * speed) % 1;
      var rr = 26 + Math.pow(z, 2.4) * R;
      var a = Math.sin(z * Math.PI) * 0.34;
      ctx.beginPath();
      ctx.strokeStyle = "rgba(" + rgb + "," + a.toFixed(3) + ")";
      ctx.lineWidth = 1 + z * 3.2;
      ctx.ellipse(vpx, vpy, rr, rr * 0.82, 0, 0, 6.283);
      ctx.stroke();
      if (!light && z > 0.55) {
        for (var q = 0; q < 12; q++) {
          var ang = (q / 12) * 6.283 + t * 0.05;
          ctx.beginPath();
          ctx.strokeStyle = "rgba(" + rgb + "," + (a * 0.8).toFixed(3) + ")";
          ctx.lineWidth = 1.4;
          ctx.moveTo(vpx + Math.cos(ang) * rr, vpy + Math.sin(ang) * rr * 0.82);
          ctx.lineTo(
            vpx + Math.cos(ang) * (rr + 12 * z),
            vpy + Math.sin(ang) * (rr + 12 * z) * 0.82);
          ctx.stroke();
        }
      }
    }

    /* Spokes to the bore centre */
    ctx.lineWidth = 1;
    for (var s = 0; s < 8; s++) {
      var sa = (s / 8) * 6.283 + 0.4;
      ctx.beginPath();
      ctx.strokeStyle = "rgba(" + rgb + ",0.10)";
      ctx.moveTo(vpx, vpy);
      ctx.lineTo(vpx + Math.cos(sa) * R, vpy + Math.sin(sa) * R * 0.82);
      ctx.stroke();
    }

    /* Packets: brighten and link to the cursor when they pass near it */
    packets.forEach(function (p) {
      p.z += 0.0035 * p.s + Math.abs(scrollV) * 0.00012;
      if (p.z > 1) { p.z = 0; p.a = Math.random() * 6.283; }
      var pr = 20 + Math.pow(p.z, 2.2) * R * 0.92;
      var px = vpx + Math.cos(p.a) * pr;
      var py = vpy + Math.sin(p.a) * pr * 0.82;
      var glow = 0;
      if (fine && m.seen) {
        var d = Math.hypot(px - m.x, py - m.y);
        glow = Math.max(0, 1 - d / 240);
      }
      ctx.beginPath();
      ctx.fillStyle = "rgba(" + rgb + "," +
        (0.16 + p.z * 0.5 + glow * 0.4).toFixed(3) + ")";
      ctx.arc(px, py, 1.2 + p.z * 3.4 + glow * 2.4, 0, 6.283);
      ctx.fill();
      if (glow > 0.35) {
        ctx.beginPath();
        ctx.strokeStyle = "rgba(" + rgb + "," + (glow * 0.5).toFixed(3) + ")";
        ctx.moveTo(px, py);
        ctx.lineTo(m.x, m.y);
        ctx.stroke();
      }
    });

    /* Scan beam pinned to cursor height, sweeping the whole scene */
    if (fine && m.seen) {
      var beam = ctx.createLinearGradient(0, m.y - 46, 0, m.y + 46);
      beam.addColorStop(0, "rgba(" + rgb + ",0)");
      beam.addColorStop(0.5, "rgba(" + rgb + ",0.13)");
      beam.addColorStop(1, "rgba(" + rgb + ",0)");
      ctx.fillStyle = beam;
      ctx.fillRect(0, m.y - 46, W, 92);
      ctx.beginPath();
      ctx.strokeStyle = "rgba(" + rgb + ",0.55)";
      ctx.lineWidth = 1.4;
      ctx.moveTo(0, m.y);
      ctx.lineTo(W, m.y);
      ctx.stroke();

      /* Aperture blades orbiting the cursor ring */
      for (var b = 0; b < 4; b++) {
        var ba = t * 0.9 + (b * Math.PI) / 2;
        ctx.beginPath();
        ctx.strokeStyle = "rgba(" + rgb + ",0.5)";
        ctx.lineWidth = 2;
        ctx.arc(m.x, m.y, 30, ba, ba + 0.85);
        ctx.stroke();
      }
    }

    /* Cursor trail + click / verdict scan pulses */
    trail = trail.filter(function (p) { return (p.life -= 0.045) > 0; });
    trail.forEach(function (p) {
      ctx.beginPath();
      ctx.fillStyle = "rgba(" + rgb + "," + (p.life * 0.35).toFixed(3) + ")";
      ctx.arc(p.x, p.y, 2 + p.life * 5, 0, 6.283);
      ctx.fill();
    });
    pulses = pulses.filter(function (p) { return (p.life -= 0.016) > 0; });
    pulses.forEach(function (p) {
      p.r += 13;
      [1, 0.62, 0.34].forEach(function (f, idx) {
        ctx.beginPath();
        ctx.strokeStyle = "rgba(" + rgb + "," +
          (p.life * (0.65 - idx * 0.18)).toFixed(3) + ")";
        ctx.lineWidth = 2.4 - idx * 0.6;
        ctx.ellipse(p.x, p.y, p.r * f, p.r * f * 0.82, 0, 0, 6.283);
        ctx.stroke();
      });
    });
  }

  /* ---------- Main loop: eased, paused when hidden, throttled on mobile ---------- */
  var raf = 0, t0 = performance.now(), lastFrame = 0;
  function frame(now) {
    raf = 0;
    if (document.hidden) return;
    if (light && now - lastFrame < 33) { /* ~30fps on touch devices */
      raf = requestAnimationFrame(frame);
      return;
    }
    lastFrame = now;
    var t = (now - t0) / 1000;
    m.x += (m.tx - m.x) * 0.11;
    m.y += (m.ty - m.y) * 0.11;
    scrollV *= 0.9;

    if (fine) {
      ring.style.transform = "translate(" + m.x.toFixed(1) + "px," +
        m.y.toFixed(1) + "px)" +
        (ring.classList.contains("is-down") ? " scale(0.74)" : "");
    }

    /* Cards: scroll-linked depth + cursor tilt, eased; never while the
       card holds keyboard focus (focus must stay visually stable). */
    panels.forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (r.bottom < -80 || r.top > innerHeight + 80) return; /* offscreen */
      if (el.contains(document.activeElement)) { el.style.transform = ""; return; }
      var off = (r.top + r.height / 2 - innerHeight / 2) / innerHeight;
      el._rx += (el._trx - el._rx) * 0.09;
      el._ry += (el._try - el._ry) * 0.09;
      var depth = light ? 0.45 : 1;
      el.style.transform =
        "perspective(1100px) rotateX(" + ((off * -3.4 + el._rx) * depth).toFixed(2) +
        "deg) rotateY(" + (el._ry * depth).toFixed(2) +
        "deg) translateY(" + (off * 10 * depth).toFixed(1) +
        "px) scale(" + (1 - Math.min(Math.abs(off), 1) * 0.018 * depth).toFixed(3) + ")";
    });

    /* Hero: copy and gantry counter-move = parallax depth */
    if (heroCopy && heroCopy.classList.contains("fx-settled")) {
      heroCopy.style.transform =
        "translate(" + ((m.x / W - 0.5) * -14).toFixed(1) + "px," +
        ((m.y / H - 0.5) * -9 - scrollP * 60).toFixed(1) + "px)";
    }
    if (gantry && gantry.classList.contains("fx-settled")) {
      gantry.style.transform =
        "perspective(900px) rotateY(" + ((m.x / W - 0.5) * 9).toFixed(2) +
        "deg) rotateX(" + ((0.5 - m.y / H) * 6).toFixed(2) +
        "deg) translateY(" + (-scrollP * 34).toFixed(1) + "px)";
    }

    /* Section heads drift against scroll: scene shifts section to section */
    sectionHeads.forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (r.bottom < -60 || r.top > innerHeight + 60) return;
      var off = (r.top + r.height / 2 - innerHeight / 2) / innerHeight;
      el.style.transform = "translateY(" + (off * -16).toFixed(1) + "px)";
    });

    draw(t);
    raf = requestAnimationFrame(frame);
  }
  raf = requestAnimationFrame(frame);
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && !raf) raf = requestAnimationFrame(frame);
  });
})();

/* ===== scangate-reel-v2 layer (decorative only, core untouched) ===== */
(function () {
  "use strict";
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  var fine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  var light = !fine || window.innerWidth < 760;

  /* Verdict ambient: page glow follows the live gate state */
  var gantry = document.getElementById("gantry");
  var ambient = document.createElement("div");
  ambient.className = "fx-ambient";
  ambient.setAttribute("aria-hidden", "true");
  document.body.prepend(ambient);
  function syncState() {
    if (gantry && gantry.dataset.state) document.body.dataset.fxState = gantry.dataset.state;
  }
  syncState();
  if (gantry && "MutationObserver" in window) {
    new MutationObserver(syncState).observe(gantry, { attributes: true, attributeFilter: ["data-state"] });
  }

  /* Gantry patient table slides through the bore as you scroll */
  if (gantry) {
    var bed = document.createElement("div");
    bed.className = "fx-bed";
    bed.setAttribute("aria-hidden", "true");
    gantry.appendChild(bed);
  }

  /* Bore-depth HUD + chapter rail */
  var hud = document.createElement("div");
  hud.className = "fx-hud";
  hud.setAttribute("aria-hidden", "true");
  hud.innerHTML = '<span class="fx-hud-chapter">Gate entry</span>' +
    '<span class="fx-hud-track"><span class="fx-hud-fill"></span></span>' +
    '<span class="fx-hud-label">Bore depth <span class="fx-hud-pct">0%</span></span>';
  document.body.appendChild(hud);
  var hudFill = hud.querySelector(".fx-hud-fill");
  var hudPct = hud.querySelector(".fx-hud-pct");
  var hudChapter = hud.querySelector(".fx-hud-chapter");
  var ticker = document.querySelector(".ticker");
  var lastY = window.scrollY, skew = 0;
  function onScrollHud() {
    var max = document.documentElement.scrollHeight - innerHeight;
    var p = max > 0 ? Math.min(window.scrollY / max, 1) : 0;
    hudFill.style.transform = "scaleY(" + p.toFixed(4) + ")";
    hudPct.textContent = Math.round(p * 100) + "%";
    var v = window.scrollY - lastY;
    lastY = window.scrollY;
    skew = Math.max(-2.4, Math.min(2.4, v * 0.05));
    if (ticker) ticker.style.setProperty("--fx-skew", skew.toFixed(2) + "deg");
  }
  addEventListener("scroll", onScrollHud, { passive: true });
  onScrollHud();
  setInterval(function () {
    if (document.hidden || !ticker || Math.abs(skew) < 0.02) return;
    skew *= 0.82;
    ticker.style.setProperty("--fx-skew", skew.toFixed(2) + "deg");
  }, 50);

  var chapters = [
    [".hero", "Gate entry"], ["#gate", "The gate, live"],
    ["#evidence", "Evidence receipts"], ["#privacy", "Privacy"],
    ["#method", "Method"]
  ];
  if ("IntersectionObserver" in window) {
    var chapterIO = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        var label = entry.target.getAttribute("data-fx-chapter");
        if (label && hudChapter.textContent !== label) hudChapter.textContent = label;
      });
    }, { rootMargin: "-38% 0px -52% 0px" });
    chapters.forEach(function (pair) {
      var el = document.querySelector(pair[0]);
      if (el) { el.setAttribute("data-fx-chapter", pair[1]); chapterIO.observe(el); }
    });
  }

  /* Kinetic section headings, word by word on entry */
  document.querySelectorAll(".section-head h2").forEach(function (h2) {
    var idx = 0;
    var words = h2.textContent.trim().split(/\s+/);
    h2.textContent = "";
    words.forEach(function (word, i) {
      var outer = document.createElement("span");
      outer.className = "fx-word";
      var inner = document.createElement("span");
      inner.className = "fx-word-in";
      inner.style.setProperty("--fx-w", idx++);
      inner.textContent = word;
      outer.appendChild(inner);
      h2.appendChild(outer);
      if (i < words.length - 1) h2.appendChild(document.createTextNode(" "));
    });
    h2.classList.add("fx-h2");
    if ("IntersectionObserver" in window) {
      var io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          if (entry.isIntersecting) { h2.classList.add("is-live"); io.disconnect(); }
        });
      }, { threshold: 0.4 });
      io.observe(h2);
    } else { h2.classList.add("is-live"); }
  });

  /* Intake scan sweep when a queue card or Check is pressed */
  var intake = document.querySelector(".intake");
  if (intake) {
    var sweep = document.createElement("div");
    sweep.className = "fx-intake-scan";
    sweep.setAttribute("aria-hidden", "true");
    intake.appendChild(sweep);
    document.addEventListener("click", function (e) {
      if (!e.target.closest || !e.target.closest(".queue-card, #analyse")) return;
      intake.classList.remove("fx-scanning");
      void intake.offsetWidth;
      intake.classList.add("fx-scanning");
      setTimeout(function () { intake.classList.remove("fx-scanning"); }, 950);
    });
  }

  /* Reverse marquee before the footer: the three honest verdicts */
  var footer = document.querySelector(".footer");
  if (footer) {
    var terms = ["READY", "NEEDS INFO", "SAFETY REVIEW", "Evidence receipt",
      "Local only", "Zero uploads", "Human decides"];
    var strip = document.createElement("div");
    strip.className = "fx-marquee";
    strip.setAttribute("aria-hidden", "true");
    var track = document.createElement("div");
    track.className = "fx-marquee-track";
    for (var r = 0; r < 2; r++) {
      terms.concat(terms).forEach(function (term) {
        var s = document.createElement("span");
        var b = document.createElement("b");
        b.textContent = term;
        s.appendChild(b);
        s.appendChild(document.createTextNode("  /  ScanGate"));
        track.appendChild(s);
      });
    }
    strip.appendChild(track);
    footer.parentNode.insertBefore(strip, footer);
  }

  /* Click shard burst + keyboard scan (S key, never while typing) */
  if (!fine) return;
  var canvas = document.createElement("canvas");
  canvas.className = "fx-shards";
  canvas.setAttribute("aria-hidden", "true");
  document.body.appendChild(canvas);
  var ctx = canvas.getContext("2d");
  var W = 0, H = 0;
  function resize() {
    var dpr = Math.min(window.devicePixelRatio || 1, light ? 1.25 : 1.6);
    W = innerWidth; H = innerHeight;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  resize();
  addEventListener("resize", resize);
  var shards = [], raf = 0;
  function burst(x, y) {
    var accent = getComputedStyle(document.documentElement)
      .getPropertyValue("--fx-accent").trim() || "#0e7c6b";
    for (var i = 0; i < 26; i++) {
      var a = Math.random() * 6.283, sp = 1.6 + Math.random() * 5.2;
      shards.push({
        x: x, y: y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 1.4,
        life: 1, size: 1.6 + Math.random() * 3.4,
        rot: Math.random() * 6.283, vr: (Math.random() - 0.5) * 0.3, c: accent
      });
    }
    if (!raf && !document.hidden) raf = requestAnimationFrame(tick);
  }
  function tick() {
    raf = 0;
    if (document.hidden) { shards = []; ctx.clearRect(0, 0, W, H); return; }
    ctx.clearRect(0, 0, W, H);
    shards = shards.filter(function (s) { return (s.life -= 0.02) > 0; });
    shards.forEach(function (s) {
      s.x += s.vx; s.y += s.vy; s.vy += 0.14; s.vx *= 0.97; s.rot += s.vr;
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.rot);
      ctx.globalAlpha = Math.max(s.life, 0) * 0.9;
      ctx.fillStyle = s.c;
      ctx.fillRect(-s.size / 2, -s.size / 2, s.size, s.size * 0.42);
      ctx.restore();
    });
    if (shards.length) raf = requestAnimationFrame(tick);
    else ctx.clearRect(0, 0, W, H);
  }
  addEventListener("pointerdown", function (e) { burst(e.clientX, e.clientY); }, { passive: true });
  addEventListener("keydown", function (e) {
    if (e.key !== "s" && e.key !== "S") return;
    var t = e.target;
    if (t && (t.tagName === "TEXTAREA" || t.tagName === "INPUT" || t.isContentEditable)) return;
    burst(innerWidth / 2, innerHeight * 0.42);
  });
  document.addEventListener("visibilitychange", function () {
    if (document.hidden) { shards = []; ctx.clearRect(0, 0, W, H); }
  });
})();
