# Atarline design

Who uses Atarline: people at the counter of a cell phone store, often older and often busy with a customer
in front of them. So the app aims to be calm, readable and hard to get lost in, with a little warmth.
Facebook's app was the reference for that feel: big labeled menu items, rounded cards on a soft grey
background, round icon buttons and pill-shaped filters.

## Rules

- **Readable first.** 16px body text, the Atkinson Hyperlegible Next font (made for low vision), text
  contrast of at least 4.5:1 in both themes, and no ALL-CAPS labels.
- **Big targets.** Buttons, inputs and menu items are at least 44px tall.
- **Words, not just icons.** Every menu item and main button has a text label. Use plain words:
  "Customers", "Pay a bill", "Running low", "Owes the store".
- **One highlighter.** The store's highlight color (lime by default) marks the things that need someone
  today: a repair waiting 3+ days, a late bill, an out-of-stock product, a KPI card that needs action.
  Use it for nothing else, so it keeps its meaning.
- **Each screen answers its questions first.** The home screen shows how today is going, who is waiting,
  who to call and what to reorder. Every card links to the page where that work gets done.

## Colors

Colors are CSS variables in `frontend/src/styles.css`. `:root` holds light mode and `[data-theme="dark"]`
holds dark mode. Tailwind classes map onto them (`bg-surface`, `text-ink`, `text-muted`, `bg-primary`, ...).
The old Tailwind grey, blue and red scales are remapped too, so existing classes still follow the theme.

| Token | Use |
|---|---|
| `canvas` | Page background behind the cards |
| `surface`, `surface-2`, `surface-3` | Cards; hovered rows and table headers; pills and quiet buttons |
| `line`, `line-strong` | Dividers; input borders |
| `ink`, `ink-2`, `muted` | Headings and values; body text; secondary text |
| `primary` | Main buttons, links, the selected menu item (the store's main color) |
| `accent` + `on-accent` | The highlighter (the store's highlight color) |
| `alert` (the `red-*` scale) | Errors, refunds, late things (the store's warning color) |
| `success`, `warning` | Paid, saved; needs a look |

**Store colors.** Each store picks three colors in Settings (`brand_primary`, `brand_accent` and
`brand_alert` in `store_settings`). `BrandingService` sets them on `<html>` when the app loads. If white
text on the main color wouldn't reach 4.5:1, `readableFill()` darkens the color just enough for buttons.
The presets are in `core/services/branding.ts`.

**Light or dark.** This is each person's choice, saved in their browser: Light, Dark, or Match this
device (`ThemeService`). `public/theme-init.js` applies it before the app starts, so the screen doesn't
flash.

## Building blocks (in `styles.css`)

- Layout: `.page`, `.page-title`, `.page-subtitle`, `.panel`, `.panel-title`
- Buttons: `.btn-primary-action`, `.btn-outline`, `.btn-quiet`, `.btn-danger-outline`, `.icon-btn`
- Forms: `.field` (a label wrapping its input), `.choice` / `.choice-selected` (big radio cards)
- Status: `.status-badge`, `.attention` (the highlighter), `.alert-error`, `.alert-success`
- Filters and tabs: `.chip` / `.chip-on`, `.tab-nav` / `.tab-button` (scrolls sideways on phones)
- Home screen: `.kpi`, `.kpi-label`, `.kpi-value`, `.kpi-note`, `.kpi-attention`
- Tables: `.data-table`; money and numbers use `.money` (lined-up digits)

## Charts

There is no chart library. `features/dashboard/components/day-columns` draws a single-series column chart
as SVG in the store's main color. Hovering or tapping a day shows its numbers. Every chart has a
"Show as table" switch and a text summary for screen readers.

## Labels

Product labels (`features/inventory/pages/labels-print`) are always black on white, whatever the theme,
so they scan. `app-barcode` draws the bars with JsBarcode as SVG without text; the digits are printed
underneath in HTML. Keep a quiet zone around the bars and check a change by scanning a printed label.

## Logo

Until stores can upload a logo, `app-store-mark` shows the store's initials on its main color.

## Checking a change

Look at the page at 1440px and 375px wide, in light and dark, with no console errors. Check it both as an
admin and as staff: staff never see commission, and they see no money totals when the store uses blind
closing.
