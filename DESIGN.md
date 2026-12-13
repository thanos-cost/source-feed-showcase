---
name: Source Feed
description: A daily card catalogue of outside finds, one drawer per project.
colors:
  catalogue-red: "#B8342B"
  oak: "#3B2A1E"
  oak-raised: "#4A3627"
  oak-ink: "#EADBC8"
  oak-muted: "#C2AB91"
  buff-ground: "#EEE5D3"
  card-stock: "#FFFDF7"
  card-stock-lit: "#FBF3E2"
  saved-wash: "#F3EADB"
  button-face: "#FFFFFF"
  button-face-hover: "#FFFBF2"
  iron-ink: "#1F1A16"
  iron-ink-soft: "#3A3029"
  pencil: "#6A5D4F"
  card-rule: "#DDD0BB"
  card-rule-faint: "#ECE3D2"
  brass-rule: "#B9A58C"
  button-rule-hover: "#C7B79E"
typography:
  display:
    fontFamily: "Tinos, \"Times New Roman\", Times, serif"
    fontSize: "2.125rem"
    fontWeight: 400
    letterSpacing: "-0.01em"
  headline:
    fontFamily: "Tinos, \"Times New Roman\", Times, serif"
    fontSize: "1.375rem"
    fontWeight: 400
  title:
    fontFamily: "Tinos, \"Times New Roman\", Times, serif"
    fontSize: "1.1875rem"
    fontWeight: 400
    lineHeight: 1.3
  title-strong:
    fontFamily: "Tinos, \"Times New Roman\", Times, serif"
    fontSize: "1.1875rem"
    fontWeight: 700
  body:
    fontFamily: "Tinos, \"Times New Roman\", Times, serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  body-panel:
    fontFamily: "Tinos, \"Times New Roman\", Times, serif"
    fontSize: "0.9688rem"
    fontWeight: 400
    lineHeight: 1.55
  meta:
    fontFamily: "Tinos, \"Times New Roman\", Times, serif"
    fontSize: "0.875rem"
    fontWeight: 400
  small:
    fontFamily: "Tinos, \"Times New Roman\", Times, serif"
    fontSize: "0.8125rem"
    fontWeight: 400
  label:
    fontFamily: "Tinos, \"Times New Roman\", Times, serif"
    fontSize: "0.75rem"
    fontWeight: 400
    letterSpacing: "0.08em"
  callno:
    fontFamily: "\"Courier Prime\", \"Courier New\", monospace"
    fontSize: "0.875rem"
    fontWeight: 400
  stamp:
    fontFamily: "\"Courier Prime\", \"Courier New\", monospace"
    fontSize: "0.6875rem"
    fontWeight: 400
    letterSpacing: "0.06em"
rounded:
  stamp: "2px"
  chip: "3px"
  control: "4px"
  drawer: "6px"
  tab: "8px"
spacing:
  hair: "3px"
  xs: "6px"
  sm: "12px"
  md: "18px"
  lg: "24px"
  xl: "28px"
  drawer-gap: "40px"
