# UX TODO

This backlog is based on the live desktop and 390 px mobile review of ArXiv
Sieve. The goal is to make paper triage fast, understandable, and calm without
adding features that do not support that core workflow.

## What is already working

The earlier review items below have been addressed and should be preserved:

- "Toss" is now only a verdict; destructive paper removal is labelled
  "Delete permanently."
- A paper opens through a dedicated title button instead of making a container
  with nested controls behave as one large button.
- The dossier moves focus on open, traps focus, makes the background inert,
  restores focus on close, supports Escape, and exposes proper tab and pressed
  states.
- Mobile navigation has been replaced with a compact header and view selector.
- Author and model ranking is now called "Personal interest" and explains that
  it is based on rated papers, verdict strength, and paper count.

## Action plan

Work in this order: desktop changes -> general changes -> mobile changes ->
peripheral changes. Complete and verify each phase before moving to the next.

## 1. Desktop changes

### Make verdicts the primary dossier action

- [ ] Add a clearly labelled decision bar to the dossier with the four verdicts
  visible without opening a select.
- [ ] Support documented keyboard shortcuts for the verdicts and for moving to
  the previous or next paper; shortcuts must not fire while focus is in an
  input, select, or other text-editing control.
- [ ] Keep the chosen verdict visibly selected and announce save progress and
  failure without closing the dossier.

Why: The product exists to triage papers, but its most important action is
currently hidden in a select among secondary header controls. Visible decisions
and safe shortcuts make repeated triage substantially faster.

Acceptance criteria:

- Every verdict can be applied with one pointer action or one documented key.
- Keyboard and pointer users receive equivalent progress, success, and error
  feedback.
- A failed update never advances to another paper or visually implies success.

### Reduce destructive and operational clutter in paper rows

- [ ] Keep the paper title, status, verdict, date, and source as the row's main
  content.
- [ ] Move curator-only maintenance actions such as "Delete permanently,"
  "Try again," and "Re-read" into a clearly labelled overflow menu.
- [ ] Keep deletion visually separated from retry/reprocess actions inside that
  menu.

Why: Permanent deletion is currently present in every curator row and competes
with the recurring triage task. Progressive disclosure improves scanning and
reduces accidental activation without hiding necessary maintenance controls.

Acceptance criteria:

- The normal scan path has no destructive button in its primary action column.
- The overflow menu is keyboard accessible, closes on Escape/outside click, and
  returns focus to its trigger.

### Give curator access a quieter home

- [ ] Move the desktop curator-mode entry/exit control to a stable utility area,
  preferably the bottom of the sidebar.
- [ ] Open the password form in an accessible popover or dialog instead of
  expanding a wide form beside search.
- [ ] Keep the current mode visible, but subordinate it to search and triage.

Why: Curator login is occasional account-level work. Letting it expand inside
the primary toolbar shifts the whole layout and distracts from the library.

Acceptance criteria:

- Opening curator access does not reflow the search and view controls.
- Login errors remain next to the password field and focus is managed like the
  dossier dialog.

### Refine the visual hierarchy

- [ ] Use one intentional sans-serif stack for controls/body copy and one
  editorial serif stack for paper titles and major headings.
- [ ] Reduce the number of equally strong cream cards and borders: reserve
  elevation for the current view, dialogs, menus, and actionable cards.
- [ ] Standardize button hierarchy across the app: teal primary action, neutral
  secondary action, quiet tertiary action, and red destructive action.
- [ ] Verify muted text and borders in both themes against WCAG AA contrast
  targets.

Why: The warm research-desk style suits the product, but many surfaces and
controls currently carry the same visual weight. A clearer hierarchy will make
the interface feel more deliberate while retaining its identity.

Acceptance criteria:

- Primary actions are recognizable without relying on position alone.
- Light and dark themes use the same hierarchy and meet contrast requirements.

## 2. General changes

### Make loading, empty, and error states truthful

