# Theme picker (Nocturne, Ivoire calme, Soft) — design

**Status:** implemented
**Date:** 2026-12-06

## Problem

Hoopoe ships one look, "Nocturne": a charcoal background with sage and
terracotta accents and the Fraunces serif. Some people prefer a light
interface, especially in daylight or on a laptop next to a window. The
2026-10-27 brainstorm kept Nocturne as the default and picked two light
directions to offer next to it:

- **Ivoire calme** (`ivory-directions.html`, option 1): warm ivory paper,
  deep sage for positives, amber as the "lamp" (a glow behind the net worth,
  budgets close to their limit), terracotta for negatives. The same fonts as
  today. Inspired by Homey and Apple Home.
- **Soft** (`style-directions.html`, option C): lavender background, white
  cards, a violet accent, green and red for money, and Plus Jakarta Sans
  everywhere. Rounder corners and a diffuse violet shadow. In the spirit of
  Monzo and Revolut.

## Goals

- Three themes, switchable in **Settings > General**: Nocturne (default),
  Ivoire calme, Soft.
- The choice persists across reloads and applies before first paint (no
  dark flash on a light theme, splash screen included).
- Same layout and same screens in every theme. Only colours, fonts, shadows,
  corner radii and the page's background wash change.
- Text on the two light themes meets **WCAG AA** (4.5:1 for text, 3:1 for
  large display figures and non-text UI) for the class pairings the app
  actually uses. A unit test enforces it.
- Nocturne looks exactly as it does today.

## Non-goals

- Following the OS `prefers-color-scheme` automatically. It can come later
  as a fourth "System" choice; it isn't in the brainstorm.
- Per-theme layout changes from the mockups: pill navigation and tinted
  account cards (Soft), the lit tiles and rings of the other ivory takes.
  Only tokens change in v1.
- Re-colouring user-chosen category colours. They are data, so they keep
  their hex values in every theme.
- Fixing Nocturne's existing low-contrast tertiary text (`ink-500` on
  `ink-950` is about 3.4:1). It's a separate change that alters the default
  look.

## Design

### Tokens: RGB-channel CSS variables

The Tailwind palettes `ink`, `sage` and `clay` are hard-coded hex values in
`frontend/tailwind.config.js` today, used about 1,600 times across the app.
`amber` (warnings) and `sky` (info) come from Tailwind's defaults. All five
become CSS variables holding **space-separated RGB channels**:

```css
:root, :root[data-theme='nocturne'] { --ink-950: 11 13 17; … }
:root[data-theme='ivoire']         { --ink-950: 250 246 238; … }
```

and the Tailwind colours point at them:
`ink: { 950: 'rgb(var(--ink-950) / <alpha-value>)', … }`. The
`<alpha-value>` placeholder keeps every opacity modifier (`bg-ink-900/60`,
`border-sage-800/60`) working unchanged. No component class names change.

A sixth colour, `accent`, is added for the brand accent (primary button,
focus ring, active navigation, logo). It equals sage in Nocturne and
Ivoire, and violet in Soft, where sage stays the green for "positive".

**Single source of truth:** `frontend/src/theme/themes.ts` holds every
theme's palette as hex values plus its non-colour tokens. The Tailwind
config imports it: one plugin emits the `:root[data-theme=…]` blocks, and
the colour map is generated from the step lists. The contrast test imports
the same file, so the values tested are the values shipped.

### The scales are roles, not hues

In Nocturne the `ink` scale runs from page background (950) to hero text
(50), and the `sage`/`clay` steps are used by role: `-300` is the colour of
a positive or negative amount, `-800`/`-900` are tinted backgrounds and
borders for badges. The light themes keep those **roles** and invert the
lightness:

| Step | Role in the app | Nocturne | Ivoire calme | Soft |
|---|---|---|---|---|
| `ink-950` | page background | `#0b0d11` | `#faf6ee` | `#f5f2ff` |
| `ink-900` | cards, surfaces | `#11141a` | `#fffdf8` | `#ffffff` |
| `ink-850` | hover / sidebar | `#161a21` | `#f3ecdf` | `#f1edfc` |
| `ink-800` | borders | `#1d2230` | `#e7dfcf` | `#ebe5fb` |
| `ink-500` | tertiary text | `#5b6478` | AA on page | AA on page |
| `ink-400` | secondary text | `#7c8493` | AA on page | AA on page |
| `ink-100` | body text | `#e6e8ed` | `#2b2823` | `#1e1a2e` |
| `sage-300` | positive amount, primary button | `#7dd3c0` | `#4c7561` | green, AA |
| `clay-300` | negative amount | `#e69782` | terracotta, AA | red, AA |
| `amber-300` | warning text | Tailwind | dark amber, AA | dark amber, AA |