components:
  rail:
    backgroundColor: "{colors.oak}"
    textColor: "{colors.oak-ink}"
    width: "232px"
    padding: "28px 18px 24px"
  rail-nav-item:
    textColor: "{colors.oak-ink}"
    rounded: "{rounded.control}"
    padding: "9px 10px"
  rail-nav-item-hover:
    backgroundColor: "{colors.oak-raised}"
  rail-nav-item-current:
    backgroundColor: "rgba(255,255,255,0.1)"
    textColor: "{colors.button-face}"
  guide-tab:
    backgroundColor: "{colors.card-stock}"
    typography: "{typography.title-strong}"
    rounded: "8px 8px 0 0"
    padding: "10px 20px 8px"
  drawer-body:
    backgroundColor: "{colors.card-stock}"
    rounded: "0 6px 6px 6px"
    padding: "4px 24px 6px"
  column-header:
    textColor: "{colors.pencil}"
    typography: "{typography.label}"
    padding: "12px 0 7px"
  card-row:
    backgroundColor: "{colors.card-stock}"
    textColor: "{colors.iron-ink}"
    padding: "16px 0 15px"
  card-row-current:
    backgroundColor: "{colors.card-stock-lit}"
  callno:
    textColor: "{colors.catalogue-red}"
    typography: "{typography.callno}"
  button:
    backgroundColor: "{colors.button-face}"
    textColor: "{colors.iron-ink-soft}"
    typography: "{typography.meta}"
    rounded: "{rounded.control}"
    height: "32px"
    padding: "0 10px"
  button-hover:
    backgroundColor: "{colors.button-face-hover}"
  button-pressed:
    backgroundColor: "{colors.oak}"
    textColor: "{colors.button-face}"
  button-save-pressed:
    backgroundColor: "{colors.saved-wash}"
    textColor: "{colors.oak}"
  button-write:
    backgroundColor: "{colors.button-face}"
    textColor: "{colors.iron-ink-soft}"
    rounded: "{rounded.control}"
    height: "30px"
    padding: "0 10px"
  link-catalogue:
    textColor: "{colors.catalogue-red}"
    padding: "0"
  link-quiet:
    textColor: "{colors.pencil}"
    padding: "0"
  link-oak:
    textColor: "{colors.oak}"
    padding: "0"
  stamp:
    textColor: "{colors.oak}"
    typography: "{typography.stamp}"
    rounded: "{rounded.stamp}"
    padding: "1px 4px"
  panel:
    textColor: "{colors.iron-ink-soft}"
    typography: "{typography.body-panel}"
    padding: "12px 0 2px"
    width: "72ch"
  end-line:
    textColor: "{colors.pencil}"
    typography: "{typography.headline}"
    padding: "18px 0 0"
    width: "68ch"
---

# Design System: Source Feed

## Overview

**Creative North Star: "The Card Catalogue"**

Each day's finds are filed as catalogue cards, one drawer per project, and the owner works each drawer card by card. The room is a library reading desk: an oak rail down the left edge, a warm buff ground, drawers of cream card stock, iron-black serif type, and one catalogue red that marks the ruled header line and the call number on every card. Everything readable is set in a Times-metric serif. A typewriter face appears only where the page carries data: call numbers, date stamps, key caps and score figures.

The density is that of a working index, not a magazine. Rows sit in fixed columns (call number, item, age, your view) so the eye runs down titles and ages without hunting, and the note opens in place below the subtitle instead of sending the reader away. Depth is almost nil: card stock sits on buff with a hairline border and a one-pixel shadow, the way a drawer sits in a cabinet. Reacting to a card fades it and files a small typed stamp under its call number; the drawer counts down to "done" and the page ends on a ruled closing line, because an edition is never padded.

The world refuses the category default of a neutral sans-serif feed list with thumbnails and a hover toolbar. The owner also refused a busy dashboard, gamification, a news-site look and a bland template. Light only for now: morning desk use in daylight; dark mode is unresolved, not ruled out.

**Key Characteristics:**
- Oak rail, buff ground, cream card stock, iron ink, one catalogue red.
- Tinos (a Times New Roman metric match) for all reading text; Courier Prime only for data.
- Fixed four-column card rows under a 2px red ruled header.
- Guide-card tabs, staggered across drawers, name each project.
- Hairline rules and small radii (2px to 8px); almost no shadow.
- State is shown by fading and typed stamps, not by badges or colour fills.

## Colors

A warm, low-chroma library palette of oak, buff and cream, with one saturated red used as a mark rather than a fill.