- [ ] Never render the empty-library message while papers are still loading.
- [ ] Use a lightweight skeleton or dedicated loading panel for the first load,
  and retain existing results during a background refresh.
- [ ] Give empty states a next step: enter curator mode/add a paper for a truly
  empty library, or clear filters for an empty result set.
- [ ] Place retry actions inside recoverable error states instead of requiring
  users to find the global Refresh button.

Why: The live page currently shows "Loading papers" and "No papers in the sieve
yet" at the same time. Contradictory state makes users question whether loading
failed or the library is actually empty.

Acceptance criteria:

- Loading, empty, populated, and error states are mutually exclusive.
- Background refresh does not blank or mislabel previously loaded content.

### Clarify the verdict taxonomy

- [ ] Review the labels "Save," "Maybe pile," "Toss," and "Reading stack" so
  each describes a distinct decision; in particular, replace or explain
  "Save," because every item is already stored in the library.
- [ ] Add a short legend where verdicts are first used, then reuse exactly the
  same names and colors in tables, dossiers, filters, emails, and confirmation
  pages.
- [ ] Do not rely on color alone to communicate a verdict.

Why: A triage system only feels fast when users do not have to remember what
overlapping labels mean. Consistent language also reduces mistakes between the
web app and email flow.

Acceptance criteria:

- A first-time user can explain the consequence of every verdict from the UI.
- One canonical label, color, and order is used for each verdict everywhere.

### Replace browser-native destructive confirmations

- [ ] Replace `window.confirm` for paper and saved-project deletion with a small
  accessible confirmation dialog.
- [ ] Include the affected paper/project name, an explicit irreversible warning,
  a safe default action, and the label "Delete permanently" where applicable.
- [ ] Disable repeat submission and show in-dialog failure feedback.

Why: Native confirmation dialogs are visually disconnected from the app and
provide little context. A focused confirmation reduces accidental deletion and
handles asynchronous failures honestly.

Acceptance criteria:

- Focus is trapped/restored and Escape cancels deletion.
- The destructive action cannot be triggered twice while a request is pending.

### Standardize feedback and focus behavior

- [ ] Add a shared, unobtrusive status/announcement pattern for verdict changes,
  project saves, login transitions, processing actions, and deletions.
- [ ] Ensure every interactive control has a visible `:focus-visible` treatment
  in both themes.
- [ ] Preserve the triggering control and current view after recoverable errors.
- [ ] Use motion only to explain state changes and respect
  `prefers-reduced-motion`.

Why: Several actions currently communicate progress only by disabling a control
or changing its label. Consistent feedback makes the system feel reliable and
supports screen-reader and keyboard users.

Acceptance criteria:

- Important asynchronous outcomes are exposed through an appropriate live
  region and remain readable long enough to understand.
- A full keyboard pass never loses the visible focus indicator.

### Preserve navigation and filter context

- [ ] Extend the existing paper deep link so the active view, search, verdict
  filter, author/model filter, and dossier can be represented in the URL where
  useful.
- [ ] Make browser Back close a dossier or undo a view/filter navigation in the
  order the user experienced it.
- [ ] Restore the last non-sensitive view after a reload without storing curator
  credentials or private paper fields.

Why: Research triage is interruption-prone. Restoring context prevents users
from losing their place and makes views shareable or bookmarkable.

Acceptance criteria:

- Reloading a copied library URL restores the same public view.
- Back/Forward navigation does not produce stale selections or expose
  curator-only data after logout.

## 3. Mobile changes

### Fix the stretched compact header

- [ ] Stop the mobile content grid from distributing viewport height across its
  implicit rows; the compact navigation header should be only as tall as its
  contents.
- [ ] Keep the main content directly below the header at 320, 390, and 430 px
  widths.

Why: At 390 px the compact header currently stretches to roughly one-third of
the viewport, leaving a large blank area above the logo and delaying access to
search and the inbox.

Acceptance criteria:

