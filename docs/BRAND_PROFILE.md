# Rookie Quest Keeper — brand profile

**Current look: Slate and Ember** (owner choice, 4 December 2026).

This page is the one place to check before showing Keeper anywhere else:
- the Rookie Quest parent website;
- printed or exported character sheets;
- social images and store listings;
- partner pages.

It summarises the full design contract in [`DESIGN_SYSTEM.md`](./DESIGN_SYSTEM.md). If they ever disagree, `DESIGN_SYSTEM.md` wins and this page should be updated.

A machine-readable copy of the colours and fonts lives in [`brand/keeper-brand-tokens.json`](./brand/keeper-brand-tokens.json).

## The idea in one line

A calm graphite workspace with **one warm ember accent**: modern, neat and quick to read at the table, never neon.

## Colours

| Role | Name | Hex | Use |
|---|---|---|---|
| Page | Graphite | `#111214` | Page background. Flat, with at most the faintest lift at the bottom. |
| Shape | Slate | `#1A1B1F` | Cards, boxes, wheels. One step lighter than the page. |
| Raised | Raised slate | `#1F2024` | Raised panels, menus. |
| Well | Deep slate | `#141517` | Inputs and wells. |
| Edge | Hairline | `rgba(255,255,255,0.10)` | The 1px edge that separates shapes. |
| Text | Off-white | `#EDEDEF` | Main text and headings. |
| Muted text | Ash | `#9C9CA3` | Labels, secondary text. |
| **Accent** | **Ember** | **`#F2994A`** | Primary action, the chosen item, focus. One per area. |
| Accent, bright | Ember glow | `#F5AD6B` | Focus ring, kickers, highlighted numbers. |
| Accent, deep | Ember deep | `#E07E2E` | Start of the ember edge gradient. |
| Accent, light | Ember light | `#F7B77A` | End of the ember edge gradient. |
| Text on ember | Ember ink | `#1A1206` | Label on a solid ember button. |

Status colours stay semantic. They always come with an icon or a word, because the warning amber sits close to ember.

| Status | Hex |
|---|---|
| Success | `#5FA67A` |
| Warning | `#D39A43` |
| Danger | `#B94A4F` |
| Info | `#3C92E0` |

### Rules

- **One accent.** Ember marks the primary action and the chosen item. Ordinary boxes, tabs and buttons are neutral.
- **Glow on one thing only.** Only the chosen, primary or centre shape gets a soft ember glow, and it stays inside the shape. If a screen has several glowing shapes, it is drifting back to neon.
- No pink, magenta, violet or neon blue. These belonged to the retired Neon Coast and Midnight Magenta looks.
- Shapes are told apart by a lightness step and a faint edge, not by glow or thick borders.

## Type

| Role | Font |
|---|---|
| Headings and text | **Inter** (weights 400–700) |
| Logo lettering | **Inter Bold**, already drawn as shapes inside the logo files. |

Do not set headings in Cinzel. Use sentence case for headings and buttons ("Create character", "Open sheet").

## Logo

