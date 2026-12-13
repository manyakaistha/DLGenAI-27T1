# GitHub Pages compatibility

The production site is static: HTML, CSS, browser JavaScript, canvas graphics, and a JSON snapshot generated from the editable YAML. It requires no Node process, database, or server API at runtime.

## Build and verify locally

```sh
npm ci
npm run build
npm run test:pages
```

The check serves only `dist/` at `/DLGenAI-27T1/`, with strict 404 responses outside that prefix and no server API or SPA fallback. It exercises relative asset/content loading, native routes, deep-link reloads, the butterfly, typography when available, and mobile layout. Its report is `artifacts/pages/verification.json`. This reproduces the important static project-path constraints; it is not a claim that the site has already been published to GitHub.

The build uses relative URLs, hash navigation, a static content-mode marker, and `.nojekyll`. The live site requests `./content/site.json`; it never calls `/api/content` or `/api/update`. Local-only Content studio controls are absent from the published footer. Fonts come from Google Fonts with system fallbacks.

## YAML editing boundary

The YAML source is `public/content/site.yaml`. While running `npm run dev`, Content studio and the CLI provide the explicit strikethrough yes/no workflow and write that source file. The local preview notices direct YAML edits within five seconds.

GitHub Pages cannot write repository files or run the local editor API. On Pages, changes become public after rebuilding and publishing the static artifact. The provided workflow is manual, and defaults to verification only. It does not deploy on pushes. Thus editing YAML does not silently publish a change before it is reviewed.

## Publication workflow

`.github/workflows/pages.yml` builds, validates, verifies (`npm run test:pages`), and deploys `dist/` to GitHub Pages on pushes to `main` or manual `workflow_dispatch`.

1. Commit and push changes to `main`.
2. Ensure GitHub Pages publishing source is set to **GitHub Actions**.
3. The workflow installs Node 24, validates content, builds `dist/`, runs the strict `/DLGenAI-27T1/` subpath verification in Playwright Chromium, and deploys only `dist/`.

Official references: https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages and https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages.

## Interactive rendering

The visible headline is sampled into tiny square particles. Direct wing sweeps disperse nearby pixels outward while shrinking and fading them until they vanish, then smoothly reappear in their original positions; wing airflow shifts and jitters nearby intact text. The DOM heading remains as an accessible layout proxy. Both text and the plain ASCII butterfly use browser canvas rendering. No rendering server, WebSocket, or hosted AI service is involved. Pause and reduced-motion preferences apply to the whole coupled scene.