- The header contains no unexplained vertical whitespace at supported mobile
  widths or on tall devices.
- The first useful content is visible without scrolling on a standard phone.

### Make the mobile view selector behave like a complete menu

- [ ] Close the view menu on Escape, outside press, and selection.
- [ ] Move focus into the menu when opened and return it to the Views trigger
  when closed.
- [ ] Keep the active view and count exposed to assistive technology.

Why: The compact navigation is the right pattern, but native `details` behavior
alone does not provide the predictable focus and dismissal model expected from
an app navigation menu.

Acceptance criteria:

- The selector is fully operable without touch and never leaves focus behind a
  closed menu.

### Optimize the dossier for thumb-driven triage

- [ ] Keep the verdict decision bar and previous/next controls reachable near
  the bottom of the full-screen mobile dossier.
- [ ] Account for device safe-area insets and the on-screen keyboard.
- [ ] Keep secondary actions such as PDF, re-read, and deletion in the existing
  More menu rather than competing with verdicts.

Why: Mobile users should be able to read and classify a sequence of papers
without repeatedly reaching to the top of a long full-screen panel.

Acceptance criteria:

- All primary triage controls have at least a 44 px touch target and remain
  usable at 200% text zoom.
- The action bar never covers dossier content or browser safe areas.

### Tune mobile paper cards with real content

- [ ] Test cards with long titles, long author lists, every processing state,
  and curator controls at 320-430 px widths.
- [ ] Keep title and verdict visible; collapse secondary metadata before adding
  horizontal scrolling or dense wrapping.
- [ ] Ensure menus and selects stay within the viewport.

Why: The empty state fits well, but real paper metadata is substantially denser.
Testing only an empty library can hide overflow and tap-target problems in the
core mobile workflow.

Acceptance criteria:

- Representative cards have no horizontal page overflow or overlapping
  controls.
- Opening a nested control never opens the dossier accidentally.

## 4. Peripheral changes

### Turn report emails into a concise triage entry point

- [ ] Match the web app's warm paper/teal visual system and canonical verdict
  labels while retaining conservative email-client-safe HTML.
- [ ] Keep title, authors, short digest, PDF/app links, and verdict actions above
  the long-form material.
- [ ] Move or shorten lower-priority content such as the full abstract so the
  message does not bury the decision controls.
- [ ] Explain that a verdict link opens a confirmation step and expires, rather
  than implying that following the link immediately changes data.

Why: The email should help users decide whether to open or classify a paper in
seconds. Its current full report is useful, but the primary actions compete with
a long reading flow and the web app's interaction model is not explained.

Acceptance criteria:

- Primary content and all verdict choices are usable in narrow mobile email
  clients without horizontal scrolling.
- The HTML and plain-text versions use the same information hierarchy and
  terminology.

### Complete the rating-confirmation journey

- [ ] Give the confirmation page the same branding, verdict colors, and action
  language as the library and email.
- [ ] Show the paper title and chosen verdict before confirmation.
- [ ] After success, offer clear routes back to the paper or current inbox; for
  expired or replayed links, explain what happened and provide a safe recovery
  path.

Why: Confirmation is now the security boundary for email actions. Treating it as
part of the product, rather than a utility page, preserves trust and makes the
extra step feel intentional.

Acceptance criteria:

- Success, expired, invalid, and already-used states are distinct and actionable.
- The flow works at 320 px, with keyboard-only input, and with screen-reader
  labels.

## Verification for every phase

- [ ] Add or update Playwright coverage for the changed desktop and mobile
  flows, including keyboard behavior and nested controls.
- [ ] Test with representative paper, author/model, project, activity, loading,
  empty, error, browse-mode, and curator-mode states.
- [ ] Run automated accessibility checks and complete a manual keyboard pass in
  light and dark themes.
- [ ] Review desktop at 1280 and 1440 px, and mobile at 320, 390, and 430 px,
  including 200% text zoom and reduced-motion mode.