**The flying-pennant K** (owner-chosen 17 December 2026, concept "4A as
drawn"): a bold K whose upper arm is an ember flag flying from the pole. The
flag stands for the quest; the letter is Keeper. It replaces the campaign book
(16 December 2026), which replaced the hexagon "RQK" badge.

### Note for AI assistants

- Use the files below exactly as they are. Do not redraw, regenerate,
  recolour, stretch or add effects to the logo.
- Do not retype "Rookie Quest Keeper" in a font to stand in for the logo. The
  lettering is drawn shapes inside the file.
- Do not bring back the campaign book, the hexagon badge or any earlier Keeper
  logo. The old file names (`keeper-*`, `rookie-quest-keeper-*`,
  `rqk-hex-logo*`, `rqk-logo-main*`, `rqk-logo-mini*`, `rqk-logo-symbol.png`,
  `/images/logo-*.png`, `/favicon.svg` and `/rook-favicon.svg`) now hold the
  K, so old links show the current logo. Do not use those names in new work.
- Only the owner changes the logo. If a task seems to need a new or altered
  logo, stop and ask.

### Files (all in `frontend/public/brand/`)

| File | Use it for |
|---|---|
| `rqk-symbol.svg` | The K on its own, 24px and larger, on graphite or slate. |
| `rqk-symbol-small.svg` | The tiny-size twin, under 24px (tab icons, the loader). Drawn on a 16px pixel grid with a notched flag so it still reads as a flag. |
| `rqk-favicon.svg` | The browser-tab icon: the twin, with the letter switching to graphite on light browser themes. |
| `rqk-logo.svg` | The K with "Rookie Quest Keeper" on one line, on graphite or slate. |
| `rqk-logo-light.svg` | The same, on white paper or light backgrounds. |
| `rqk-icon.svg` | The K on a graphite rounded square: app icon. |
| `rqk-symbol.png`, `rqk-icon-360.png`, `rqk-social.png` | Image copies for the dice tray, the browser icon and link previews. |

The installed-app icons (`/favicon.png`, `/apple-touch-icon.png`,
`/icons/keeper-192.png`, `/icons/keeper-512.png`,
`/icons/keeper-maskable-512.png`) are made from the same K. The icon
cache-bust is `?v=20261217-1`.

In code, use `BrandMiniLogo` and the constants in
`frontend/src/components/ui/BrandLogo.js` rather than typing a path.

The Rookie Quest website (`LCBlakey24-alt/Rookie-Quest`) keeps its own copy of
these files in `public/brand/keeper/` and lists them in its `docs/BRAND.md`.
When the Keeper logo changes, update that copy too.

### Logo colours and lettering

- On dark backgrounds the letter is off-white `#EDEDEF` and the flag is ember
  `#F2994A`.
- On light backgrounds the letter is graphite `#17181C` and the flag is ember
  deep `#E07E2E`.
- The app icon background is graphite `#17181C`.
- In the name, "Rookie Quest" matches the letter and "Keeper" matches the flag.
- The lettering in the logo is Inter Bold, drawn as shapes. App text stays Inter.

### Do not

- recolour it, or make the letter ember as well as the flag;
- add a glow outside it;
- put it on a busy image;
- use the twin above 24px, or the full K in a browser tab;
- use the campaign book, the hexagon badge or the rook and shield art, or
  link the old file names listed above in new work.

### Character sheets

- The printed and exported character sheets (`design/character-sheet-v8/`
  and the app's copies in `frontend/public/pdf-templates/`) were rebuilt on
  17 December 2026 with the K (`rqk-symbol.png`) in the header. The
  black-and-white sheets use a greyscale copy with a near-black letter and a
  mid-grey flag, made by the build script.

## Shapes and layout

- Rounded boxes, 8–14px radius.
- Hexagons and wheels are Keeper's signature shapes. Ability scores use hexagons; the Home menu is a wheel.
- Compact but never cramped. Every control is at least 44px, so it works with fingers on a phone or tablet.
- Visible focus: a 2px ember ring.

## Voice

Plain, helpful and short:
- **Good:** "Create character", "Open sheet", "Start encounter".
- **Avoid:** dramatic fantasy wording on utility screens.

## Showing Keeper on the Rookie Quest website

When the parent site talks about Keeper, it should look like Keeper:

- **Product accent:** ember `#F2994A`, RGB `242 153 74`, in place of any blue.
- **App mock-ups and screenshots:** a graphite frame (`#111214`/`#1A1B1F`), off-white text and a single ember highlight. No blue gradients.
- **Headings:** the parent site keeps its own heading fonts for its own sections. Inside a Keeper mock-up, use Inter.
- **Avoid clashing with sibling products.** Ember is also an orange, so on pages that show Keeper next to Forge or another orange product, set the two cards apart with the logo and the product name. Do not change Keeper's colour to fix a clash.

A minimal CSS snippet for a Keeper product card:

```css
[data-tone='keeper'] {
  --accent: #f2994a;
  --accent-rgb: 242 153 74;
}
.keeper-mock {
  background: linear-gradient(180deg, #1a1b1f, #111214);
  border: 1px solid rgba(255, 255, 255, 0.10);
  color: #ededef;
}
```

## Printed and exported character sheets

- White paper body, so sheets print cheaply.
- A graphite header and footer band.
- Ember only for the thin rule under the header, the section marks and the ability hexagons.
- Neutral grey box edges and Inter headings.
- A greyscale version that uses no colour at all.

The Slate and Ember templates are `design/character-sheet-v8/` (V7 is the archived Neon Coast set).

## History

| Date | Look | Status |
|---|---|---|
| Nov 2026 | Guild Ledger (ink navy, parchment, brass) | Retired |
| 12 Nov 2026 | Neon Coast on a Dusk sky | Retired |
| 16–17 Nov 2026 | Midnight Magenta | Retired; still an optional theme on the character sheet |
| **4 Dec 2026** | **Slate and Ember** | **Current** |
