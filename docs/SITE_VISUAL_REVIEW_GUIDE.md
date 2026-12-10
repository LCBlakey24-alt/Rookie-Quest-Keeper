# Site visual review guide

Use this guide to verify the current **Slate and Ember** interface (owner choice, 4 December 2026). [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) is authoritative. Earlier navy/gold and neon palettes are historical, not current visual references.

## Visual baseline

- Background: graphite `#111214`.
- Wells and inputs: `#141517`.
- Panels: `#1A1B1F` (campaign surfaces also use `#18191C`).
- Raised cards: `#1F2024`.
- Primary action/accent and focus: ember `#F2994A`.
- Main text: off-white `#EDEDEF`; muted text `#9C9CA3`.
- Inter headings and body; Cinzel is reserved for the wordmark.
- Danger red is reserved for destructive/error states.
- Ordinary panels have faint neutral edges and no glow. Only chosen, primary and central controls may use restrained ember glow.
- Wheels have a circular outer case and central hexagon; do not restore the superseded outer hexagonal case.
- Page geometry belongs to the page/device layout, not to the global theme.

## Required device lanes

Review all important routes in these lanes. Tablet portrait and landscape are deliberately separate because they have different usable workspace widths.

| Lane | Reference size | What to verify |
| --- | --- | --- |
| Mobile portrait | `390 × 844` | Single-task flow, large tap targets, no horizontal scroll, bottom/compact navigation, no desktop floating windows off-screen. |
| Tablet portrait | `768 × 1024` | Compact navigation, mostly single-column content, no wide desktop rail stealing the workspace. |
| Tablet landscape | `1024 × 768` | 1–2 columns only when the actual content area fits them; touch controls remain comfortable. |
| Desktop | `1440 × 900` | Permanent navigation, deliberate multi-panel workspace, no content hidden outside the viewport. |

## Route coverage

Review production routes first:

1. `/`
2. `/auth`
3. `/home`
4. `/characters`
5. `/characters/new`
6. `/characters/import`
7. `/characters/:characterId`
8. `/characters/:characterId/edit`
9. `/campaigns`
10. `/campaign/:campaignId`
11. `/gm-screen/:campaignId`
12. `/gm-second-screen/:campaignId`
13. `/player-display/:campaignId`
14. `/mobile/:campaignId`
15. `/combat/:campaignId`
16. `/homebrew`
17. `/uploads`
18. `/admin`
19. `/account`

Prototype routes were retired and should not be reviewed or reintroduced.

## Review checklist

- No retired red/neon-pink theme colours or decorative gradients are visible.
- No card, panel, modal or floating tool extends outside its usable workspace.
- Desktop does not inherit mobile/tablet geometry and vice versa.
- Tablet portrait does not receive a desktop-width sidebar.
- Text does not shrink below comfortable reading/touch sizes to make a layout fit.
- Inputs are at least 16px on phone where browser zoom behaviour matters.
- Controls have practical touch targets on mobile/tablet.
- Empty/loading/error states use the same graphite system.
- A failed refresh visibly reports stale/unavailable data instead of showing a believable empty state.
- Dice use the current shared 3D experience, with accessible and reduced-motion alternatives. Do not restore the retired flat roller.
- Primary actions use ember; destructive actions use semantic danger red; warning and information colours keep their meaning.

## PDF review

The approved V8 PDFs use white paper, Inter, graphite headings and restrained ember accents. Black-and-white exports, including continuation pages, must remain grayscale. Check real files for editable fields, long entries, equipment, notes space and print margins; see [the PDF handoff](CHARACTER_PDF_EXPORT_HANDOFF.md). Never use real private characters in public screenshots.

## Screenshots

The checked-in Playwright screenshot tooling can be used where appropriate:

```bash
cd tests
npm install
npm run install:browsers
npm run screenshots:site
```

To target a deployment:

```bash
ROOK_SCREENSHOT_BASE_URL=https://your-preview-url.example npm run screenshots:site
```

To focus routes:

```bash
ROOK_SCREENSHOT_ROUTES=/auth,/home,/characters,/campaigns npm run screenshots:site
```

Do not commit generated screenshots unless they are intentionally part of review documentation.