The mockups' secondary text colours (`#8b8374`, `#7a7393`) and money
colours (`#c4614a`, `#0f9f75`, `#e5484d`) fail AA as text on their
backgrounds, so the text steps are darker versions of the same hues. The
mockup values are kept for fills (bars, chart areas, the amber glow), which
only need 3:1 or are decorative.

### Non-colour tokens

Each theme also sets:

- `--font-sans`, `--font-display`, `--font-mono`. Soft sets all three to
  Plus Jakarta Sans (self-hosted through `@fontsource-variable`, like the
  other fonts, so there are no runtime CDN calls). The others keep Hanken
  Grotesk, Fraunces and JetBrains Mono.
- `--radius-surface` for `.surface` cards: 16px in Nocturne and Ivoire,
  18px in Soft.
- `--shadow-soft` and `--shadow-card`: black shadows in Nocturne, warm
  brown and soft violet shadows in the light themes.
- `--halo-1` and `--halo-2`: the two radial washes on `body`. Nocturne keeps
  its sage and clay glows. Ivoire puts the amber "lamp" in the top-left
  corner. Soft uses a faint violet.
- `--noise-opacity` for the grain overlay, which is lighter on light
  backgrounds.
- `color-scheme`: `dark` for Nocturne, `light` for the others, so native
  scrollbars, date pickers and select menus match.

### Persistence and first paint

The choice is stored **per device** in `localStorage` under `hoopoe.theme`,
like the language (`athena.lang`). It isn't a server setting because it has
to apply before the app knows who is signed in: on the login page, the
splash screen and the lock screen. A device-level choice also suits a
phone used in daylight and a desktop used at night.

A small inline script at the top of `index.html` reads the key, validates
it against the three ids (falling back to `nocturne`), sets
`<html data-theme>` and updates `<meta name="theme-color">` before anything
paints. The splash screen's background, plate and wordmark colours have
`[data-theme]` overrides in the same inline `<style>`.

`frontend/src/theme/theme.ts` exposes `readTheme()`, `applyTheme(id)` (sets
the attribute and meta colour, then saves) and a `useTheme()` hook for the
picker. Storage errors (private mode, full disk) are ignored and the theme
still applies to the session.

### Settings UI

A new "Appearance" section at the top of Settings > General: a radio group
of three cards, each with a small swatch preview (background, card, accent
and a positive/negative pair) and the theme's name. Choosing a card applies
the theme at once. Keyboard: arrow keys move inside the radio group, as
native radios do. "Reset to defaults" doesn't touch the theme, because it
resets server settings and the theme is a device preference.

### Charts and hard-coded colours

`Sankey`, `BalanceChart`, `CategoryDonut` and `PlacementsChart` draw SVG
with literal hex values (`#7dd3c0`, `#5b6478`, `#0b0d11`…). They switch to
`rgb(var(--sage-300))`-style values through a tiny `themeColor('sage', 300)`
helper, so they follow the theme. One visible change in Nocturne: the
BalanceChart drift marker moves from a one-off `#f6c177` to `amber-300`
(`#fcd34d`), so it can follow the light themes. The categorical palettes used to colour
categories that have no colour of their own stay fixed: they are mid-tone
hues that read on both dark and light backgrounds.

### Privacy mode

The blur (`blur(16px) saturate(0) brightness(0.75)`) is independent of
colours. It is checked on the light themes by screenshots of the demo
build: the amounts must still be unreadable.

## Testing

- `theme/__tests__/contrast.test.ts`: for Ivoire and Soft, every text
  pairing in a table taken from real class usage (body, secondary and
  tertiary text on the page and on cards; positive, negative and warning
  amounts; primary and danger buttons; sage, clay and amber badges with
  their alpha backgrounds composited) meets 4.5:1. Large display figures
  and focus rings meet 3:1. It also checks that Nocturne's values are
  byte-for-byte the previous `tailwind.config.js` hex values.
- `theme/__tests__/theme.test.ts`: read, apply, persist, fall back on an
  unknown or missing value, survive a throwing `localStorage`.
- `pages/Settings/__tests__/SettingsGeneral.theme.test.tsx`: the picker
  lists the three themes, shows the current one as checked, and applies and
  persists a click.
- Manual and visual: the demo build screenshotted on the Dashboard,
  Transactions and Settings in all three themes, with privacy mode on.
