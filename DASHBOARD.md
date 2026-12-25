# Intake readiness board preview

`dashboard.html` (with `dashboard.css` and `dashboard.js`) is an animated preview of the ScanGate intake gate, served alongside the existing app without changing it.

- Demonstration data only: counts and checklist runs are simulated locally and labelled on the page.
- Scope: readiness checking only. This page makes no diagnostic or clinical claim.
- Privacy and security: same-origin files only, no uploads, no external requests, no cookies or storage, and a Content Security Policy that blocks network calls, forms and framing sources.
- Accessibility: respects `prefers-reduced-motion` and works fully offline.
