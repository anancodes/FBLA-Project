# VolunteerHub design system — "Civic ledger"

Source of truth for every page. Implemented in `volunteerhub-web/vh-web/css/civic.css`, the last stylesheet the site loads.

## How it was produced

1. `ui-ux-pro-max` (v2.2.3, MIT, installed at `.claude/skills/ui-ux-pro-max`) generated and persisted the starting system:
   `python3 .claude/skills/ui-ux-pro-max/scripts/search.py "government public service records" --design-system --persist --tokens css -p "VolunteerHub" --output-dir .`
   Output: `design-system/volunteerhub/MASTER.md`, `tokens.css`, `tokens.json`.
2. The first query ("nonprofit volunteer management civic institutional") returned a blue SaaS palette on a tinted blue background, Outfit/Work Sans and a Hero + Features + CTA layout. That repeats three defaults the brief rejects, so it was not persisted. The retry matched **Government/Public Service → "Accessible & Ethical"** style, which fits a school and nonprofit records tool.
3. Project decisions below override three parts of the generated file:
   - **Palette:** the generated hexes are stock Tailwind slate/sky (`#0F172A`, `#0369A1`, `#F8FAFC`), the "standard template" look the owner wants to leave. The roles are kept; the values are replaced with an ink-and-civic-blue set and a pure white background.
   - **Type:** the generator chose Atkinson Hyperlegible, which the owner rejected as artificial-looking. It is replaced with Source Serif 4 headings and Public Sans text.
   - **Pattern:** "Minimal Single Column" applies to the public home page only. The workspace uses the ledger layout below.

## Principles

- **Records first.** Dates, names, hours and status are the product. Everything else stays quiet.
- **One accent.** Civic blue marks actions, links and where you are. Status colors (green, amber, red) appear only for status, always with a word.
- **Rules, not boxes.** Hierarchy comes from type size, weight and horizontal rules: a 2px ink rule under page titles and table heads, 1px rules between records. No cards inside cards, no tinted tiles behind icons.
- **Institutional, not trendy.** A dark desktop sidebar and narrow-screen masthead with plain text navigation, like a public library or city services site. Square-ish corners, no glass, no glow, no gradients.

## Tokens

| Role | Light | Dark |
|---|---|---|
| Background / surface | `#ffffff` | `#10171e` |
| Quiet surface (footer, summaries, table hover) | `#f2f4f6` | `#18212a` |
| Ink (text) | `#17212b` | `#e6ebf0` |
| Muted text | `#4a5866` (7.3:1 on white) | `#a7b3bf` |
| Rule | `#d5dbe1` | `#26323d` |
| Strong rule / control border | `#a9b4be` / `#6b7885` | `#3d4b58` / `#7d8a97` |
| Accent (links, current location) | `#1d4f7a` (8.6:1 on white) | `#8db8e0` |
| Primary button | `#1d4f7a`, white text | `#2f6a9e`, white text |
| Masthead | `#13263a`, text `#f1f5f9` | `#0b1117`, text `#e6ebf0` |
| Status | good `#1f6b3a` · warning `#8a5a00` · error `#a3302a` | `#8fcca2` · `#e2c07a` · `#f0a29b` |

High contrast promotes every rule and muted text to ink and removes tinted surfaces.

## Type

- **Display and headings:** Source Serif 4 (OFL, self-hosted, optical sizes), weight 600–650, tracking −0.012 to −0.025em.
- **Text, labels and controls:** Public Sans (OFL, self-hosted), weights 400/500/600/700, tabular figures for every date, time and amount.
- **Scale (16px root, user-adjustable 13–21px):** display `clamp(2.75rem, 5vw, 4.25rem)` · h1 `2.5rem` · h2 `1.5rem` · h3 `1.125rem` (sans, 600) · body `1rem`/1.55 · small `.875rem` · micro `.8125rem`. Phones: h1 `2rem`, h2 `1.3125rem`.
- Headings are serif; anything you read in a row, a field or a button is sans.

## Space, shape, depth

- 8px rhythm: 4 · 8 · 12 · 16 · 24 · 32 · 48 · 64.
- Content column: max 1200px, centered, 24px minimum gutter.
- Corners: controls 3px, menus 4px, dialogs 6px, progress bars square.
- Depth: none on page content. One shadow (`0 10px 28px rgba(19,38,58,.16)`) for menus, popovers and dialogs only.

## Layout

- **Masthead:** brand, Help, Display settings and the account on one dark row; the role's sections as text links on a second row, current page marked with a 4px bar.
- **Page header:** serif title left, the page's one primary action right, 2px ink rule beneath.
- **Ledger grid:** lists share a 10.5rem lead column (date and time, or a status mark), the item, and its action, so titles in different sections start on the same line.
- **Tables:** 2px ink rule on top, bold column names, 1px rules between rows, quiet row hover.
- **Public home:** statement and two actions on the left, one photograph on the right; role choices as two ruled columns; the three-step process under ink rules.

## Motion

Only to show a change of state: 150ms color changes on controls, a rotating chevron on disclosures. No scroll-triggered fades (the role-card fade-in was removed), no springs, no hover lifts. `prefers-reduced-motion` turns all of it off.

## Rejected defaults

Inter/Roboto/Open Sans/Lato/system fonts as primary type · purple-blue gradients and gradient text · tinted "safe" page backgrounds · centered hero + three identical cards · nested cards · rounded icon tiles above headings · glassmorphism and glows · emoji icons · decorative hover effects · pill-shaped buttons · ALL-CAPS eyebrow labels.
