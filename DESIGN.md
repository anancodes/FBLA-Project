---
name: VolunteerHub — Civic ledger
description: An institutional records website for schools and nonprofits; ink, civic blue and white, serif headings over a sans ledger.
colors:
  background: "#ffffff"
  surface-quiet: "#f2f4f6"
  surface-strong: "#e7ebef"
  ink: "#17212b"
  muted: "#4a5866"
  faint: "#56636f"
  rule: "#d5dbe1"
  rule-strong: "#a9b4be"
  control-line: "#6b7885"
  accent: "#1d4f7a"
  accent-hover: "#163d5f"
  accent-soft: "#e6eef6"
  masthead: "#13263a"
  masthead-ink: "#f1f5f9"
  masthead-muted: "#b9c6d3"
  masthead-hover: "#1e3a55"
  masthead-edge: "#2a4562"
  good: "#1f6b3a"
  good-soft: "#e3f1e7"
  warn: "#8a5a00"
  warn-soft: "#fbf0d9"
  bad: "#a3302a"
  bad-soft: "#f9e3e1"
  progress-low: "#b4433b"
  progress-mid: "#a87900"
  progress-full: "#1f7a43"
  dark-background: "#10171e"
  dark-surface: "#18212a"
  dark-ink: "#e6ebf0"
  dark-accent: "#8db8e0"
  dark-button: "#2f6a9e"
  dark-masthead: "#0b1117"
  overlay: "rgba(12,22,32,.55)"
  print-ink: "#000"
typography:
  display: {fontFamily: '"Source Serif 4", Georgia, serif', fontSize: "clamp(2.75rem, 5vw, 4.25rem)", fontWeight: 650, lineHeight: 1.04, letterSpacing: "-0.025em"}
  h1: {fontFamily: '"Source Serif 4", Georgia, serif', fontSize: "2.5rem", fontWeight: 600, lineHeight: 1.15, letterSpacing: "-0.015em"}
  h2: {fontFamily: '"Source Serif 4", Georgia, serif', fontSize: "1.5rem", fontWeight: 600, lineHeight: 1.25, letterSpacing: "-0.012em"}
  h3: {fontFamily: '"Public Sans", "Segoe UI", sans-serif', fontSize: "1.125rem", fontWeight: 600, lineHeight: 1.35}
  body: {fontFamily: '"Public Sans", "Segoe UI", sans-serif', fontSize: "1rem", fontWeight: 400, lineHeight: 1.55}
  small: {fontFamily: '"Public Sans", "Segoe UI", sans-serif', fontSize: "0.875rem", fontWeight: 400, lineHeight: 1.5}
  micro: {fontFamily: '"Public Sans", "Segoe UI", sans-serif', fontSize: "0.8125rem", fontWeight: 600, lineHeight: 1.4}
rounded: {control: "3px", menu: "4px", dialog: "6px"}
spacing: {s1: "4px", s2: "8px", s3: "12px", s4: "16px", s5: "24px", s6: "32px", s7: "48px", s8: "64px", column: "1200px"}
---

# Design System: VolunteerHub — Civic ledger

The full specification, generation record and rationale live in [design-system/MASTER.md](design-system/MASTER.md). The implementation is `volunteerhub-web/vh-web/css/civic.css`, loaded after `styles.css`, `open-agenda.css` and `landing.css`.

## Summary

- **Feel:** institutional and civic, like a well-run public library or city services site. Records first; one accent.
- **Frame:** dark left rail at 900px and above, dark masthead below 900px, with secondary links grouped on narrow phones, white reading column up to 1200px, quiet gray footer.
- **Type:** Source Serif 4 for display and page and section headings; Public Sans for everything read in a row, field or button, with tabular figures.
- **Structure:** 2px ink rules under page titles and table heads, 1px rules between records, a shared 10.5rem lead column for dates and status marks.
- **Color:** ink on white; civic blue `#1d4f7a` for actions, links and location; green, amber and red only for status, always with a word.
- **Shape and depth:** 3px controls, 4px menus, 6px dialogs; a single shadow for floating layers.
- **Motion:** state changes only; reduced motion removes all transitions.

## Do

- Keep ordinary web links, browser history, natural scrolling and every destination reachable on phones.
- Keep text-size, theme and high-contrast preferences working; status always pairs color with text.
- Use the page header pattern (title left, one primary action right) on every page.

## Don't

- Tinted cards, icon tiles, pill buttons, gradients, glows, scroll-triggered fades, ALL-CAPS labels.
- More than one accent color, or color without a text label for status.
- Sample organizations or demo records presented as real partners or usage.