### Primary
- **Catalogue Red** (#B8342B): the red of a ruled index card. Reserved by the owner for exactly three marks: the 2px ruled line under each drawer's column header, the call number on each card, and the "Read more" / "Show less" link. At narrow widths, where the column header is hidden, the same 2px red rule moves to the top of the first card. Contrast 5.8:1 on card stock.

### Secondary
- **Oak** (#3B2A1E): the rail, the 2px closing rule of the end line, the pressed state of the Up and Down buttons, the text and border of a pressed Save, typed stamps, and the quiet action links ("Undo", "Rewrite with the stronger model").
- **Raised Oak** (#4A3627): rail item hover.
- **Rail Cream** (#EADBC8): rail text and key-cap glyphs (10:1 on oak).
- **Rail Pencil** (#C2AB91): secondary rail text: item counts, date line, keyboard legend (6.2:1 on oak).

### Neutral
- **Buff Ground** (#EEE5D3): the page behind the drawers, and the scrollbar track.
- **Card Stock** (#FFFDF7): every drawer surface and guide-card tab. The one content surface.
- **Lit Card Stock** (#FBF3E2): the current card's row wash (keyboard focus or the card being worked).
- **Saved Wash** (#F3EADB): the face of a pressed Save button.
- **Button Face** (#FFFFFF) / **Button Face Hover** (#FFFBF2): the face of resting and hovered buttons; white also carries the brand name and current rail item.
- **Iron Ink** (#1F1A16): titles and primary text; the "from an earlier day" flag; error status text.
- **Soft Iron Ink** (#3A3029): notes, briefing text, button labels (12.6:1 on card stock).
- **Pencil** (#6A5D4F): metadata, ages, column-header labels, quiet links, reacted cards, footnotes (6.3:1 on card stock, 5.1:1 on buff).
- **Card Rule** (#DDD0BB): drawer and tab borders, button borders, the rule above an open panel.
- **Faint Card Rule** (#ECE3D2): the hairline between card rows, score rows and the panel footer.
- **Brass Rule** (#B9A58C): the border of typed stamps and the underline of oak links.
- **Button Rule Hover** (#C7B79E): button border on hover.

Link underlines are tinted, not inherited: red links underline in #D9B2A7 at rest and full red on hover; title links underline in #C9A99B on hover only. Text selection is #E9C9B5.

### Named Rules
**The Three Red Marks Rule.** Catalogue red marks the ruled header line, the call number and "Read more" / "Show less". Nothing else is red: not headings, not buttons, not errors, not counts. If a new page wants red for anything else, it is wrong.

**The One Surface Rule.** Card stock on buff is the only surface pairing. Panels open inside the card on the same stock, separated by a hairline, never as a nested card.

## Typography

**Display Font:** Tinos (with "Times New Roman", Times, serif)
**Body Font:** Tinos (same stack)
**Label/Mono Font:** Courier Prime (with "Courier New", monospace)

**Character:** A Times-metric book serif reads like a catalogue card typed and printed for a library; the typewriter face is the clerk's hand, used only where the card carries a number or a stamp. Both are self-hosted (Tinos 400 and 700, Courier Prime 400, latin and latin-ext subsets in `design/assets/fonts`).

### Hierarchy
- **Display** (400, 2.125rem / 34px, -0.01em): the page heading ("Today").
- **Headline** (400, 1.375rem / 22px): the end line heading. The brand name in the rail uses this size at 700 in white with +0.005em tracking.
- **Title** (400, 1.1875rem / 19px, line-height 1.3, balanced wrap): card titles. At 700, the same size names the project on a guide-card tab.
- **Rail nav** (400, 1.0625rem / 17px; 700 when current): page selector items.
- **Body** (400, 1rem, line-height 1.5, max 68ch): the two-line note under each title; the age column (tabular figures); the end line paragraph.
- **Panel body** (400, 0.9688rem / 15.5px, line-height 1.55, max 72ch): briefing sections and briefing status lines.
- **Link / note** (400, 0.9375rem / 15px): "Read more", "Why shown", drawer notes, the "Drawer done" line, score table.
- **Meta** (400, 0.875rem / 14px): type · source line, cards left on a tab, button labels, rail date line, panel footer.
- **Small** (400, 0.8125rem / 13px): rail counts, keyboard legend, the sample label.
- **Label** (400, 0.75rem / 12px, +0.08em, uppercase): column-header labels and briefing section headings only.
- **Call number** (Courier Prime 400, 0.875rem): call numbers, and score figures in the Why shown table.
- **Stamp** (Courier Prime 400, 0.6875rem / 11px, +0.06em, uppercase text): typed stamps; key caps use Courier Prime at 0.75rem.

Type steps exposed as custom properties: 0.8125, 1, 1.1875, 1.375, 2.125rem.

### Named Rules
**The Typewriter-for-Data Rule.** Courier Prime sets only data: call numbers, stamps, key caps and score figures. Prose, labels and controls are always Tinos.

**The Two Weights Rule.** Tinos is used at 400 and 700 only. Bold is for names (brand, project tab, current page, the score total, "from an earlier day"), never for emphasis inside prose. The page heading is regular weight.

## Layout

A two-column desktop frame: a sticky full-height oak rail 232px wide at left, and a main column padded 36px top, clamp(20px, 4vw, 56px) sides, 64px bottom, capped at 1180px. The page head sets the heading, summary and any label on one baseline-aligned wrapping line (gap 6px by 18px), 28px above the first drawer.

Drawers stack with 40px between them. Each drawer body is padded 4px 24px 6px. Card rows share one grid with the column header: 96px call number, flexible item column, 84px age, 248px "your view", gap 24px. Rows are padded 16px top and 15px bottom and aligned to the top. Inside a row: facts 3px under the title, note 7px under facts, links 6px under the note (18px apart), an open panel 12px under the links.

The guide-card tabs stagger across drawers like a real catalogue: the first drawer's tab sits at the left edge, the second at 33%, the third at 66%, then the cycle repeats.

The main target is the Mac desktop. Two narrower layouts follow it. At 1100px and below, the column header hides, tabs stop staggering, the row becomes 84px / flexible / 72px with the actions wrapping under the item, and the red rule moves to the first card's top.

At 760px and below is the phone layout, which the owner uses on the iPhone (#80). The rail splits in two: the brand stays in an oak band at the top that scrolls away, and the page selector becomes the bottom bar (see Components, Rail). The date, paid use and key legend are hidden. Main padding is 24px 16px top and sides, and the bottom padding clears the bar (the bar's height, `--bar-h`, plus 32px and the safe area). Scrolling keeps a focused card clear of the bar. Each row becomes call number and age on one line, with the item and actions full width below. The page uses `viewport-fit=cover`. The top band, the main column's sides and the bottom bar take the iPhone safe-area insets when those are larger than their own padding.

### Phone rules
- Every control is at least 44px tall. Buttons are 44px with 14px side padding and a 0.9375rem label. Text links such as "Read more", "Why shown", "Undo" and "Edit profile" become 44px tall tap rows. Links inside running text stay inline at text size: an item's title, and the links in drawer notes, page states and a briefing's sources line.
- Text inputs are 44px tall with 16px text, so iOS does not zoom the page when one is focused.
- Nothing scrolls sideways at 390px or 430px wide. Long values wrap, including the values in the score table.
- No phone rule changes the desktop. The phone styles live only inside the 760px media query.

### Named Rules
**The Fixed Columns Rule.** Every list of items is a ruled table of cards with stable columns, headed by labels in small caps-style uppercase over the red rule. Ages and numbers align; titles never share a line with controls.

## Elevation & Depth

Flat, filed and tactile. Card stock sits on buff with a hairline Card Rule border and one barely-there shadow; that is the system's only resting shadow. Depth beyond that is conveyed by surface tone (buff, card stock, lit card stock) and by rules: hairlines between rows, 2px rules at the column header (red) and the end line (oak). The guide-card tab overlaps the drawer by one pixel so tab and drawer read as one piece of stock.

### Shadow Vocabulary
- **Drawer rest** (`box-shadow: 0 1px 2px rgba(59,42,30,.06)`): under each drawer body only.
- **Card focus ring** (`box-shadow: inset 0 0 0 2px #B8342B`): drawn inside the lit row wash when a card has keyboard focus. Every other focusable element takes a 2px solid outline at 2px offset. Both are shipped in Catalogue Red, which sits outside the owner's three reserved red marks; treat the focus colour as provisional until the owner rules on it. The 2px width and offset are settled.

### Named Rules
**The Filed-Flat Rule.** Nothing lifts on hover. Hover changes a border or a fill tone; it never adds a shadow, a scale or an offset.

## Shapes

Small, near-square corners in a strict ladder: 2px for stamps, 3px for key caps and the sample label, 4px for buttons and rail items, 6px for drawer bodies, 8px only for the top corners of a guide-card tab. The drawer body's top-left corner is square where its tab attaches (0 6px 6px 6px). Borders are 1px hairlines; the only heavier lines are the 2px ruled header and the 2px oak end rule. No pills, no circles, no clipped or angled silhouettes.

## Components

### Rail (navigation)
A dark oak column that reads like the cabinet's frame. Brand name at the top in white bold, then the page selector (Today, Saved, Sources, Profiles), each item a full-width row with its count right-aligned in Rail Pencil. Hover lifts the row to Raised Oak; the current page takes a 10% white wash, white text and bold weight, and carries `aria-current="page"`. Pushed to the bottom: the date in Rail Cream, the next edition time and the month's paid use in Rail Pencil, then the keyboard legend with key caps in Courier Prime, 1px #6A5442 border, 3px radius. Gap between groups 28px.

**Bottom bar (phone, 760px and below).** The page selector leaves the rail and is fixed along the bottom edge as an oak bar with a Raised Oak hairline on top. The four pages share the width equally, each a 48px tap row with the label centred and its count beside it. The current page keeps the 10% white wash. The bar pads its bottom edge by the iPhone home indicator's safe area. Rows other than the current page do not change on hover.

### Home screen icon (#79)
One catalogue card in Card Stock with its guide-card tab, filed on an Oak ground: the card's ruled header line in Catalogue Red near the top (the same reserved mark as the drawer's ruled line, not a fourth one), "SF" in Tinos 700 Iron Ink, and two Card Rule lines below. It is flat: no shadow, no gradient, no tilt. The source is `design/assets/icon/icon.svg`. It is rendered with Tinos self-hosted to `web/icons/` at 180px (Apple touch icon), 192px and 512px (manifest). On the phone home screen the app opens standalone with a translucent status bar over the oak top band. The band's top padding takes the safe-area inset, so the brand sits below the clock, and an oak strip as tall as that inset stays fixed behind the clock while the page scrolls. With the phone sideways, the rail and the main column take the left and right safe-area insets.

### Guide-card tab
The project label of a drawer: card stock, Card Rule border on three sides with no bottom border, 8px top corners, padding 10px 20px 8px, nudged 1px down to merge with the drawer. Project name in bold title size; "N left" beside it in Pencil at 0.875rem, counting down to "done".

### Drawer
Card stock body with a hairline border, square top-left corner, the drawer rest shadow and 24px side padding. It opens with the column header: four uppercase labels (Call no. · Item · Age · Your view) in Pencil over a 2px Catalogue Red rule. A drawer may end with a drawer note (Pencil, 0.9375rem, faint rule above) that explains a thin edition honestly, and shows a "Drawer done" line in Pencil once every card is reacted.

### Card row
The catalogue card. Columns: call number (Courier Prime, red, with stamps filed below it); item (serif title as a link, underlined in #C9A99B on hover; type · source in Pencil; the two-line note in Soft Iron Ink, max 68ch; then the "Read more" and "Why shown" links); age in Pencil with tabular figures; your view (Up, Down, Save). Rows are divided by Faint Card Rule hairlines. Each card is focusable; the current card gets a Lit Card Stock wash bleeding 24px to the drawer edges. **Reacted:** title, note and call number fade to Pencil and an "UP · 29 NOV" or "DOWN · 29 NOV" stamp is filed under the call number; an "Undo" oak link appears under the buttons. A card carried from an earlier day says so in bold Iron Ink in its facts line.

### Buttons
- **Shape:** gently squared (4px radius), 32px tall, 10px side padding, 1px Card Rule border, white face, 0.875rem Soft Iron Ink label with a 15px inline SVG line icon (1.6 stroke, round caps) before the word. Icons always sit beside a text label.
- **Hover:** border to #C7B79E, face to #FFFBF2, over 0.15s ease (background and border colour only).
- **Pressed (Up / Down):** solid oak face, oak border, white label; `aria-pressed="true"`. Up and Down are mutually exclusive and pressing again clears.
- **Save:** 8px extra left margin to separate it from the reaction pair. Pressed: Saved Wash face, oak border and label, the bookmark icon filled oak, label changes to "Saved".
- **Send to Desk:** follows Save, same button with a check icon. After Desk answers it reads "Sent to Desk" or "Already on Desk" and takes the pressed Saved Wash face, disabled. "Desk is down" and "Not sent" leave it enabled for a retry and add a card-error line saying what to do. On Saved cards it sits after Remove in the last column, which is 270px wide on desktop so both buttons fit on one line.
- **Write briefing / Try again:** the same button at 30px tall, inside the briefing panel.
- **Phone (760px and below):** every button is 44px tall with 14px side padding, the Write briefing button included.
- **Disabled:** 45% opacity, not-allowed cursor.

### Text links
Unstyled buttons that read as underlined words, 0.9375rem, underline offset 3px. **Catalogue** (red text, #D9B2A7 underline, full red on hover): "Read more" / "Show less" only. **Quiet** (Pencil text, Card Rule underline): "Why shown". **Oak** (oak text, Brass Rule underline, oak on hover): "Undo" and "Rewrite with the stronger model".

### Stamps
Typed library stamps filed under the call number, stacked 3px apart: Courier Prime 0.6875rem, +0.06em, uppercase, oak text, 1px Brass Rule border, 2px radius, 1px 4px padding, sized to content. Used for "UP · 29 NOV", "DOWN · 29 NOV" and "SAVED". A stamp records a state; it is never a category tag.

### Expandable panel (briefing and Why shown)
Opens in place below the links with a Card Rule hairline above, 12px above and below, max 72ch, on the card's own stock. The briefing panel has four states, swapped in place:
- **None:** a status line saying no briefing exists yet and what writing one involves, with the cost in Pencil ("About 1¢, from this month's $5.00 limit"), then a "Write briefing" button.
- **Loading:** one status line ("Writing the briefing… this usually takes under half a minute"), announced with `role="status"`.
- **Failed:** one status line in Iron Ink stating what failed and that nothing was charged, announced with `role="alert"`, then a "Try again" button. No red, no icon.
- **Written:** five sections, each an uppercase label heading (What it would solve, How to try it, What the community says, Evidence, Risks) over a panel-body paragraph; then a footer above a faint hairline, in Pencil at 0.875rem, naming the model and cost, with an oak link to rewrite with the stronger model and its cost.

The Why shown panel is a full-width score table: rows divided by faint hairlines, labels in serif, figures right-aligned in Courier Prime 0.875rem with tabular figures, the last row (rank) bold.

### Page states (added with the built pages, #71)
- **Loading line:** one Pencil line at 0.9375rem in the page-head position ("Opening the drawers…"), `role="status"`, shown only after 300ms so a fast answer never flashes it.
- **State block:** a card-stock box with the drawer border and rest shadow, 6px radius on all corners, 22px 24px 24px padding, max 72ch. A regular-weight headline-size title, then a Soft Iron Ink paragraph. Used for an error ("Today’s editions could not be loaded." with the reason in words and a "Try again" button, `role="alert"`, no red, no icon) and for an empty page ("No drawers yet.", "No edition was made on this day.").
- **Card error:** a single Iron Ink line at 0.9375rem under the card's links when a reaction or save is refused; the card's state is put back.

### Shortcut overlay
A native modal dialog opened with "?" or the rail's "all shortcuts" link: card stock, 6px radius, drawer border, 24px 28px padding, 480px wide, over a 32% Iron Ink backdrop. Headline-size title, a Pencil lead line, then a ruled table (2px Catalogue Red rule on top, faint hairlines between rows) of key caps (Courier Prime 0.75rem, Brass Rule border on white) and what each does. A "Close" button at the bottom right; Escape also closes and focus returns to the card.

### End line
The close of the page: a 2px oak rule, 18px above a regular-weight headline ("That is everything for today.") and a Pencil paragraph explaining when the next edition arrives. Max 68ch. It is a polite live region.

## Do's and Don'ts

### Do:
- **Do** keep Catalogue Red (#B8342B) to the ruled header line, call numbers and "Read more" / "Show less".
- **Do** set every readable word in Tinos at 400 or 700, and use Courier Prime only for call numbers, stamps, key caps and score figures.
- **Do** lay any list of items out as card rows in fixed columns under a 2px red ruled header, with ages in tabular figures.
- **Do** open notes, briefings and score breakdowns in place below the subtitle, inside the card, separated by a hairline.
- **Do** show state by fading to Pencil and filing a typed stamp, and give every reaction an Undo.
- **Do** name each drawer with a guide-card tab on card stock, staggered left, 33%, 66% at desktop width.
- **Do** keep corners on the 2 / 3 / 4 / 6 / 8px ladder and borders at 1px hairlines.
- **Do** state cost before any paid action and state "Nothing was charged" when one fails.
- **Do** label sample content as sample content.

### Don't:
- **Don't** use a sans-serif face anywhere, or a system display face in place of the self-hosted Tinos.
- **Don't** build the category-default feed: neutral sans list rows, thumbnails, or a toolbar that appears on hover.
- **Don't** add dashboard furniture, streaks, scores-as-rewards or other gamification; the owner refused both.
- **Don't** colour headings, buttons, error messages or counts red.
- **Don't** nest a card inside a card, or float a panel above the page; panels open on the same stock.
- **Don't** add shadows beyond the drawer's 0 1px 2px hairline, or lift, scale or offset anything on hover.
- **Don't** pad a drawer with weaker items to reach five; say why it is short in a drawer note.
- **Don't** use icons without text labels, or icon fonts; icons are inline SVG line drawings beside a word.
