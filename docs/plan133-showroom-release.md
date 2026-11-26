# Plan #133: JDV9382TDP assembly showcase

Release scope: replace the default V14 3D experience for JDV9382TDP with the
gray-studio, scroll-driven R14 assembly experience. The user approved deployment
in Moira message #344 after independent preview verification.

## Public entry points

- `/showroom/jdv9382tdp/` is the dedicated assembly and RAL configuration page.
- `/vehicle-experience.html?model=JDV9382TDP` redirects to the new page and
  preserves language and paint parameters. `legacy=1` opens the retained V14
  viewer for emergency fallback.
- Homepage Chinese/English teasers use a static poster. They do not request the
  GLB or edge files until a visitor opens the showcase.
- The vehicle library, JDV9382TDP Chinese/English detail pages and appearance
  gallery point their 3D links at the new route.
- The configurator retains its existing vehicle form and inquiry submission.
  Its inline V14 mini-viewer is replaced by the poster, existing paint controls,
  a real-photo toggle and a link to the full assembly page.
- Other vehicle routes, the procedural drop-side viewer and the original V14
  model file remain unchanged.

## Asset map

- Source and repeatable Vite build: `showroom-src/`.
- Static route output: `showroom/jdv9382tdp/`.
- Model and progressive edges: `assets/models/plan133-r14/`.
- Studio config and HDR: `assets/studio/`.
- Homepage and configurator poster: `assets/images/3d/jdv9382tdp-assembly-studio.png`.
- Human-readable route, model and legacy behavior notes:
  [vehicle-experience.md](vehicle-experience.md).

R14 contains 20 named parts and 283,272 triangles. The uncompressed GLB is
4,988,712 bytes; the served gzip GLB is 2,969,336 bytes. Display edges start
after the first render; full detail edges load when visitors reach later screens.

## Preview verification

Independent local Edge preview on 2026-11-26:

- Desktop: 1440×900; model interactive in 1,704 ms.
- Mobile simulation: 390×844; model interactive in 2,547 ms; document width
  stayed at 390 px and the RAL controls remained visible.
- First-render resource tally: 4,930,930 bytes, below the 6 MB budget.
- Both viewports rendered 20 parts and 283,272 triangles; display edge state
  reached `display-ready`.
- English route selected RAL 9016; independent body/side-guard selection kept
  RAL 3020 and RAL 5002 separate, including when restored from URL parameters;
  the legacy URL redirected without requesting the V14 GLB.
- Homepage poster loaded at 960 px wide and requested no GLB or edge files.
- The existing configurator showed the poster and ten 3D swatches; its RAL form
  options, name/phone/company fields, next step and inquiry submit button remained.
- Browser page errors: 0. HTTP 4xx responses: 0.

Measurements are from the local preview server, not the production network. The
390×844 view is a browser simulation; a real WeChat phone was not tested.
Screenshots and the raw verification record are in
`G:\网站建设相关\3D悬浮拼装-20261105\官网预览-20261126\`, including
desktop/mobile screens 1, 4 and 8, the homepage card, and the standalone poster.

## Rollback

Immediate viewing of the old model:

`https://hboyjd.com/vehicle-experience.html?model=JDV9382TDP&legacy=1`

To restore the prior site links and home/configurator behavior, revert the
Plan #133 release commit on `master` and push. The existing webhook serves the
static rollback automatically; the V14 page and model remain in Git.
