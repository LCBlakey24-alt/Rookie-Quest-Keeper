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
| Logo lettering | **Oxanium 800**, already drawn inside the logo files. Do not set other text in it. |

Do not set headings in Cinzel. Use sentence case for headings and buttons ("Create character", "Open sheet").

## Logo

**The campaign book** (owner-approved 16 December 2026): an orange book with a
d20 on the cover and a bookmark hanging out. It replaces the hexagon "RQK"
badge.

### Note for AI assistants

- Use the files below exactly as they are. Do not redraw, regenerate,
  recolour, stretch or add effects to the logo.
- Do not retype "Rookie Quest Keeper" in a font to stand in for the logo. The
  lettering is drawn shapes inside the file.
- Do not bring back the hexagon badge or any earlier Keeper logo, even though
  some of those files are still in `frontend/public/brand/`.
- Only the owner changes the logo. If a task seems to need a new or altered
  logo, stop and ask.

### Files (all in `frontend/public/brand/`)

| File | Use it for |
|---|---|
| `rqk-symbol.svg` | The book on its own, 48px and larger. |
| `rqk-symbol-small.svg` | The book with a simpler, bolder die, under 48px. |
| `rqk-logo.svg` | The book with ROOKIE / QUEST / KEEPER beside it, on graphite or slate. |
| `rqk-logo-light.svg` | The same, on white paper or light backgrounds. |
| `rqk-icon.svg` | The book on a graphite rounded square: app icon. |
| `rqk-symbol.png`, `rqk-icon-360.png`, `rqk-social.png` | Image copies for the dice tray, the browser icon and link previews. |

In code, use `BrandMiniLogo` and the constants in
`frontend/src/components/ui/BrandLogo.js` rather than typing a path.

### Logo colours and lettering

- The book runs from `#FCA23C` at the top through `#EE8A34` to `#C2622B`.
  Pages are cream `#FFF1DC`, the bookmark is `#FFC978`, and the die and icon
  background are graphite `#17181C`.
- "ROOKIE QUEST" is white (graphite on light backgrounds); "KEEPER" is orange.
- The lettering in the logo is Oxanium 800. App text stays Inter.

### Do not

- recolour it;
- add a glow outside it;
- put it on a busy image;
- use the hexagon badge (`rqk-hex-logo*`), the older `rqk-logo-main*`,
  `rqk-logo-mini*`, `keeper-*` or `rookie-quest-keeper-*` files, or the rook
  and shield files.

### Character sheets

- The printed and exported character sheets (`design/character-sheet-v8/`
  and the app's copies in `frontend/public/pdf-templates/`) were re-built on
  16 December 2026 with the campaign book (`rqk-symbol.png`) in the header.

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
