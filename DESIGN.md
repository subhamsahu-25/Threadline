# Threadline Design System — Custody Slip Ledger

## Direction

Threadline is a handover record, not a dashboard. The interface behaves like a working custody ledger: pale paper sheets, a deep ink-green rail, dotted receipt rules, serif declarations, monospaced evidence values, and stamped state labels. No floating cards, no glass panels, no decorative gradients.

Signature move: the **handover custody slip** — a numbered paper form that lists what a recipient receives, what is withheld, and the exact quote behind each line.

## Palette

| Token | Hex | Use |
| --- | --- | --- |
| canvas | #eeeade | Page ground, archival paper |
| surface | #fbf9f1 | Sheets, panels, forms |
| ink | #17251f | Primary text |
| ink-soft | #34443c | Secondary text |
| ink-muted | #55645c | Supporting copy |
| ink-faint | #65746b | Metadata, hints |
| line | #d9d5c6 | Standard rule |
| line-strong | #bdb8a5 | Emphasized rule, input border |
| brand-900 | #0e2f27 | Rail, primary actions, stamps |
| brand-800 | #123a30 | Hover |
| brand-700 | #18493b | Links on paper |
| brand-100 | #d9e7dd | Quiet fills |
| confirmed | #1f6b4f | Verified |
| inferred | #8a6418 | Inferred / attention |
| review | #a6541b | Needs review |
| critical | #a62b24 | Conflict / blocked |
| info | #295a78 | Informational |

Selection: #c7dbc8 on ink. Focus outline: 2px solid #1b5f4c.

## Typography

- Display: IBM Plex Serif (400, 600, italic), headings and declarations.
- Body: IBM Plex Sans, interface copy and controls.
- Data: JetBrains Mono, IDs, timestamps, quotes, counts, stamps.
- Body copy stays near 68ch. Display tracking never tighter than -0.025em. Headings balance; paragraphs pretty.
- Labels use monospaced uppercase at 9.5–11px with 0.08–0.14em tracking.

## Geometry

- Corners: 2px maximum on controls, sheets, badges, modals. Avatars stay circular.
- Shadows: none. Hierarchy comes from rules, spacing, and paper/rail contrast.
- Borders: 1px line rules; 2px brand rule marks page headers and active rows.
- No nested cards. Panels sit directly on canvas or inside one sheet.

## Surface Roles

- Landing (Persuade): paper ledger with a working custody slip in the hero, method rows, permission filter proof, evidence quote proof, dark green closing band.
- App shell (Operate): fixed deep ink-green rail, square project key block, rule-separated navigation, paper context strip.
- Work areas: serif page titles, ledger tables/lists, evidence quotes with a 2px ink rule, stamps instead of pill badges.
- Login: paper access slip for email/password sign-in, with a ruled registration panel and a local dev confirmation link when mail is not configured.

## Motion

One authored moment: the landing custody slip rows settle into place and the selected evidence row draws its rule. Everything else is 120–180ms opacity/border feedback. Honor prefers-reduced-motion.

## Accessibility

- Body and placeholder contrast at or above 4.5:1; large text at or above 3:1.
- Focus visible on every interactive element; dialogs trap focus and restore it.
- State never depends on color alone; stamps carry text labels.
- Tables/lists keep semantic landmarks and aria labels.

## Rules

- No gradients, glass blur, pill toggles, soft shadows, or three-card marketing rows.
- No hero-metric template or centered headline over card grid.
- Monospace is used for real values, not decoration.
- Copy stays plain and concrete; no invented metrics or testimonials.
