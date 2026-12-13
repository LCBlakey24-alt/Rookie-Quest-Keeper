# Frontend dependency triage (issue #889)

Last reviewed: 13 December 2026. Next review: 13 March 2027, or sooner if an
advisory touches a package that ships to the browser.

## How to re-check

```bash
cd frontend
yarn audit --summary
```

Group the findings by the first package in each advisory path
(`yarn audit --json`). The first package tells you whether the problem ships
to players or only runs on a developer machine or in CI.

## Status

| | Before | After this review |
| --- | --- | --- |
| Total advisories | 375 | 160 |
| Critical | 13 | 7 |
| High | 218 | 55 |

The drop came from refreshing build-tool packages to patched releases inside
their existing version ranges (postcss, nanoid, browserslist, source-map-js,
fast-uri, js-yaml, brace-expansion, cross-spawn). No forced `resolutions`.

### Direct runtime packages

No advisory reaches a package that ships in the browser bundle. axios
(1.22.0) and react-router / react-router-dom (7.18.7) are already on patched
releases; zod is no longer a dependency.

### What is left: Create React App (`react-scripts` 5.0.1)

Every remaining critical and high advisory sits under `react-scripts`.
Create React App is no longer maintained, so these will not be fixed
upstream.

| Area | Packages | Where it runs | Reachable in production? |
| --- | --- | --- | --- |
| Dev server (`yarn start`) | webpack-dev-server, webpack-dev-middleware, http-proxy-middleware, body-parser, compression, proxy-addr, websocket-driver, ws, node-forge, launch-editor, shell-quote, follow-redirects, form-data | Developer machine only | No: the production site is static files on Vercel |
| Build plugins | svgo, nth-check, serialize-javascript, postcss 7, @babel/plugin-transform-modules-systemjs, underscore | `craco build` in CI / Vercel | No: they process our own source files at build time |

**Accepted residual risk:** low for players. The main exposure is a
developer running `yarn start` on an untrusted network. Don't expose the dev
server beyond `localhost`.

**Planned fix:** replace Create React App with a maintained build tool
(for example Vite) as its own planned change. It touches the build, the
test runner (Jest via craco) and path aliases, so it should not be mixed
with feature work.

## Ongoing

`.github/dependabot.yml` asks GitHub for weekly grouped update PRs for the
frontend and backend, and monthly ones for GitHub Actions. `react-scripts`
is ignored until the replacement above. Dependabot **alerts** and security
updates are switched on by the repository owner in
Settings → Code security.
