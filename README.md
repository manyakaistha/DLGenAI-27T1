# DLGenAI · 27T1

The IIT Madras Deep Learning & Generative AI (27T1) project portal with an interactive ASCII butterfly opening, Syne typography, six curated palettes, and native course guidance.

```sh
npm install
npm run dev
```

Open http://127.0.0.1:4173/. Move the cursor across the opening to unfold flowing ASCII ribbons into a right-facing butterfly in profile with visible wing beats; click to ripple the surface. Touch movement also aligns the field. Reduced-motion users see a static butterfly. Syne display typography is locked across the site, and six curated palettes (with dark Obsidian + subtle red accents as default, plus pure B&W and dark Mono modes) are available.

## Native content

The official course repository, `bsc-iitm/Deep-Learning-GenAI-Project` at commit `7e1af3b2db950cb30449eb47982cb76400418cb9`, supplied the overview, registration steps, grading structure, report guidance, L1/L2 viva process, and general FAQs. They are stored as structured YAML and rendered natively; opening a handbook section does not navigate to the source site.

- `#course/overview`: project workflow and tools.
- `#course/registration`: Kaggle, GitHub, W&B, Form 1, and setup eligibility.
- `#course/grading`: published grading structure, report expectations, deadline structure, and required forms.
- `#course/viva`: both examiner levels and preparation checklist.
- `#guidelines`: individual work, reproducibility, baseline development, and explanation of results.
- `#resources`: nine current-term resource slots, initially unpublished.

There is no previous-term resource library, session archive, source-page button, or source-site link in the app or static build. Raw development provenance is retained only under `research/`, which the local server refuses to serve. Old archive endpoints return 404.

Five 27T1 milestones remain unannounced. Old dates, cohort tables, project topics, score cutoff, administrator identity, term suffix, and resource URLs were not carried forward. Published course weights and eligibility guidance are marked as awaiting 27T1 confirmation. See `docs/content-migration.md` for the source-to-page mapping.

## YAML workflow

`public/content/site.yaml` is the content source for identity, navigation, announcements, milestones, native handbook, resources, FAQs, and design headlines. The local site picks up file changes within five seconds.

The local Content studio and CLI ask **“Do you want to add a strikethrough?”** for each update. Yes retains the old value with the change date below it; no replaces it without adding history. Direct text-editor changes do not invoke the prompt. See `docs/content-workflow.md`.

Resource URLs can be empty while unpublished, point to native course routes, or use HTTP(S). A blank resource renders as a non-clickable pending item. Static builds and standalone demos are read-only snapshots; saving to source YAML requires the local development server.

## Build and verify

```sh
npm run check:content
npm run check
npm run build
npm run test:e2e
npm run test:pages
node tools/verify-flight.mjs
```

The build validates current-term content and rejects the old library, legacy term references, and malformed YAML bullet data. `dist/` contains the static site and `demos/flux.html` is a standalone local snapshot. Archived snapshots of the earlier `rift` and `signal` studies are preserved in `archive/`.

The browser check uses installed Google Chrome through Playwright and an isolated temporary copy of the content. It exercises native course pages, removed endpoints and links, FAQ and search, mobile layouts, actual YAML edits and persistence, both history choices, resource activation, and cursor-driven butterfly alignment. Evidence and screenshots are written to `artifacts/native/`.

Fonts load from Google Fonts with local fallbacks. No remote content or source website is required for course text.

## GitHub Pages

The public build runs entirely in the browser and reads repository-relative static content. `npm run test:pages` verifies `dist/` under a strict `/DLGenAI-27T1/` subpath with no backend. Local Content studio saves only work under `npm run dev`; published YAML changes require rebuilding and publishing. `.github/workflows/pages.yml` builds, verifies, and publishes `dist/` to GitHub Pages on push to `main` or manual dispatch. See `docs/github-pages.md`.

## Pixel typography

The visible headline consists of tiny pixel particles. Direct wing contact disperses touched particles outward as they shrink and vanish, then smoothly fades them back in their original positions without snapping back, while wing airflow shifts and jitters nearby text slightly. At rest, Flux forms a chaotic-yet-patterned twin-vortex ASCII manifold that quickly locks into the butterfly on cursor motion. `npm run test:particles` verifies dispersion, vanishing, airflow jitter, and smooth reappearance.
