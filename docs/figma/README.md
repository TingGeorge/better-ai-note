# Invic UI — design reference from Figma

Source: Figma file `5DfsHafSo4iqhnIUUlmVWN`, page `App` (`0:1`), read 2026-11-28 with the Figma MCP (`get_design_context`, `get_metadata`, `get_variable_defs`, read-only `use_figma`). Numbers come from Figma data, not from the pictures. Where a value could only be read from a picture it is marked `[PNG]`; `[?]` means not read.

Folders:

- `screens/` — the 22 screens, 1728x989 PNG.
- `components/` — the 20 components plus `icon-sources.png` (5:7), PNG at 1x.
- `icons/` — SVGs of every icon (`icon-<name>.svg`, 49 from 5:7) and the extra assets the components use (traffic lights, status dot, setup row icons, selection box, loading status, toast error icon). Icon strokes are baked in (mostly #1B1B1F); recolour in use. See the inset table under "_Icon sources".
- `canvas-menu/` — page `Canvas menu (round 2)`, approved 2026-11-29, which overrides the `App` page where they differ: S1c / S2c (168:4989 / 168:5207, sidebar header buttons, light / dark), S4 / S5 (Home without the sidebar toggle), M2 / M3 (the ☰ menu with only canvas items; top right only Library). N*, S1–S3, S1b / S2b are rejected drafts. The app follows these: the sidebar is open by default beside a note and absent at Home, "Open Other…" is gone, the Home card reads "New Note…", and the theme switch is only in Settings and View > Theme.
- `missing/` — 16 states the design did not cover, drawn by the agent on the Figma page `缺少的畫面`. **Not yet approved by the owner.**

Fonts: SF Pro (variation `"wdth" 100`; Regular 400, Medium 510, Semibold 590) and JetBrains Mono Regular for commands. Canvas sample content uses Excalidraw fonts; it is not UI.

## Files

| Node | Name | File |
|---|---|---|
| 40:111 | Home — 1 No note open, empty recent list | `screens/home-1-empty-recent.png` |
| 40:169 | Home — 2 No note open, with recent notes | `screens/home-2-with-recent.png` |
| 42:188 | Canvas — 1 Idle | `screens/canvas-01-idle.png` |
| 42:601 | Canvas — 2 Something selected | `screens/canvas-02-something-selected.png` |
| 42:1425 | Canvas — 3 AI input open (with selection) | `screens/canvas-03-ai-input-with-selection.png` |
| 42:2285 | Canvas — 4 AI input open (nothing selected) | `screens/canvas-04-ai-input-nothing-selected.png` |
| 42:2738 | Canvas — 5 Recording voice | `screens/canvas-05-recording-voice.png` |
| 42:3775 | Canvas — 6 Voice turned into text | `screens/canvas-06-voice-to-text.png` |
| 42:4638 | Canvas — 7 AI working | `screens/canvas-07-ai-working.png` |
| 42:5130 | Canvas — 8 Done | `screens/canvas-08-done.png` |
| 42:5583 | Canvas — 9 Failed | `screens/canvas-09-failed.png` |
| 42:6426 | Canvas — 10 Claude Code problem | `screens/canvas-10-claude-code-problem.png` |
| 42:6865 | Canvas, sidebar open — 1 Idle | `screens/canvas-sidebar-open-1-idle.png` |
| 42:7072 | Canvas, sidebar open — 2 Something selected | `screens/canvas-sidebar-open-2-something-selected.png` |
| 43:3415 | Settings — 1 Default, scrolled to top | `screens/settings-1-default-top.png` |
| 71:4230 | Settings — 2 Default, scrolled to bottom | `screens/settings-2-default-bottom.png` |
| 43:3511 | Settings — 3 Claude Code not found | `screens/settings-3-claude-code-not-found.png` |
| 43:3607 | Setup check — 1 Checking | `screens/setup-check-1-checking.png` |
| 43:3797 | Setup check — 2 Claude Code not found | `screens/setup-check-2-claude-code-not-found.png` |
| 43:3940 | Setup check — 3 Not signed in | `screens/setup-check-3-not-signed-in.png` |
| 43:4084 | Setup check — 4 Version too old | `screens/setup-check-4-version-too-old.png` |
| 43:4227 | Setup check — 5 All good | `screens/setup-check-5-all-good.png` |
| 7:46 | AI Button | `components/ai-button.png` |
| 7:352 | Canvas / Selection box | `components/selection-box.png` |
| 8:653 | AI Loading Placeholder | `components/ai-loading-placeholder.png` |
| 8:664 | Canvas / Locked selection | `components/locked-selection.png` |
| 39:88 | App / Title bar | `components/title-bar.png` |
| 39:117 | App / Status bar | `components/status-bar.png` |
| 39:124 | Sidebar / Note row | `components/sidebar-note-row.png` |
| 39:125 | App / Sidebar | `components/sidebar.png` |
| 40:54 | Home / Action card | `components/home-action-card.png` |
| 40:55 | Home / Recent row | `components/home-recent-row.png` |
| 40:64 | UI / Button | `components/ui-button.png` |
| 40:65 | UI / Field | `components/ui-field.png` |
| 40:109 | Setup / Check row | `components/setup-check-row.png` |
| 41:521 | AI Input | `components/ai-input.png` |
| 41:627 | AI Toast | `components/ai-toast.png` |
| 41:642 | AI Working Pill | `components/ai-working-pill.png` |
| 41:657 | AI Floating Button | `components/ai-floating-button.png` |
| 41:660 | Canvas / Properties panel (text) | `components/properties-panel.png` |
| 44:3713 | Tokens | `components/tokens.png` |
| 51:3686 | App / Dialog | `components/app-dialog.png` |
| 5:7 | _Icon sources (16 px) | `components/icon-sources.png` |

Also in the components section but not in the list above: `41:118` Canvas / Window — sidebar closed and `41:315` Canvas / Window — sidebar open (the window shells every Canvas screen uses). They are described below and have no PNG of their own (the Canvas screens show them).

## Design variables (tokens)

From `get_variable_defs` on Tokens (44:3713) plus variables found bound on other nodes.

| Variable | Value | Used for (from the Tokens board) |
|---|---|---|
| color/bg/window | #FFFFFF | window, title bar, status bar, sidebar, floating islands, dialog |
| color/bg/chrome | #FAFAFB | (on the board; not seen bound on any screen) |
| color/bg/subtle | #F4F4F6 | Home action cards, settings blocks, command box |
| color/bg/active | #ECECF0 | pressed title-bar buttons, segmented-control track |
| color/bg/selected | #E9F0FF | selected sidebar row |
| color/border | #E6E6EA | 1px hairline: fields, Default button, row dividers |
| color/border/subtle | #F0F0F3 | title bar bottom line, status bar top line, sidebar right line |
| color/text/primary | #1B1B1F | main text; scrim colour at 7% |
| color/text/secondary | #6E6E78 | secondary text, default icon colour |
| color/text/tertiary | #A0A0AA | hints, dates, paths, group labels |
| color/text/on-accent | #FFFFFF | label on Primary button |
| color/accent | #3C69FD | primary button, selected tool, AI button active, selection |
| color/status/ok | #30A46C | ready dot, check icon |
| color/status/warn | #D97706 | not-ready alert icon |
| color/status/danger | #E5484D | failed (X) icon |
| radius/xs | 4 | segments inside a control |
| radius/sm | 6 | buttons, fields, rows |
| radius/md | 8 | cards, tool buttons |
| radius/lg | 10 | floating islands, panels, dialog |
| space/16, space/24 | 16, 24 | dialog padding (board lists space 4 · 8 · 12 · 16 · 24 · 32) |

| Text style | Font | Size / line height | Weight | Letter spacing | Use |
|---|---|---|---|---|---|
| Text/20 Semibold | SF Pro Semibold | 20 / 26 | 590 | -0.3 | page heading, app name |
| Text/15 Medium | SF Pro Medium | 15 / 20 | 510 | -0.1 | action card label, dialog title |
| Text/13 Medium | SF Pro Medium | 13 / 18 | 510 | 0 | window title, card label, selected row |
| Text/13 Regular | SF Pro Regular | 13 / 18 | 400 | 0 | rows, body |
| Text/12 Medium | SF Pro Medium | 12 / 16 | 510 | 0 | buttons |
| Text/12 Regular | SF Pro Regular | 12 / 16 | 400 | 0 | fields, secondary text |
| Text/12 Mono | JetBrains Mono Regular | 12 / 16 | 400 | 0 | Terminal commands in Setup |
| Text/11 Medium | SF Pro Medium | 11 / 14 | 510 | 0 | section labels |
| Text/11 Regular | SF Pro Regular | 11 / 14 | 400 | 0 | status bar, hints |

| Effect | Value | CSS |
|---|---|---|
| Shadow/Float | drop (0,4) blur 16 #00000014 + drop (0,0) blur 1 #0000000F | `0 0 1px rgba(0,0,0,.06), 0 4px 16px rgba(0,0,0,.08)` — every floating island, no border |
| Shadow/Dialog | drop (0,16) blur 48 #00000029 + (0,2) blur 8 #00000014 + (0,0) blur 1 #00000024 | `0 0 1px rgba(0,0,0,.14), 0 2px 8px rgba(0,0,0,.08), 0 16px 48px rgba(0,0,0,.16)` |

Fixed sizes from the Tokens board: title bar 40 · status bar 26 · sidebar 220 · row 28 · settings row 44 (the Settings screens actually use 46) · Home column 400 (board also says 520).

Unbound colours used repeatedly (not variables — ask before turning them into tokens): #D6E3FF (chip / selected icon button), #001352 (chip text), #ECF2FF (AI button hover), #8E8E93 (input placeholder), #1D1D1F (input and toast text), #3A3A3C (working pill label), #F2F2F7 (properties-panel buttons), #FF3B30 (record stop), #E03131 (toast error icon), #2246CC (swatch ring), rgba(0,0,0,.09) / rgba(0,0,0,.1) (dividers), rgba(0,0,0,.05) (Cancel button fill), #3C69FD tints (placeholder, locked outline, waveform tail).

Inconsistencies found in the design (the owner should decide):

- App / Dialog description says the scrim is text/primary at 16%; every screen uses 7%.
- AI Button description says "Active while the AI input is open"; every Canvas screen, including the ones with the input open, uses State=Default.
- AI Working Pill description says "bottom-right"; screen 42:4638 places it bottom-centre.
- Tokens board says settings row 44; Settings screens use 46.
- No component has hover, focus, pressed or disabled states, except AI Button (Default / Hover / Active) and the disabled Send button in AI Input.

## Components — app shell

Source: get_design_context (React+Tailwind output) + get_variable_defs. Font everywhere: SF Pro, `font-variation-settings: "wdth" 100`. Weight "Medium" = 510. Letter-spacing 0 unless stated. Text styles used: Text/11 Regular (11/14, 400), Text/11 Medium (11/14, 510), Text/12 Regular (12/16, 400), Text/12 Medium (12/16, 510), Text/13 Regular (13/18, 400), Text/13 Medium (13/18, 510), Text/15 Medium (15/20, 510, ls -0.1px).
Variable values seen: text/primary #1b1b1f, text/secondary #6e6e78, text/tertiary #a0a0aa, text/on-accent #ffffff, bg/window #ffffff, bg/subtle #f4f4f6, bg/active #ececf0, bg/selected #e9f0ff, border #e6e6ea, border/subtle #f0f0f3, accent #3c69fd, status/ok #30a46c, status/warn #d97706, status/danger #e5484d, radius/sm 6, radius/md 8, radius/lg 10, space/24 24.

#### App / Title bar — 39:88
Description: "Slim window title bar: traffic lights, sidebar toggle, centred title (note name + muted "— Edited"), settings gear."
- Properties: `sidebar` (bool), `settings` (bool), `edited` (bool), `title` (text, default "Invic"). Variant node ids: default 39:31, sidebar=true 39:50, settings=true 39:69.
- Root: 1728 x 40 (width in the example; fill horizontally), flex row, align center. Fill color/bg/window #ffffff. Border: bottom only, 1px solid color/border/subtle #f0f0f3. No radius, no shadow.

| Child | Size | Layout |
|---|---|---|
| Left | w 240, h 100% (40) | row, gap 14, padding-left 14 (others 0), align center, overflow clip |
| Title group | flex 1, h 100% | row, gap 6, center/center, overflow clip |
| Right | w 240, h 100% | row, justify end, align center, padding-right 10, overflow clip |

- Left children: Traffic lights 52x12 (asset traffic-lights.svg: circles r6 at cx 6/26/46; fills #FF5F57 / #FEBC2E / #28C840; each with 0.5 stroke black @10% opacity); Sidebar toggle 28x28 button, radius/sm 6, centered content, contains icon/sidebar 16x16.
- Right: Settings button 28x28, radius/sm 6, centered, contains icon/gear 16x16.
- Title text: Text/13 Medium, color/text/primary #1b1b1f, nowrap. Shown when `edited`: "— Edited", Text/13 Regular, color/text/tertiary #a0a0aa (6px gap after title). Strings verbatim: "Invic" (default title), "— Edited".

| Variant | Difference |
|---|---|
| default (all false) | toggle bg none; gear bg none; icons stroke #6E6E78 (1.2 stroke) |
| sidebar=true | Sidebar toggle bg color/bg/active #ececf0; icon uses active asset (stroke #1B1B1F) |
| settings=true | Settings button bg color/bg/active #ececf0; gear uses active asset (stroke #1B1B1F) |
| edited=true | appends "— Edited" text |

Icons: icon/sidebar 16, icon/gear 16 (not in the 5:7 list; saved as icon-sidebar(.svg/-active), icon-gear(.svg/-active)). Traffic lights saved as traffic-lights.svg.

#### App / Status bar — 39:117
Description: "Slim status bar. Right: Claude Code state. Left (optional): folder of the open note."
- Properties: `state` = "Ready" | "Not ready" | "Checking"; `showPath` (bool); `path` (text, default "~/Desktop"). Variant ids: Ready 39:89, Not ready 39:95, Checking 39:102.
- Root: 1728 x 26, flex row, justify space-between, align center, padding-x 12 (y 0). Fill color/bg/window #ffffff. Border: top only, 1px solid color/border/subtle #f0f0f3.
- Left: row, overflow clip; when showPath: path text, Text/11 Regular, color/text/tertiary #a0a0aa, nowrap. Default "~/Desktop".
- Right "Claude Code state": row, gap 6, align center, overflow clip. Text: Text/11 Regular, color/text/secondary #6e6e78, nowrap.

| state | Icon | Text |
|---|---|---|
| Ready | Dot 6x6 circle fill color/status/ok #30a46c (status-dot.svg) | "Claude Code ready" |
| Not ready | icon/alert 12x12, stroke #D97706 (color/status/warn) (statusbar-alert-12.svg) | "Claude Code not ready" |
| Checking | icon/sfSpinner 12x12 (inner Group inset 12.5%, asset overflow -6.67%), stroke #A0A0AA (statusbar-spinner-12.svg) | "Checking Claude Code…" |

#### Sidebar / Note row — 39:124
- Component set, property `state` = "Default" | "Selected"; props `name` (default "Note name"), `date` (default "Date"). Ids: Default 39:118, Selected 39:121.
- Size 196 x 28 (width fills in sidebar), row, justify space-between, align center, padding-x 8, radius/sm 6.
- Name: Text/13 Regular, color/text/primary #1b1b1f, nowrap. Date: Text/11 Regular, color/text/tertiary #a0a0aa.

| state | Fill | Name style |
|---|---|---|
| Default | none | Text/13 Regular (400) |
| Selected | color/bg/selected #e9f0ff | Text/13 Medium (510); date unchanged (11 Regular tertiary) |

No hover state exists in the component. No description given.

#### App / Sidebar — 39:125
Description: "Collapsed by default. Holds only the note list." (Round 2: open by default beside a note, none at Home.)
- Size 220 x 923, column, gap 2, align start, padding 12 all sides. Fill color/bg/window #ffffff. Border: right only, 1px solid color/border/subtle #f0f0f3.
- Children in order (each width 100%):
  1. Label (39:126): h 24, row, align center, padding-left 8, padding-bottom 4, overflow clip. Text "Notes": Text/11 Medium (11/14, 510), color/text/tertiary #a0a0aa. Round 2 (168:5157) makes it justify space-between and adds "Header actions" on the right: row, gap 2, two 20x20 buttons (radius/sm 6, no fill at rest, bg/active on hover), "New Note…" with icon/plus 14 and "Open…" with icon/sfFolder 14, both stroke #6E6E78 1.2; tooltips "New Note… (⌘N)" / "Open… (⌘O)".
  2. Sidebar / Note row instances (28 high, shrink 0, full width), all in Default state in the sample: ("ai-note-test","14:05"), ("Trip plan","Yesterday"), ("Q4 budget","Nov 20"), ("Lecture 7 — sorting","Nov 12"), ("Reading list","Oct 30").
  3. "Open Other…" (39:143): h 28, row, gap 8, align center, padding-x 8, overflow clip. icon/sfFolder 14x14 (sidebar-folder-14.svg, stroke #6E6E78) + text "Open Other…" Text/13 Regular, color/text/secondary #6e6e78. **Removed in round 2**: Open… is the header's folder button.

#### Home / Action card — 40:54
- Property `emphasis` = "Primary" | "Neutral"; props `label` (default "New note"), `shortcut` (default "⌘N"). Ids: Primary 40:40, Neutral 40:48. The app's card reads "New Note…" (round 2, S4 / S5).
- Size 194 x 76, column, justify space-between, align start; padding top 14, right 14, bottom 12, left 14. Fill color/bg/subtle #f4f4f6. Radius radius/md 8. No stroke, no shadow.
- Icon 16x16 top-left. Label row: full width, row, justify space-between, align center, overflow clip. Label: Text/15 Medium (15/20, 510, ls -0.1px), color/text/primary #1b1b1f. Shortcut: Text/11 Regular, color/text/tertiary #a0a0aa.

| emphasis | Icon | Default label | Shortcut |
|---|---|---|---|
| Primary | icon/sfDocPlus 16, stroke #3C69FD (accent) (home-docplus-16.svg) | "New note" | "⌘N" |
| Neutral | icon/sfFolder 16, stroke #6E6E78 (home-folder-16.svg) | label prop (default "New note"; sample text not given) | shortcut prop |

Only the icon colour differs between variants (text styles identical). No hover state.

#### Home / Recent row — 40:55
- Size 400 x 28, row, justify space-between, align center, no padding, no fill/stroke/radius.
- Name: Text/13 Regular, color/text/primary #1b1b1f (default "Note name"). Path: Text/12 Regular (12/16, 400), color/text/tertiary #a0a0aa (default "~/Desktop"). Single variant.

#### UI / Button — 40:64
- Property `style` = "Default" | "Primary" | "Ghost"; prop `label` (default "Button"). Ids: Default 40:58, Primary 40:60, Ghost 40:62.
- Height 26, width hugs, row, center/center, padding-x 10, radius/sm 6. Text: Text/12 Medium (12/16, 510), nowrap.

| style | Fill | Border | Text colour |
|---|---|---|---|
| Default | color/bg/window #ffffff | 1px solid color/border #e6e6ea | color/text/primary #1b1b1f |
| Primary | color/accent #3c69fd | none | color/text/on-accent #ffffff |
| Ghost | none | none | color/text/secondary #6e6e78 |

No hover/disabled/pressed states exist in the component.

#### UI / Field — 40:65
- Size 280 x 28, row, align center, padding-x 8, radius/sm 6. Fill color/bg/window #ffffff. Border 1px solid color/border #e6e6ea. Single variant; prop `value` (default "Value").
- Text: Text/12 Regular (12/16), color/text/primary #1b1b1f. No focus/error/placeholder state in the component.

#### Setup / Check row — 40:109
- Property `status` = "Checking" | "OK" | "Failed" | "Warning" | "Waiting"; props `title` (default "Claude Code installed"), `detail` (default "Detail"). Ids: Checking 40:67, OK 40:82, Failed 40:89, Warning 40:96, Waiting 40:103.
- Size 520 x 46, row, justify space-between, align center, no fill/border.
- Left: row, gap 10, align center. Status icon slot 16x16 (centered) then title: Text/13 Regular. Right: detail text, Text/12 Regular, nowrap.

| status | Icon (in 16 slot) | Title colour | Detail colour |
|---|---|---|---|
| Checking | icon/sfSpinner 14x14 (stroke #6E6E78; setup-spinner-14.svg) | text/primary #1b1b1f | text/tertiary #a0a0aa |
| OK | icon/check 14x14, stroke #30A46C (setup-check-ok.svg) | text/primary | text/tertiary |
| Failed | icon/close 14x14, stroke #E5484D (setup-close-failed.svg) | text/primary | text/secondary #6e6e78 |
| Warning | icon/alert 14x14, stroke #D97706 (setup-alert-warning.svg) | text/primary | text/secondary |
| Waiting | 16x16 hollow circle r4.375 stroke 1.25 #A0A0AA (setup-status-waiting.svg) | text/tertiary #a0a0aa | text/tertiary |

Sample title/detail strings per status are not in the component output (only defaults above).

#### App / Dialog — 51:3686
Description: "Centred dialog panel: white, radius/lg, Shadow/Dialog. Header has a Title text property and an optional Close button. Put content in the Body slot. Place it centred in an overlay frame that covers the main area with a text/primary 16% scrim."
- Props: `title` (default "Dialog title"), `close` (bool, default true), Body slot (children).
- Size 800 x 584, column, gap 20, align start, padding top 24 (space/24), left/right 24, bottom 0 (Body supplies its own 24 bottom padding). Overflow clip. Fill color/bg/window #ffffff. Radius radius/lg 10. No stroke.
- Shadow/Dialog (3 drop shadows, x y blur spread color): 0 16 48 0 #00000029 (rgba 0,0,0,0.16); 0 2 8 0 #00000014 (0.08); 0 0 1 0 #00000024 (0.14).
- Header (51:3687): full width, row, justify space-between, align center. Title: Text/15 Medium (15/20, 510, ls -0.1px), color/text/primary #1b1b1f, nowrap. Close button: absolute, right -6, vertically centered, 28x28, radius/sm 6, centered icon/close 16x16 (dialog-close-16.svg, stroke #6E6E78); no fill.
- Body (51:3692): column, align start, flex 1, full width, min-height 40, padding-bottom 24 (space/24).
- Scrim (from description only): overlay covers main area, colour text/primary #1b1b1f at 16% opacity.

#### _Icon sources (16 px) — 5:7
Frame fill white, radius 8. Every icon is a 16x16 slot (clip) laid on a 32px grid starting at (16,16). Icon names (49): lock, unlock, hand, sel, rect, diamond, ellipse, arrow, line, pen, text, image, eraser, extra, menu, minus, plus, undo, redo, help, sizeS, sizeM, sizeL, sizeXL, fontNormal, fontCode, alignL, alignC, alignR, toBack, backward, forward, toFront, dup, trash, link, library, export, mic, sparkles, send, close, alert, check, sfDocPlus, sfFolder, sfSparkles, sfSearch, sfSpinner.
Layer names are `icon/<name>` (node ids 5:8 lock ... 5:178 sfSpinner). Stroke colour baked into SVGs is #1B1B1F (sources) — recolour to text/secondary #6E6E78 etc. in use (app uses #6E6E78 normally; title bar active #1B1B1F). Stroke widths vary (e.g. sidebar 1.2, spinner 1.47).
Caveat: for icons whose design-context shows an inner Group with percent insets, the downloaded SVG is only that inner vector (its width/height are smaller than 16, drawn with overflow visible) and must be positioned in the 16x16 slot with the inset below (top right bottom left; the SVG itself already includes the extra stroke overflow, so size the SVG to the slot minus insets, i.e. use the SVG's root width/height as given):

| icon | inset (T R B L) | icon | inset |
|---|---|---|---|
| lock | 12.5% 19.79% 13.54% 19.79% | unlock | same as lock |
| hand | 8.33% 16.67% 8.33% 14.67% | sel | 27.27% 18.18% 18.18% 27.27% |
| rect | 16.67% all | diamond | 12.56% all |
| ellipse | 12.5% all | arrow | 33.33% 20.83% |
| pen | 19.46% 19.46% 16.67% 16.66% | text | 16.67% 12.5% 16.67% 16.67% |
| image | 13.12% all | eraser | 16.66% 12.54% 16.67% 16.66% |
| extra | 12.5% 16.67% 16.67% 16.67% | menu | 25% 16.67% |
| help | 12.5% all | alignL/C/R | 33.33% 16.67% |
| toBack | 16.67% all | backward | 20.83% 33.33% |
| forward | 20.83% 33.33% | toFront | 16.67% all |
| dup | 15.63% all (L 15.62%) | link | 16.4% 16.4% 16.64% 16.64% |
| mic | 8.33% 20.83% 12.5% 20.83% | sfSpinner | 12.5% all |

Full-slot SVGs (viewBox 16x16, no inset): line, minus, plus, undo, redo, sizeS, sizeM, sizeL, sizeXL, fontNormal, fontCode, trash, library, export, sparkles, send, close, alert, check, sfDocPlus, sfFolder, sfSparkles, sfSearch.
Spinner: icon-sfSpinner.svg is 13.4667x13.4667.

Saved files (all in /Users/apple/Desktop/personal_projects/ai-note-app/docs/figma/icons/): icon-<name>.svg for each of the 49 names above, plus extras: traffic-lights.svg, icon-sidebar.svg, icon-sidebar-active.svg, icon-gear.svg, icon-gear-active.svg, status-dot.svg, statusbar-alert-12.svg, statusbar-spinner-12.svg, sidebar-folder-14.svg, home-docplus-16.svg, home-folder-16.svg, dialog-close-16.svg, setup-spinner-14.svg, setup-check-ok.svg, setup-close-failed.svg, setup-alert-warning.svg, setup-status-waiting.svg.

### Variables bound that are not in the main token list
- color/text/on-accent #ffffff (UI / Button Primary label)
- space/24 = 24 (App / Dialog padding)
- Shadow/Dialog (not Shadow/Float): 0 16 48 #00000029; 0 2 8 #00000014; 0 0 1 #00000024
- color/border/subtle #f0f0f3 (known extra)
- Text styles seen: Text/11 Regular, Text/11 Medium, Text/12 Regular, Text/12 Medium, Text/13 Regular, Text/13 Medium, Text/15 Medium (all covered by Text/*).

### Not read / caveats
- Strokes/fills come from the generated code, not a raw property dump; effects only for the dialog. No hover/focus/disabled states exist in any component.
- Sample title/detail strings for Setup / Check row variants and Home / Action card Neutral label are not in the component data (defaults only).
- Icon stroke widths were read only from SVG files where noted; not every SVG's stroke-width was tabulated.

## Components — canvas and AI

Source: get_design_context / get_metadata / get_variable_defs output. Values below are from the tool output, not from pictures.
Shared tokens: `Shadow/Float` = DROP_SHADOW #00000014 offset (0,4) blur 16 spread 0 + DROP_SHADOW #0000000F offset (0,0) blur 1 spread 0 (code output renders it as `drop-shadow(0 0 0.5px rgba(0,0,0,.06)) drop-shadow(0 4px 8px rgba(0,0,0,.08))`). `radius/lg`=10, `radius/md`=8, `radius/sm`=6, `radius/xs` not seen. `color/bg/window` #ffffff, `color/accent` #3c69fd.
Fonts: all text is `SF Pro`, variation `"wdth" 100`, letter-spacing 0. Text styles: Text/11 Regular 11/14 w400; Text/12 Regular 12/16 w400; Text/12 Medium 12/16 w510; Text/13 Regular 13/18 w400; Text/13 Medium 13/18 w510.
"Bound" = variable name appeared in output (or get_variable_defs). Hex without a variable name means the output gave only the hex (probably unbound, or bound but not reported).

#### AI Button — 7:46
Description: "Always-present AI button at the right end of the top tool bar. Active while the AI input is open."
- Component set, property `state`: Default | Hover | Active. Size 32x32, radius 8 (`radius/md`, hex-only in output), flex row, center/center.
- Child: `icon/sparkles` 16px, centered. Default and Hover use the same SVG; Active uses a different SVG (assumed white icon on blue; SVG not read).

| state | fill | node |
|---|---|---|
| Default | none (transparent) | 7:37 |
| Hover | #ecf2ff | 7:40 |
| Active | #3c69fd (`color/accent`) | 7:43 |
- get_variable_defs returned `{}` (no variables bound directly).
- In the toolbar it is placed at x506,y2 inside Tool bar (see below).

#### Canvas / Selection box — 7:352
- Size 348x134. One SVG (saved as `icons/canvas-selection-box.svg`, 357x158.5) placed with inset -14.93% top / -1.29% left,right / -3.36% bottom.
- From the SVG: outline 348x134, 1px stroke #3C69FD (accent), no fill. 4 corner handles 8x8, radius 2, fill white, 1px stroke #3C69FD, centred on the corners. Rotation handle: circle r3.5, fill white, 1px stroke #3C69FD, centred 16px above the top edge's midpoint. No side handles. No description given.

#### AI Loading Placeholder — 8:653
Description: "One frame of the loading animation, drawn where the AI result will appear. Shimmer runs top to bottom."
- Size 362x180. Flex column, gap 10, padding 14 all sides, align-items start, radius 10.
- Fill rgba(60,105,253,0.05); border 1.5px dashed rgba(60,105,253,0.7) (this is #3c69fd at 5% and 70%).
- Children:

| name | size | fill | radius |
|---|---|---|---|
| Status (8:654) | 49x16, SVG (`icons/ai-loading-status.svg`): icon/sparkles 16 stroke #3C69FD, then 3 dots r2.5 at x 24.5 / 35.5 / 46.5 fill #3C69FD at opacity 1 / 0.55 / 0.25. No text | n/a | n/a |
| Skeleton row 1 (8:660) | full width x 22 | rgba(60,105,253,0.16) | 5 |
| Skeleton row 2 (8:661) | full width x 22 | rgba(60,105,253,0.10) | 5 |
| Skeleton row 3 (8:662) | full width x 22 | rgba(60,105,253,0.07) | 5 |
| Skeleton row 4 (8:663) | full width x 22 | rgba(60,105,253,0.05) | 5 |
- Not readable: what the Status SVG says (text is part of the SVG). No shimmer animation values given (only this one static frame).

#### Canvas / Locked selection — 8:664
Description: "Look of the items handed to the AI while it works: dimmed, dashed outline, lock badge. Everything else stays editable."
- Size 348x134 (example frame).
- `Locked outline` (8:665): absolute inset 0, fill rgba(60,105,253,0.04), border 1px dashed rgba(60,105,253,0.6), radius 0.
- `Lock badge` (8:666): 22x22, radius 11, fill #3c69fd (`color/accent`), positioned right:-11px top:-11px (centred on the top-right corner). Flex center/center.
  - Icon `icon/lock` 12px (8:667). Glyph group inset 12.5% top / 19.79% left,right / 13.54% bottom; SVG stroke colour not read (assumed white).
- "Dimmed" (opacity of the item content) is mentioned in description only; no numeric value in output.

#### AI Input — 41:521
Description: "Floating AI input. Shown near the selection (with the chip) or centred near the bottom when nothing is selected (chip hidden)."
- Component set, property `state`: Empty | Typing | Recording. Node ids: Empty 41:522, Typing 41:537, Recording 41:553.
- Container (all states): width 460, height 44, flex row, gap 8, align center, padding left 10, right 6, top/bottom 6, radius 10 (`radius/lg`), fill `color/bg/window` #ffffff, Shadow/Float (drop-shadow, no border).
- Children, in order:

| element | size / layout | style | states |
|---|---|---|---|
| Selection chip | h24, padding x8, radius 6, flex center | fill #d6e3ff; text "1 selected" Text/12 Medium (12/16, w510) colour #001352 | all three. Hidden when nothing is selected (per description) |
| Text field | flex 1, min-w 1, align center; Typing has gap 1 | Empty: placeholder "Ask AI about the selection…" Text/13 Regular 13/18 colour #8e8e93. Typing: text "Add due dates to each task" colour #1d1d1f, followed by Caret | Empty, Typing |
| Caret (41:542) | 1.5 x 17 | fill #3c69fd | Typing only |
| Microphone button | 32x32, radius 8, no fill, flex center | `icon/mic` 16px | Empty, Typing |
| Send button (disabled) (41:534) | 32x32, radius 8, fill #3c69fd, opacity 0.35 | `icon/send` 16px | Empty only |
| Send button (41:550) | 32x32, radius 8, fill #3c69fd | `icon/send` 16px | Typing only |
| Recording dot (41:556) | 8x8 | SVG asset (red dot, colour not read) | Recording only |
| Waveform (41:557) | flex 1, min-w 1, h28, gap 2, align center, overflow clip | 66 bars, each 2px wide, radius 1 | Recording only |
| Timer text (41:624) | text "0:07" Text/13 Regular 13/18 colour #1d1d1f | | Recording only |
| Stop button (41:625) | 32x32, radius 8, fill #ff3b30 | inner "Stop square" 10x10, fill #ffffff, radius 2 | Recording only |
- Recording states per element: no mic / no send; order is chip, dot, waveform, "0:07", stop.
- Waveform bar heights (px, in order, first 41 bars fill #3c69fd): 4,7,12,18,10,6,14,22,26,16,9,5,8,15,21,12,7,4,6,11,19,24,17,10,6,13,20,14,8,5,9,16,23,18,11,6,4,7,12,9,5. Remaining bars (the "not yet recorded" tail, 25 bars, 41:599 to 41:623) are h3, fill rgba(60,105,253,0.3). Total = 41 solid + 25 faded = 66 bars.
- Variables seen: Text/12 Medium, Text/13 Regular, radius/lg 10, color/bg/window #ffffff, Shadow/Float.

#### AI Toast — 41:627
Description: "One-sentence AI reply with Undo, or an error with a recovery action. Bottom centre of the canvas."
- Component set, property `type`: Success (41:628) | Error (41:635).
- Container: height 36, width hugs content, flex row, gap 8, align center, padding left 12, right 4, radius 10 (`radius/lg`), fill `color/bg/window` #ffffff, Shadow/Float.
- Children: Icon 16x16 | message text | Divider 1x16 fill rgba(0,0,0,0.1) | Action button h28, padding x10, radius 6 (`radius/sm`), no fill.
- Message: Text/13 Regular 13/18, colour #1d1d1f. Action label: Text/13 Medium 13/18 w510, colour #3c69fd.

| | Success | Error |
|---|---|---|
| Icon | same asset as `icon/sparkles` (5fc09.svg) | warning triangle 16, stroke #E03131 (not a token; Excalidraw red), saved as `icons/toast-error-icon.svg` |
| Message | "I added a bar chart to the right." | "The AI request failed" |
| Action | "Undo" | "Try Again" |

#### AI Working Pill — 41:642
Description: "Bottom-right status while a request runs; takes the place of the agent status pill."
- Single component. Height 36, width hugs, flex row, gap 8, align center, padding left 12, right 4, radius 10 (`radius/lg`), fill `color/bg/window` #ffffff, Shadow/Float.
- Children:

| element | spec |
|---|---|
| Spinner (41:643) | 14x14, overflow clip; glyph group inset 12.5%; SVG stroke colour not read |
| Label (41:653) | "AI is working…" Text/12 Regular 12/16, colour #3a3a3c |
| Divider (41:654) | 1x16, fill rgba(0,0,0,0.1) |
| Cancel button (41:655) | h28, padding x10, radius 6 (`radius/sm`), fill rgba(0,0,0,0.05); label "Cancel" Text/12 Medium 12/16 w510 colour #1b1b1f |
- Spinner rotation/animation: not specified in output.

#### AI Floating Button — 41:657
Description: "Appears at the top-right corner of the selection."
- 28x28, radius 10 (`radius/lg`), fill `color/bg/window` #ffffff, Shadow/Float, flex center. Child `icon/sparkles` 16px. No variants.

#### Canvas / Properties panel (text) — 41:660
- Width 200, height hugs; flex column, gap 16 between sections, padding 12 all sides, align start; radius 10 (`radius/lg`), fill `color/bg/window` #ffffff, Shadow/Float. No description given.
- Each section: flex column, gap 8, full width; title = Text/12 Regular 12/16, colour #1b1b1f (`color/text/primary` by value). Button rows below it, gap 8 (Stroke row: gap 5).
- Button (icon button) default: 32x32, radius 8, fill #f2f2f7, icon 16px centred. Selected: fill #d6e3ff.

| section (node) | titles / content |
|---|---|
| Stroke (41:661) | title "Stroke". Row h28, gap 5: 5 swatches 22x22, radius 5, fills #1e1e1e (selected), #e03131, #2f9e44, #1971c2, #f08c00. Selected ring on #1e1e1e swatch: 28x28 at (-3,-3), radius 8, border 1px solid #2246cc. Divider cell 9x28 with Line 1x20 fill rgba(0,0,0,0.09). Then "Current colour" 26x26, radius 8, fill #1e1e1e |
| Font family (41:678) | title "Font family". Buttons gap 8: pen (icon/pen), fontNormal (icon/fontNormal), fontCode (selected, icon/fontCode), Divider (1 wide x32, Line 1x20 rgba(0,0,0,0.09)), text (icon/text) |
| Font size (41:702) | title "Font size". sizeS, sizeM (selected), sizeL, sizeXL (icons icon/sizeS, sizeM, sizeL, sizeXL) |
| Text align (41:717) | title "Text align". alignL (selected), alignC, alignR (icon/alignL, alignC, alignR) |
| Opacity (41:738) | title "Opacity". Slider 176x16 (drawn as SVG image, not readable: track/thumb colours unknown). Range labels row: full width, space-between, padding-top 2, Text/12 Regular colour #1b1b1f: "0" left, "100" right |
| Layers (41:746) | title "Layers". toBack, backward, forward, toFront (icons icon/toBack, backward, forward, toFront) |
| Actions (41:775) | title "Actions". dup (icon/dup), trash (icon/trash), link (icon/link) |
- Not readable: slider internals, icon stroke colours.

#### Canvas / Window — sidebar closed — 41:118 (symbol, 1728x989)
Positions are relative to the window (from get_metadata). Fill and layout of the window frame itself not given (children absolutely positioned).

| child | id | x,y | size | note |
|---|---|---|---|---|
| Title bar (instance) | 41:291 | 0,0 | 1728x40 | see below |
| Status bar (instance) | 41:309 | 0,963 | 1728x26 | see below |
| Menu | 41:167 | 16,52 | 36x36 | floating pill: padding 2, radius 10, white, Shadow/Float; Menu button 32x32 radius 8 at (2,2) with icon/menu 16 |
| Tool bar | 41:177 | 594,52 | 540x36 | floating pill: padding 2, gap 4, radius 10, white, Shadow/Float; centered (594 + 270 = 864 = window centre) |
| Library + Export | 41:255 | 1642,52 | 70x36 | two 32x32 buttons at x2 and x36 (icon/library, icon/export); same pill style |
| Zoom | 41:262 | 16,911 | 131x36 | pill: radius 10, white, Shadow/Float, no padding: Zoom out 36x36 radius 8 (icon/minus 16), Zoom level 59x36 with text "100%" Text/13 Regular colour #1b1b1f, Zoom in 36x36 radius 8 (icon/plus 16) |
| Undo / Redo | 41:271 | 159,911 | 72x36 | Undo 36x36 (icon/undo), "Redo (disabled)" 36x36 (icon/redo) at x36; icons 16 at (10,10) |
| Help | 41:281 | 1676,911 | 36x36 | icon/help 16 at (10,10) |
| To-do text | 41:119 | 230,542 | 323x125 | sample canvas content |
| Bar chart | 41:120 | 860,316 | 345x290 | sample canvas content (Jan, Feb, Mar, Apr bars) |
| Table | 41:136 | 1255,316 | 250x286 | sample canvas content (Month/Sales, Jan 12, Feb 19, Mar 7, Apr 23, Total 61) |
- Margins: floating controls sit 16px from left/right edges; top controls y52 (12px under the 40px title bar); bottom controls y911 to 947 (16px above the 963 status bar).

Tool bar contents (41:177), left to right (all 32x32 radius 8 unless noted, icons 16 at (8,8), starting x2, step 36 incl. gap 4):
`Tool / Lock` (icon/unlock, x2), Divider 8x32 (Rectangle 1x20, rgba(0,0,0,0.09)) x38, `Tool / Hand` (icon/hand) x50, `Tool / Selection (selected)` (icon/sel) x86: fill #3c69fd (`color/accent`), radius 8 (`radius/md`), `Tool / Rectangle` (icon/rect) x122, `Tool / Diamond` (icon/diamond) x158, `Tool / Ellipse` (icon/ellipse) x194, `Tool / Arrow` (icon/arrow) x230, `Tool / Line` (icon/line) x266, `Tool / Draw` (icon/pen) x302, `Tool / Text` (icon/text) x338, `Tool / Image` (icon/image) x374, `Tool / Eraser` (icon/eraser) x410, Divider x446, `Tool / More tools` (icon/extra) x458, Divider x494, AI Button instance (Default) x506.
- Unselected tools: no fill. Selected-tool icon colour not read (assumed white).

Title bar (instance 41:291; component "App / Title bar" 39:88, 1728x40):
- Fill `color/bg/window` #ffffff; border-bottom 1px solid `color/border/subtle` #f0f0f3. Flex row, align center, height 40.
- Left (240 wide, padding-left 14, gap 14, overflow clip): Traffic lights 52x12 (SVG), Sidebar toggle 28x28 radius 6 (`radius/sm`) with icon/sidebar 16.
- Title group (flex 1, centered, gap 6): title Text/13 Medium 13/18 w510 colour `color/text/primary` #1b1b1f (sample "ai-note-test", default "Invic"); optional "— Edited" Text/13 Regular colour `color/text/tertiary` #a0a0aa.
- Right (240 wide, padding-right 10, justify end): Settings button 28x28 radius 6 with icon/gear 16.
- Props: edited (bool), settings ("Off"), sidebar ("Closed"), title (text). Description: "Slim window title bar: traffic lights, sidebar toggle, centred title (note name + muted "— Edited"), settings gear."

Status bar (instance 41:309; component "App / Status bar" 39:117, 1728x26):
- Fill #ffffff (`color/bg/window`); border-top 1px solid `color/border/subtle` #f0f0f3; padding x12; flex row, space-between, align center, height 26.
- Left: optional path text (sample "~/Desktop"), Text/11 Regular 11/14 colour `color/text/tertiary` #a0a0aa.
- Right ("Claude Code state", gap 6): Dot 6x6 (SVG, colour not read), text "Claude Code ready" Text/11 Regular 11/14 colour `color/text/secondary` #6e6e78.
- Props: path, showPath (bool), state ("Ready"; other states not seen). Description: "Slim status bar. Right: Claude Code state. Left (optional): folder of the open note."

#### Canvas / Window — sidebar open — 41:315 (symbol, 1728x989)
Same as sidebar-closed except:
- Added `Sidebar` instance 41:497 at (0,40), 220x923 (between title bar and status bar). Internals not read here (outside this assignment).
- Title bar 41:473 and Status bar 41:474 same positions/sizes as closed (title bar sidebar-property presumably "Open"; not read).
- Shifted +220 x: Menu 41:359 at (236,52) (closed: 16); Zoom 41:451 at (236,911); Undo/Redo 41:460 at (379,911).
- Tool bar 41:366 at (704,52) (closed: 594; shifted +110 = centred in the 1508px area right of the sidebar: 220 + 1508/2 = 974 = 704 + 270).
- Library + Export 41:444 (1642,52) and Help 41:467 (1676,911) unchanged.
- Sample content shifted: To-do text 41:316 at (450,542) (+220); Bar chart 41:317 at (1030,316) (+170); Table 41:333 at (1425,316) (+170).
- Children sizes identical to closed.

---

### Variables seen that are not in the main token list
- `color/border/subtle` = #f0f0f3 (title bar bottom border, status bar top border).
- Everything else bound was inside the set. `radius/md` (8) appeared only on the selected toolbar tool.

### Hex values seen with no variable name reported (not bound to a variable)
#ecf2ff (AI Button hover), #d6e3ff (chip, selected icon-button), #001352 (chip text), #8e8e93 (placeholder), #1d1d1f (input/toast text), #3a3a3c (working-pill label), #1b1b1f (panel labels, zoom text, Cancel; equals `color/text/primary`), #f2f2f7 (panel icon-button fill), #ff3b30 (stop button), #2246cc (swatch ring), swatches #1e1e1e #e03131 #2f9e44 #1971c2 #f08c00, rgba(0,0,0,0.1) (pill/toast divider), rgba(0,0,0,0.09) (toolbar/panel divider), rgba(0,0,0,0.05) (Cancel fill), rgba(60,105,253,a) tints (placeholder, locked outline, waveform tail).

### Could not read
- Canvas / Selection box (7:352): only a flattened SVG, no stroke/handle values.
- Slider SVG (Opacity), Status label SVG (loading placeholder), spinner, recording dot, status dot, error-toast icon, traffic lights, icon stroke colours: all SVG assets, content not inspected.
- Sidebar instance (41:497) internals; Active-state AI Button icon colour.
- Animations (loading shimmer, spinner, caret blink): none given in output.

## Screens — Home and Canvas

Source tags: **[F]** = read from Figma (get_design_context / get_metadata). **[PNG]** = read only from the reference PNG. **[?]** = not read.
All frames 1728x989. Coordinates are relative to the frame (x,y). Frame origin on the Figma page is irrelevant.

### Shared chrome (every screen) [F]

| Part | Component | Position / size | Props seen |
|---|---|---|---|
| Title bar | App / Title bar (39:88) | 0,0 1728x40, bottom border 1px color/border/subtle #f0f0f3, bg color/bg/window | Home: title "Invic", edited=false. Canvas: title "ai-note-test", edited=true -> muted "— Edited" (13px/18 regular, color/text/tertiary #a0a0aa). sidebar="Closed" ("Open" on 42:6865 / 42:7072 [F]), settings="Off". Left 240px (pl14, gap14: traffic lights 52x12, sidebar toggle 28x28 r=radius/sm 6), centre title 13/18 Medium(510) color/text/primary #1b1b1f gap 6, right 240px pr10 gear button 28x28 |
| Status bar | App / Status bar (39:117) | 0,963 1728x26, top border 1px #f0f0f3, px12 | Home: showPath=false (left empty). Canvas: showPath=true, left text "~/Desktop" 11/14 regular #a0a0aa. Right: dot 6x6 + gap 6 + "Claude Code ready" 11/14 regular color/text/secondary #6e6e78 |

Canvas window (Canvas / Window — sidebar closed, 41:118) is one instance 0,0 1728x989 on every Canvas screen. Its fixed layout [F] (identical in all 10 screens; only title/status/AI-button variants change):

| Element | x,y | Size | Style |
|---|---|---|---|
| Menu | 16,52 | 36x36 | bg window, r radius/lg 10, p2, Shadow/Float; button 32x32 r8; icon/menu 16 |
| Tool bar | 594,52 | 540x36 | bg window, r10, p2, gap 4, Shadow/Float. Items 32x32 r8: Lock(unlock), divider(8x32 with 1x20 line rgba(0,0,0,0.09)), Hand, Selection (SELECTED: bg color/accent #3c69fd, r radius/md 8), Rectangle, Diamond, Ellipse, Arrow, Line, Draw, Text, Image, Eraser, divider, More tools, divider, **AI Button (32x32, at x=506 inside bar)** |
| Library + Export | 1642,52 | 70x36 | same card style, gap 2, p2, two 32x32 buttons |
| Zoom | 16,911 | 131x36 | card r10 Shadow/Float; minus 36x36, "100%" 13/18 regular #1b1b1f in 59x36, plus 36x36 |
| Undo/Redo | 159,911 | 72x36 | card; Undo 36x36, Redo (disabled) 36x36 |
| Help | 1676,911 | 36x36 | card, icon/help |
| Title bar / Status bar | see above | | |

Shadow/Float = DROP_SHADOW #00000014 (0,4) blur 16 + DROP_SHADOW #0000000F (0,0) blur 1 (as code: `0 0 0.5px rgba(0,0,0,.06), 0 4px 8px rgba(0,0,0,.08)` in the generated drop-shadow).

Canvas drawing content (user sample shapes, not components, just name them): "To-do" text block at 230,542 (323x125; Comic Relief 20px lh25 ls 1.3, #1e1e1e; lines "To-do", "□ Buy milk", "□ Call dentist (tomorrow)", "□ Finish report (due Friday)", "□ Email Anna about the budget"); "Bar chart" frame 860,316 345x290 (title "Monthly sales", bars Jan 12 / Feb 19 / Mar 7 / Apr 23, fill #a5d8ff stroke #1e1e1e 2px); "Table" frame 1255,316 250x286 (title "Monthly sales", header Month/Sales fill #a5d8ff, rows Jan 12, Feb 19, Mar 7, Apr 23, Total 61 fill #ffec99; Shantell Sans 20).

### Home

#### Home — 1 No note open, empty recent list — 40:111 [F]

| Item | Value |
|---|---|
| Title bar | title "Invic", edited=false, sidebar Closed |
| Status bar | showPath=false; right "Claude Code ready" |
| Home column | frame 40:136, **x=664, y=300, w=400**, vertical flex, **gap 28**, items-start. (664 = (1728-400)/2; y fixed 300, not vertically centred) |
| Brand (40:137) | row gap 8 centred: App icon 22x22 + "Invic" 20/26 Semibold(590) ls -0.3 color/text/primary |
| Actions (40:149) | row gap 12; 2 cards 194x76 each (194+12+194=400) |
| Home / Action card | bg color/bg/subtle #f4f4f6, r radius/md 8, padding top14 bottom12 left/right14, column justify-between. Icon 16x16 top; Label row (full width, space-between): label 15/20 Medium(510) ls -0.1 #1b1b1f, shortcut 11/14 regular #a0a0aa |
| Card 1 | emphasis=Primary, icon/sfDocPlus, label "New note" (round 2: "New Note…"), shortcut "⌘N" |
| Card 2 | emphasis=Neutral, icon/sfFolder, label "Open…", shortcut "⌘O" |
| Recent notes (40:164) | column gap 2, full width 400. Header row pb4: "Recent notes" 12/16 regular #a0a0aa (no right link here). Empty row h28: "No notes yet. Notes you create or open will show up here." 12/16 regular #a0a0aa |

Note: both card variants have identical look (both bg #f4f4f6); "Primary/Neutral" differ only by icon/label. No accent fill seen.

#### Home — 2 with recent notes — 40:169 [F]

Same as Home 1 except the Recent notes block:

| Item | Value |
|---|---|
| Header | space-between pb4, 12/16 #a0a0aa: left "Recent notes", right "View all (12)" |
| Home / Recent row (40:55) | h28, w400 (full), space-between. Name 13/18 regular color/text/primary #1b1b1f; path 12/16 regular #a0a0aa. Gap between rows 2 (column gap) |
| Rows (name — path) | "ai-note-test" — "~/Desktop" (default path); "Trip plan" — "~/Documents/Notes"; "Q4 budget" — "~/Documents/Work"; "Lecture 7 — sorting" — "~/Documents/School/Algorithms"; "Reading list" — "~/Documents/Notes" |
| Total column height | 28+22/26 brand(26)+28+76+28+ header(16+4=20)+2+5*28+4*2 -> not read from Figma; compute if needed |

Changes vs Home 1: empty-state row replaced by 5 recent rows + "View all (12)" link. No hover/selected row state shown.

### Canvas screens

Overlay table legend: positions are the instance's x,y in the frame.

#### Canvas — 1 Idle — 42:188 [F]
- Only the Canvas window instance (42:189). Title "ai-note-test", edited=true; status showPath=true. AI Button state="Default" (7:37): 32x32, r8, icon/sparkles 16; no fill.
- No overlays. Baseline for the flow.

#### Canvas — 2 Something selected — 42:601 [F]
| Overlay | Instance | x,y | Size |
|---|---|---|---|
| Properties panel | Canvas / Properties panel (text) 42:1152 | 16,100 | 200x518 |
| Selection box | Canvas / Selection box | 225.5,537.6 | 348x134 |
| AI Floating Button | AI Floating Button | 581.5,501.6 | 28x28 |

Changes: adds the 3 overlays (the To-do text is selected). AI button in toolbar stays Default.

**Properties panel (text)** [F]: bg color/bg/window, r radius/lg 10, padding 12, column gap 16, w200, Shadow/Float. Sections (each column gap 8, label 12/16 regular #1b1b1f):
| Section | Contents |
|---|---|
| Stroke | row gap 5 h28: swatches 22x22 r5 #1e1e1e (selected ring: 1px #2246cc, 28x28 r8, at -3,-3), #e03131, #2f9e44, #1971c2, #f08c00; divider 9x28 (1x20 rgba(0,0,0,0.09)); current colour 26x26 r8 #1e1e1e |
| Font family | row gap 8, buttons 32x32 r8 bg #f2f2f7: pen, fontNormal, fontCode (SELECTED bg #d6e3ff), divider 1x32 (line 1x20), text |
| Font size | 32x32 r8: sizeS, sizeM (SELECTED #d6e3ff), sizeL, sizeXL |
| Text align | alignL (SELECTED #d6e3ff), alignC, alignR |
| Opacity | Slider image 176x16; range labels row pt2 "0" … "100" 12/16 #1b1b1f |
| Layers | toBack, backward, forward, toFront (32x32 r8 #f2f2f7) |
| Actions | dup, trash, link (32x32 r8 #f2f2f7) |
Section labels verbatim: "Stroke", "Font family", "Font size", "Text align", "Opacity", "Layers", "Actions". Panel height 518.

**Selection box** [F]: see component Canvas / Selection box (7:352): 1px #3C69FD outline, 4 white 8x8 r2 corner handles, rotation handle 16px above top-centre.

**AI Floating Button** [F]: 28x28, bg color/bg/window, r radius/lg 10, Shadow/Float, icon/sparkles 16 centred. Description: "Appears at the top-right corner of the selection." (x = box right 573.5 + 8; y = box top 537.6 − 36).

#### Canvas — 3 AI input open (with selection) — 42:1425 [F]
Overlays: Properties panel 16,100 200x518; Selection box 225.5,537.6 348x134; **AI Input v2 (42:2256) at 225.5,683.6, 460x44** (12px below selection bottom 671.6). No AI Floating Button (replaced by the input). Toolbar AI Button stays State=Default [F] (on every Canvas screen, although the component description says "Active while the AI input is open" — the owner should say which is right).
AI Input state="Empty" (with chip) [F]: bg window, r radius/lg 10, Shadow/Float, h44, pl10 pr6 py6, gap 8, row centred.
| Part | Spec |
|---|---|
| Selection chip | h24, px8, bg #d6e3ff, r6; text "1 selected" 12/16 Medium(510) #001352 |
| Text field | flex-1; placeholder "Ask AI about the selection…" 13/18 regular #8e8e93 |
| Microphone button | 32x32 r8, icon/mic 16 (no fill) |
| Send button (disabled) | 32x32 r8, bg #3c69fd, opacity 0.35, icon/send 16 |
Changes vs 2: floating button gone; AI input added.

#### Canvas — 4 AI input open (nothing selected) — 42:2285 [F]
Only AI Input (42:2711) at **634,907, 460x44** (centred: (1728-460)/2=634; bottom at 951, 12px above the status bar at 963). No panel, no selection, no floating button.
Input: same as above minus the chip: placeholder "Ask AI…" 13/18 regular #8e8e93; mic 32x32; send 32x32 #3c69fd opacity .35 (disabled).
Changes vs 3: selection + panel removed, input moves to bottom-centre, chip hidden, placeholder shorter.

#### Canvas — 5 Recording voice — 42:2738 [F]
Overlays: panel 16,100; selection box 225.5,537.6; AI Input v2 (42:3628) 225.5,683.6 460x44, state="Recording":
| Part | Spec |
|---|---|
| Selection chip | same, "1 selected" |
| Recording dot | 8x8 image (red dot asset) |
| Waveform | flex-1, h28, gap 2, overflow clip; 2px-wide bars, r1, bar heights (px) in order: 4,7,12,18,10,6,14,22,26,16,9,5,8,15,21,12,7,4,6,11,19,24,17,10,6,13,20,14,8,5,9,16,23,18,11,6,4,7,12,9,5 filled #3c69fd, followed by 24 bars h3 filled rgba(60,105,253,0.3) (idle tail) |
| Timer | "0:07" 13/18 regular #1d1d1f |
| Stop button | 32x32 r8 bg #ff3b30, centred white square 10x10 r2 |
Changes vs 3: mic+send replaced by waveform/timer/stop; no placeholder.

#### Canvas — 6 Voice turned into text — 42:3775 [F]
Same overlays/positions as 5; AI Input v2 (42:4607) state = typed text:
| Part | Spec |
|---|---|
| Chip | "1 selected" |
| Text field | gap 1: text "Add a table with due dates below the list" 13/18 regular #1d1d1f + Caret 1.5x17 #3c69fd |
| Mic | 32x32 (no fill) |
| Send button | 32x32 r8 #3c69fd, **opacity 1 (enabled)**, icon/send |
Changes vs 5: waveform/timer/stop replaced by transcribed text + caret; send enabled.

#### Canvas — 7 AI working — 42:4638 [F]
| Overlay | Instance | x,y | Size | Source |
|---|---|---|---|---|
| Locked selection | Locked selection 42:5082 | 225.5,537.6 | 348x134 | F |
| AI Loading Placeholder | 42:5090 | 230,700 | 362x180 | F |
| AI Working Pill | 42:5101 | 766,911 | 197x36 | F |
No properties panel, no AI input, no floating button.
Styling of the three overlays = their components (see Canvas / Locked selection 8:664, AI Loading Placeholder 8:653, AI Working Pill 41:642): locked outline 1px dashed rgba(60,105,253,.6) on rgba(60,105,253,.04) with a 22px accent lock badge centred on the top-right corner; placeholder 1.5px dashed rgba(60,105,253,.7), r10, p14, gap 10; pill "AI is working…" + Cancel. Pill sits bottom-centre (766 = (1728-197)/2), not bottom-right as the component description says.
Changes vs 6: input removed; selection becomes locked; placeholder appears where the result will go (same box as screen 8's table: 230,700 362x180); pill at bottom-centre.

#### Canvas — 8 Done — 42:5130 [F]
| Overlay | x,y | Size |
|---|---|---|
| AI result — task table (ordinary shapes, frame 42:5549) | 230,700 | 362x180 |
| AI Toast 42:5570 | 677,911 | 374x36 |
No selection, no panel, no input.
Table [F]: 5 rows x 2 cols; col1 w262, col2 w100; row h36; cells are "rounded-rectangle" with 2px #1e1e1e-like stroke (fill: header cells light blue like #a5d8ff per PNG; body none). Text boxes h20. Cell text (verbatim): header "Task" | "Due" (centred; x113.5 / x297.5); rows: "Buy milk" | "—"; "Call dentist" | "Tomorrow"; "Finish report" | "Friday"; "Email Anna about the budget" | "—". Body text left-aligned at x=12 inside col1, centred in col2 (e.g. "Tomorrow" x272.5 w79, "—" x304 w16). Text size ~16 (20px line) in canvas hand font [PNG]; it is canvas content, not UI.
AI Toast [F] Type=Success: sparkles icon + "I added a table of your tasks below the list." + divider + "Undo" (13 Medium #3c69fd). Centred: x = (1728-374)/2 = 677.
Changes vs 7: placeholder -> real table; pill -> success toast (wider: 374 vs 197); selection lock gone.

#### Canvas — 9 Failed — 42:5583 [F positions, PNG text]
Overlays: Properties panel 16,100 200x518; Selection box 225.5,537.6 348x134; AI Floating Button 581.5,501.6 28x28; **AI Toast 42:6413 at 733,911, 263x36**.
AI Toast [F] Type=Error: red triangle (#E03131) + "The AI request failed" + divider + "Try Again". This is the `agent_failed` case.
Changes vs 8: back to the "selected" state of screen 2 (panel + box + floating button) with an error toast; no table.

#### Canvas — 10 Claude Code problem — 42:6426 [F positions, PNG text]
Overlays: only AI Toast 42:6845 at **715,911, 299x36**. No selection overlays (To-do not selected).
AI Toast [F] Type=Error: red triangle + "Claude Code isn’t ready" (typographic apostrophe) + divider + "Open Setup".
**Status bar**: App / Status bar State=Not ready (icon/alert 12 #d97706 + "Claude Code not ready"); left still "~/Desktop".
Toolbar AI button appears normal.

#### Canvas, sidebar open — 1 Idle — 42:6865 [F structure, PNG layout]
Only a Canvas window instance (42:6866) of Canvas / Window — sidebar open (41:315) [F]: Title bar Sidebar=Open (toggle bg color/bg/active #ececf0). App / Sidebar 220x923 at 0,40 (right border 1px #f0f0f3). Menu 236,52; Tool bar 704,52; Zoom 236,911; Undo/Redo 379,911; Library+Export and Help unchanged; canvas sample content To-do +220, chart/table +170.
Sidebar content [F, see App / Sidebar 39:125]: label "Notes"; rows ("ai-note-test","14:05", State=Selected), ("Trip plan","Yesterday"), ("Q4 budget","Nov 20"), ("Lecture 7 — sorting","Nov 12"), ("Reading list","Oct 30"); then folder icon + "Open Other…" (removed in round 2; the header has ＋ and folder buttons). Rows 28 high, column gap 2, padding 12.

#### Canvas, sidebar open — 2 Something selected — 42:7072 [F]
Overlays (all shifted +220 in x vs screen 2): Properties panel (text) **236,100** 200x518; Selection box **445.5,537.6** 348x134; AI Floating Button **801.5,501.6** 28x28. Otherwise identical to the sidebar-open Idle plus those overlays.

### Not read / caveats
- The three toast instances and the overlay components were re-read from Figma afterwards (texts above are [F]). Sidebar-open window positions: see Canvas / Window — sidebar open (41:315) in the components section, which has the exact numbers.
- Per-screen variant props [F]: every Canvas screen has Title bar Title="ai-note-test", Edited=true, Settings=Off, Sidebar=Closed (Open on 42:6865/42:7072); Status bar Show path=true, Path="~/Desktop", State=Ready (Not ready on 42:6426); AI Button State=Default everywhere.
- Toast width differs per message (374 / 263 / 299 / pill 197): all h36; widths are hug-content.

### Bound variables beyond the standard tokens
None unlisted. Seen and standard: color/bg/window (#ffffff), color/bg/subtle (#f4f4f6), color/border/subtle (#f0f0f3), color/text/primary (#1b1b1f), color/text/secondary (#6e6e78), color/text/tertiary (#a0a0aa), color/accent (#3c69fd), radius/sm 6, radius/md 8, radius/lg 10, Shadow/Float; text styles Text/11 Regular, 12 Regular, 12 Medium, 13 Regular, 13 Medium, 15 Medium, 20 Semibold.
Raw hex (NOT variable-bound) seen: #d6e3ff (selected/chip bg), #001352 (chip text), #8e8e93 (placeholder), #1d1d1f (input text/timer), #f2f2f7 (panel button bg), #1b1b1f literal in panel/zoom, #3c69fd literal in AI input/waveform/send, #ff3b30 (stop), #2246cc (swatch ring), rgba(0,0,0,0.09) (dividers), swatches #1e1e1e/#e03131/#2f9e44/#1971c2/#f08c00, canvas #1e1e1e/#a5d8ff/#ffec99.

## Screens — Settings and Setup check

Source: get_design_context + get_metadata + get_variable_defs (read-only). All values below come from Figma data except where marked MEASURED (pixel sample of reference PNG) or INFERRED.

### 0. Shared facts (all 8 screens)

#### Frame / overlay / dialog geometry
| Item | Value |
|---|---|
| Screen frame | 1728 x 989, bg color/bg/window #ffffff |
| Overlay frame "Overlay — scrim + centred dialog" | 0,0, 1728x989, flex column, centre/centre, `pb 1px` (so dialog top = 202, not 202.5) |
| Scrim fill | variable `color/text/primary` (#1b1b1f) at **alpha 0.07** (generated code fallback `rgba(27,27,31,0.07)`; MEASURED: white behind -> #efefef = 239, which is 7%). NOTE: App / Dialog component description says "16% scrim"; that text is stale, the actual fill is 7%. |
| Dialog | instance at x=464, y=202, **800 x 584**, bg color/bg/window #fff, radius/lg 10, padding-top 24 (space/24), padding-x 24, no bottom padding (Body has its own pb 24), flex column, gap 20, overflow clip |
| Shadow/Dialog | 3 drop shadows: (0,16) blur 48 #00000029; (0,2) blur 8 #00000014; (0,0) blur 1 #00000024 (CSS: `0 0 1px rgba(0,0,0,.14), 0 2px 8px rgba(0,0,0,.08), 0 16px 48px rgba(0,0,0,.16)`) |
| Header | x24,y24, 752x20, flex row, space-between, centred. Title Text/15 Medium (SF Pro Medium 15/20, weight 510, letter-spacing -0.1px) color/text/primary #1b1b1f |
| Close button (Settings only) | 28x28, radius/sm 6, at header x=730,y=-4 (right -6px, vertically centred on header). Contains icon/close 16x16 at +6,+6. No fill. Hidden in all Setup dialogs. |
| Body (slot) | x24,y64, 752x520 (runs to dialog bottom), flex column, gap 24, min-h 40, `overflow-y:auto`, padding-bottom space/24 (24). Content bottom therefore at 496 |
| Fonts | SF Pro, variation "wdth" 100. Regular = 400, Medium = 510. Mono = JetBrains Mono Regular |

#### Text styles used
| Style | Spec |
|---|---|
| Text/15 Medium | SF Pro Medium 15 / lh 20 / w510 / ls -0.1 |
| Text/13 Regular | 13 / 18 / 400 |
| Text/13 Medium | 13 / 18 / 510 |
| Text/12 Regular | 12 / 16 / 400 |
| Text/12 Medium | 12 / 16 / 510 |
| Text/12 Mono | JetBrains Mono Regular 12 / 16 / 400 |
| Text/11 Regular | 11 / 14 / 400 |
| Text/11 Medium | 11 / 14 / 510 |

#### Colours
| Variable | Hex |
|---|---|
| color/text/primary | #1b1b1f |
| color/text/secondary | #6e6e78 |
| color/text/tertiary | #a0a0aa |
| color/text/on-accent | #ffffff |
| color/bg/window | #ffffff |
| color/bg/subtle | #f4f4f6 |
| color/bg/active | #ececf0 |
| color/border | #e6e6ea |
| color/border/subtle | #f0f0f3 (title-bar bottom / status-bar top hairline, 1px) |
| color/accent | #3c69fd |
| color/status/ok | #30a46c |
| color/status/warn | #d97706 |
| color/status/danger | #e5484d |
| radius xs/sm/md/lg | 4 / 6 / 8 / 10 |
| space/16, space/24 | 16, 24 |

#### Reusable pieces (same everywhere)
| Piece | Spec |
|---|---|
| **UI / Button** (instance, style "Default" = secondary) | h26, px10, bg #fff, border 1px #e6e6ea, radius 6, label Text/12 Medium primary. Width = text + 20 (Choose Location… 130, Test 47, Open Setup 91) |
| **Primary button** (names "Check Again" 93x26, "Continue" 73x26) | h26, px10, bg color/accent #3c69fd, no border, radius 6, label Text/12 Medium color/text/on-accent #fff. In generated code these are plain frames, not the UI/Button "Default" variant: the primary variant name could not be read (code only exposes `style="Default"`). |
| **UI / Field** (instance) | 280x28, px8, bg #fff, border 1px #e6e6ea, radius 6, text Text/12 Regular primary, left aligned, vertically centred. No placeholder shown (all filled with a value). |
| **Segmented control** | 200x26, bg color/bg/active #ececf0, padding 2, gap 2, radius 6. 3 segments each 64x22 radius/xs 4. Unselected: no fill, Text/12 Regular secondary. Selected: bg #fff, border 1px #e6e6ea, Text/12 Medium primary. Segment text centred. |
| **Settings row** | min-h 46, padding-y 8, within block (block px 16 so row is 720 wide); items centred; label left, control right. Row divider = 1px border-top color/border #e6e6ea on every row except the first in a block. Label Text/13 Regular primary. |
| **Settings block** | bg color/bg/subtle #f4f4f6, radius/md 8, px 16, no py, rows stacked, 752 wide, overflow clip |
| **Settings group** | flex column gap 8: Group label (752x14, px16, Text/11 Medium color/text/tertiary) then Block. Groups are separated by 24 (Body gap). |
| **Setup / Check row** | h46 fixed, 720 wide, flex row space-between centred. Left: gap 10: Status icon box 16x16 (icon 14x14 centred inside; pending circle is 16) + label Text/13 Regular. Right: value Text/12 Regular. Divider 1px border-top #e6e6ea on rows 2 and 3. Checks container: bg subtle, radius/md 8, px16, 752x138. |
| Status icons (SVG assets, stroke 1.2 round) | check = #30a46c (14px); close/X = #e5484d (14px); alert = #d97706 (14px in Setup rows, 12px in Settings row and status bar); pending = ring r4.375 stroke 1.25 #a0a0aa (16px); spinner in row = 14px box, 8 spokes stroke #6e6e78 with opacity ramp 1..0.2 (rotating); spinner in status bar = 12px box, stroke #a0a0aa; status dot = 6x6 circle fill #30a46c |
| **Setup help block** ("Help") | flex column gap 8, 752 wide: heading Text/13 Medium primary (18); intro Text/12 Regular secondary (16); Command box 752x34 bg subtle radius/sm 6 px16, text Text/12 Mono primary vertically centred (text at x16,y9); hint Text/11 Regular tertiary (14). Total 106. |
| **Setup footer** | flex row, gap 16, min-h 26, centred, 752 wide, sits at Body bottom (y470 when single-line; spacer node above it is flex-grow). Left text Text/11 Regular tertiary, flex-1: "This app runs Claude Code. You install it and sign in to it yourself." Right: Buttons container (gap 8) |
| **Setup body top** | Explanation paragraph Text/13 Regular color/text/secondary, 752x18 at y0; Checks block at y42 (gap 24); Help (if present) at y204 |

#### What is behind the dialog (screens differ)
All are the real app window 1728x989, dimmed by the 7% scrim.
| Screen group | Title bar (40px, bottom hairline #f0f0f3) | Canvas area | Status bar (26px at y963, top hairline #f0f0f3, px12) |
|---|---|---|---|
| Settings 1, 2 | traffic lights, sidebar toggle (28x28 icon 16), centred title "ai-note-test" (Text/13 Medium primary) + " — Edited" (13 Regular tertiary), gear button 28x28 radius 6 with **bg #ececf0 (active)**, right pad 10 | Excalidraw note: "To-do" list, "Monthly sales" table, toolbar with 32x32 radius-8 AI button, zoom/undo controls (instance "Canvas window (behind)", component Canvas / Window — sidebar closed) | left "~/Desktop" 11/14 tertiary; right dot(6, ok) + "Claude Code ready" 11/14 secondary, gap 6 |
| Settings 3 | same as above | same | left "~/Desktop"; right alert icon 12 (warn) + "Claude Code not ready" |
| Setup 1-5 | title "Invic" (no "— Edited"), gear button **no fill** (Settings "Off"), sidebar closed | white/empty (frame bg #fff; no canvas content) | no path. Setup 1: spinner 12 + "Checking Claude Code…". Setup 2, 3, 4: alert 12 + "Claude Code not ready". Setup 5: dot 6 + "Claude Code ready" |

Status bar instances: App / Status bar (state Checking / Not ready / Ready, showPath bool). Title bar: App / Title bar (settings On/Off, edited bool, sidebar Closed).

---

### 1. Settings — 1 Default, scrolled to top — 43:3415
Dialog instance "Settings dialog" (52:3886), title **Settings**, Close button visible. Body content is 482px tall (+24 pb = 506 < 520), so nothing scrolls inside the frame (same as screen 2).

| Group (y in Body) | Block rows (each 46 tall, x16, w720) | Control details |
|---|---|---|
| **Appearance** (y0, h68; label y0, block y22 h46) | **Theme** | Segmented control at x520,y10 (200x26): `System` / `Light` (selected) / `Dark` |
| **Claude Code** (y92, h160; block y22 h138) | **Status** (y0) | right: dot 6x6 #30a46c + gap 6 + "Found · version 2.1.332 · signed in" (Text/12 Regular secondary), control 205x16 at x515 |
|  | **Location** (y46) | right: "~/.local/bin/claude" (12 Regular **tertiary**), gap 10, button `Choose Location…` (secondary, 130x26); control 244x26 at x476 |
|  | **Model** (y92) | segmented control (x520): `Haiku` / `Sonnet` (selected) / `Opus` |
| **Voice input** (y276, h206; label y0, block y22 h184) | label = "Voice input" (11 Medium tertiary) + gap 6 + "· Voice needs its own speech-to-text key." (11 Regular tertiary, x82) | |
|  | **API base URL** (y0) | UI / Field 280x28 at x440, value `https://api.openai.com/v1` |
|  | **API key** (y46) | UI / Field, value `••••••••••••••••••••` (20 bullets) |
|  | **Model** (y92) | UI / Field, value `whisper-1` |
|  | actions row (y138, no label, right aligned, border-top) | button `Test` (secondary, 47x26, x673) |

Instances: App / Dialog (title "Settings", close=true), UI / Button x2 (Choose Location…, Test; Default), UI / Field x3, Segmented control x2 (frames, not variants).
Behind: Settings 1/2 row of the table above.

### 2. Settings — 2 Default, scrolled to bottom — 71:4230
Same dialog size/position (71:4233), same content, same row positions in metadata as screen 1 (nothing is actually scrolled: Body y-offsets identical). Differences vs screen 1: only node ids/names (fields named "API base URL field", "API key field", "Model field"; Test named "Test"); Body explicitly `gap 24, overflow-y auto`. Treat it as the same layout; the scrolled state is not representable in the Figma data (content fits). Reference PNG shows the identical dialog.

### 3. Settings — 3 Claude Code not found — 43:3511
Dialog 52:4178, same chrome. Differences:
| Part | Value |
|---|---|
| Behind | status bar shows alert icon + "Claude Code not ready" |
| Claude Code group (y92, **h75**; block y22 h53) | contains ONLY the Status row (Location and Model rows are absent) |
| Status row | height **53**: padding-y **10**; left Label column gap 1: "Status" (13/18 primary) + hint "AI features are off until Claude Code is installed and signed in." (11/14 tertiary, 323 wide). Right control (176x26, x544): alert icon 12x12 (#d97706) + gap 6 + "Not found" (12 Regular **primary**, no longer secondary), then gap 10, button `Open Setup` (secondary, 91x26) |
| Voice input group | starts at y191 (92+75+24); contents identical to screen 1 (all 4 rows, same values) |
| Appearance group | identical (Light selected) |

---

### 4. Setup check — 1 Checking — 43:3607
Dialog "Setup dialog" 53:4164 (App / Dialog, no close). Title **Checking Claude Code…** (176 wide). Behind: Setup row above (status bar spinner + "Checking Claude Code…").
| Region | Content |
|---|---|
| Explanation (y0) | "The AI features run on Claude Code, which is installed separately on this Mac." (13 secondary) |
| Checks (y42, 138) | Row 1 "Claude Code installed" / value "Looking for the claude program…"; Row 2 "Signed in" / "Checking sign-in…"; Row 3 "Version" / "Checking version…". All three: **spinner** icon (14px, #6e6e78), label primary, value **tertiary** |
| Spacer | y204, 752x242 |
| Footer (y470, 752x26) | only the text "This app runs Claude Code. You install it and sign in to it yourself." (single line, 752 wide). **No buttons.** No Help block. |

### 5. Setup check — 2 Claude Code not found — 43:3797
Title **Claude Code not found** (165 wide). Behind: status bar "Claude Code not ready" (alert).
| Region | Content |
|---|---|
| Explanation | "The AI features run on Claude Code. Install it, then check again." |
| Checks | Row 1 "Claude Code installed" — icon **close/X #e5484d**, label primary, value "Not found in the usual locations" (**secondary**). Row 2 "Signed in" — icon **pending ring** (#a0a0aa, 16px), label **tertiary**, value "Not checked yet" (tertiary). Row 3 "Version" — pending ring, label tertiary, value "Not checked yet" (tertiary) |
| Help (y204, 752x106) | heading **How to install**; "Paste this into Terminal:"; Command box with `curl -fsSL https://claude.ai/install.sh | bash` (Mono 12, text width 331); hint "Installed somewhere unusual? Choose its location instead." |
| Spacer | y334, h110 |
| Footer | **y468, h28** (two-line text: "This app runs Claude Code." / "You install it and sign in to it yourself." at 11/14, 505 wide), Buttons (x521, 231x28, gap 8): `Choose Location…` secondary (130x26, y+1) then `Check Again` **primary** (93x26) |

### 6. Setup check — 3 Not signed in — 43:3940
Title **Sign in to Claude Code** (163 wide). Behind: "Claude Code not ready".
| Region | Content |
|---|---|
| Explanation | "Claude Code is installed, but nobody is signed in yet." |
| Checks | Row 1 "Claude Code installed" — check #30a46c, value "~/.local/bin/claude" (tertiary). Row 2 "Signed in" — close/X #e5484d, value "Not signed in" (**secondary**). Row 3 "Version" — check, value "2.1.332" (tertiary) |
| Help (y204, 106) | heading **How to sign in**; "Open Claude Code in Terminal, then sign in with your Claude account:"; Command box `claude   →   /login` (white-space pre, three spaces each side of the arrow, Mono 12, text width 137); hint "This app never sees your password. Requests use your own Claude plan." |
| Spacer | y334, h112 |
| Footer (y470, h26) | text (643 wide, one line) + Buttons (x659, 93x26): `Check Again` primary only |

### 7. Setup check — 4 Version too old — 43:4084
Title **Update Claude Code**. Behind: "Claude Code not ready".
| Region | Content |
|---|---|
| Explanation | "The installed version is too old for the AI features." |
| Checks | Row 1 check, "~/.local/bin/claude" (tertiary). Row 2 "Signed in" check, value "Using your Claude plan" (tertiary). Row 3 "Version" — **alert #d97706** (14px), value "Found 2.1.200 · requires 2.1.332 or later" (**secondary**) |
| Help | heading **How to update**; "Paste this into Terminal:"; Command box `claude update` (Mono 12). **No hint line under the box**, so Help is shorter: 18+8+16+8+34 = 84 (INFERRED from code, metadata for this screen not fetched) |
| Footer | single-line text + `Check Again` primary |

### 8. Setup check — 5 All good — 43:4227
Title **Claude Code is ready** (152 wide). Behind: status bar dot + "Claude Code ready" (ok).
| Region | Content |
|---|---|
| Explanation | "Everything checks out. AI requests use your own Claude plan." |
| Checks | All three rows check #30a46c: "Claude Code installed" / "~/.local/bin/claude"; "Signed in" / "Using your Claude plan"; "Version" / "2.1.332" (values tertiary) |
| Help | none. Spacer y204, h242 |
| Footer (y470, h26) | text (663 wide) + Buttons (x679, 73x26): `Continue` primary only |

---

### Differences summary
**Settings group (1/2/3):** 1 and 2 are identical (nothing scrolls; content 482 < body 520). 3 replaces the 3-row Claude Code block with a single 53px two-line Status row (hint + warn alert + "Not found" + `Open Setup`), pulls Voice input up to y191, and changes the status bar behind to "not ready".

**Setup group (1-5):** same shell (dialog, explanation, Checks block, spacer, footer). Per screen the title, explanation, row icons/values, optional Help block (2, 3, 4 only), footer buttons (1: none; 2: Choose Location… + Check Again; 3 and 4: Check Again; 5: Continue), and the status bar behind (1: spinner "Checking Claude Code…"; 2-4: "not ready"; 5: "ready") change. Row text colour: pending rows (2, rows 2-3) use tertiary label; all others primary.

### Bound variables beyond the standard list
`space/16` = 16, `space/24` = 24, `color/text/on-accent` = #ffffff, `color/border/subtle` = #f0f0f3, `Text/12 Mono` (JetBrains Mono 12/16), `Text/13 Medium`, `Text/11 Medium`, `Shadow/Dialog` (3-layer, above). Scrim uses `color/text/primary` with 7% alpha (the alpha itself is not a variable).

### Could not read / caveats
- Scrim alpha: Figma fill says 7% (code fallback + pixel measure) but the App / Dialog description says 16%; I trust 7%.
- Primary button component variant name not exposed (only `style: "Default"` appears); described from rendered values.
- Setup 4 metadata (Help/spacer/footer y-offsets) not fetched; Help height there is inferred. Setup 1/3/5 metadata fetched; Setup 2 fetched.
- Spinner rotation/animation not defined in the data (static frames).
- Behind-window canvas content (To-do list, table, toolbar) only summarised; it belongs to the Canvas screens, not this group.
- The screens' Close button hover/pressed, field focus, and button hover states are not in these frames.
- Exact on-canvas Settings gear background: #ececf0 (color/bg/active) from code.

## Missing screens

States parts 4–8 need, checked against page `App` (error kinds from `docs/backend-architecture.html`).

| State | In the design? | Frame |
|---|---|---|
| AI working with a Cancel control | Yes | 42:4638 (AI Working Pill has "Cancel") |
| After Cancel | **No** | drawn: A1 |
| Locked + dimmed elements during AI work | Partly | 42:4638 + component 8:664 show the lock (dashed outline, badge). "Dimmed" is only in the component description: no opacity value anywhere |
| Failed — `agent_failed` | Yes | 42:5583 ("The AI request failed" / "Try Again") |
| Failed — `busy` | **No** | drawn: A2 |
| Failed — `usage_limit` | **No** | drawn: A3 |
| Failed — `unexpected_tools` | **No** | drawn: A4 |
| Failed — `claude_code_unavailable` | Yes | 42:6426 (toast "Claude Code isn’t ready" / "Open Setup", status bar Not ready) |
| Voice — transcribing in progress | **No** (5 recording → 6 text, nothing between) | drawn: V1 |
| Voice — microphone permission denied | **No** | drawn: V2 |
| Voice — STT key not configured | **No** | drawn: V3 (canvas) and T1 (Settings) |
| Voice — transcription failed | **No** | drawn: V4 |
| New note flow (choosing a location) | **No** (Home has a "New Note…" card, nothing after it) | drawn: N1 |
| Sidebar with no recent notes | **No** | drawn: S1 (see note) |
| Settings — STT base URL, key, model fields | Yes | 43:3415 / 71:4230 (fields + Test) |
| Settings — Claude Code path | Yes | 43:3415 (Location row + "Choose Location…"); 43:3511 for not found |
| Settings — STT error states | **No** | drawn: T1 (key not set), T2 (Test failed) |
| Settings — Claude Code path error | Partly | 43:3511 covers "not found"; a chosen path that is not Claude Code is **not** covered: drawn T3 |
| Home when Claude Code has a problem | **No** | drawn: H1 |

## Drawn by the agent — NOT yet approved by the owner

Figma page `缺少的畫面` (id `100:4476`). Each frame started as a copy of an existing screen (same 1728x989 window, same component instances and variables) and changes only what the state needs. Each frame has a label above it saying "Drawn by the agent, not yet approved by the owner". The wording of every message is the agent's proposal.

Shared pattern used for all toasts: AI Toast (41:627) at y 911, centred: x = (1728 − width) / 2. Without an action, the Divider and Action button are hidden and right padding becomes 12 (same as left).

| Frame | Node | Based on | What changed | File |
|---|---|---|---|---|
| A1 · AI — after Cancel | 100:4477 | 42:601 | Selection, panel and floating button are back (canvas unchanged). New AI Toast Type=Success, no action: "Cancelled. Nothing on the canvas was changed." | `missing/A1-ai-after-cancel.png` |
| A2 · AI failed — busy | 100:4482 | 42:5583 | Toast Type=Error, no action: "The AI is still working on another request." | `missing/A2-ai-failed-busy.png` |
| A3 · AI failed — usage limit | 100:4488 | 42:5583 | Toast Type=Error, no action: "You’ve reached your Claude usage limit. Try again later." (no reset time: the SDK's format is unverified) | `missing/A3-ai-failed-usage-limit.png` |
| A4 · AI failed — unexpected tools | 100:4494 | 42:5583 | Toast Type=Error, no action: "The AI was given tools Invic doesn’t allow. Update Invic." | `missing/A4-ai-failed-unexpected-tools.png` |
| A5 · AI — done, input stays open | 108:8217 | App "Canvas — 8 Done" (42:5130) | After a request the input stays open for the next question. Nothing selected (a done result clears the selection): the AI Input is centred at the bottom, empty, and the Success toast with "Undo" sits 12 above it, like a chat. | `missing/A5-ai-done-input-open.png` |
| A6 · AI — failed, input stays open | 108:8445 | V2 (100:4505) | The selection, panel and AI Input ("1 selected") are back under the selection; the Error toast "The AI request failed" / "Try Again" stays at the bottom where the toasts go. | `missing/A6-ai-failed-input-open.png` |
| V1 · Voice — transcribing | 100:4500 | 42:3775 | AI Input State=Typing: field text "Turning your voice into text…" in #8E8E93 (placeholder colour), caret hidden, microphone and Send at opacity 0.35 (same as the disabled Send). | `missing/V1-voice-transcribing.png` |
| V2 · Voice — microphone permission denied | 100:4505 | 42:1425 | AI Input stays Empty. Toast Type=Error: "Invic can’t use the microphone." / action "Open System Settings". | `missing/V2-voice-mic-permission-denied.png` |
| V3 · Voice — speech-to-text key not set | 100:4510 | 42:1425 | Toast Type=Error: "Voice input needs a speech-to-text key." / "Open Settings". | `missing/V3-voice-stt-key-not-set.png` |
| V4 · Voice — transcription failed | 100:4515 | 42:1425 | Toast Type=Error: "Couldn’t turn your voice into text." / "Try Again". | `missing/V4-voice-transcription-failed.png` |
| N1 · New note — choose location | 100:4520 | 40:169 | Overlay 1728x989 with the same scrim as Settings (color/text/primary at 7%). App / Dialog (51:3686) at 464,202, 800x584, Title "New note", Close on. Body (gap 24): intro "A note is a folder on your Mac. Choose its name and where to keep it." (Text/13 Regular, text/secondary); block (bg/subtle, r8, px16) with row "Name" + UI / Field "Untitled note", divider (1px color/border), row "Location" + "~/Documents/Notes" (Text/12 Regular, tertiary) + UI / Button Default "Choose Location…" (rows min-h 46, py 8, like Settings); hint "Invic creates a folder “Untitled note” there. The drawing and the AI’s memory of this note live inside it." (Text/11 Regular, tertiary); spacer; footer right-aligned, gap 8: Default "Cancel", Primary "Create". Alternative the owner may prefer: the macOS save panel from the Swift shell instead of an in-app dialog. | `missing/N1-new-note-choose-location.png` |
| S1 · Sidebar open — no recent notes | 100:4545 | 42:6865 | Only the open note's row ("ai-note-test", "14:05", Selected) and "Open Other…" stay; the other four rows are hidden. Note: the sidebar only exists while a note is open, and that note is itself a recent note, so the list can never be truly empty. | `missing/S1-sidebar-only-open-note.png` |
| H1 · Home — Claude Code problem | 100:4547 | 40:169 | Status bar State=Not ready (alert + "Claude Code not ready"). Nothing else: the Home screen has no AI controls. Assumed: clicking the status bar opens Setup check (not drawn). | `missing/H1-home-claude-code-problem.png` |
| T1 · Settings — speech-to-text key not set | 100:4572 | 43:3415 | API key field shows "Not set" in text/tertiary; "Test" button at opacity 0.4 (disabled). | `missing/T1-settings-stt-key-not-set.png` |
| T2 · Settings — speech-to-text test failed | 100:4642 | 43:3415 | In the actions row, left of "Test" (gap 10): icon/alert 12 stroke #E5484D (status/danger) + gap 6 + "Test failed: the server rejected the API key (401)." Text/12 Regular, text/primary — same pattern as "Not found" in 43:3511. | `missing/T2-settings-stt-test-failed.png` |
| T3 · Settings — Claude Code location not valid | 100:4712 | 43:3415 | Status: icon/alert 12 #D97706 + "The chosen file is not Claude Code" (Text/12 Regular, text/primary), status dot hidden. Location value "~/Downloads/claude-notes". Model row hidden (as in 43:3511, AI is off). Status bar behind: Not ready. | `missing/T3-settings-claude-code-location-invalid.png` |

Not drawn (no decision possible without the owner): how much to dim locked elements; a hover/disabled state for any component; what clicking the "Claude Code not ready" status bar does; whether the AI button is hidden while a request runs (the backend doc says "the button is usually hidden" for `busy`, but 42:4638 still shows it).
