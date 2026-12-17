# Product

## Platform

Web

## Stack

React 18 + Vite 6 + Tailwind CSS 3 + React Router 7 frontend; Express 4 + Mongoose 9 + MongoDB backend; Express serves the JSON API, Vite builds the static SPA.

## Users

Engineering teams handing over ongoing projects: the departing owner, the incoming recipient, project leads, contributors, and read-only observers. They work under deadline pressure with mixed source permissions.

## Product Purpose

Threadline turns scattered project evidence (documents, repositories, chat exports, and person-confirmed answers) into a reviewable, permission-aware handover. Every extracted decision, task, risk, dependency, and open question keeps a verbatim quote and source citation. Nothing is shared without a human review and approval step.

## Positioning

No claim without evidence. No evidence without permission. Unlike generic AI summaries or wiki exports, Threadline validates each quote against source text, re-checks source permissions at read time, withholds restricted content as counts by reason only, and keeps a field-level audit trail.

## Operating Context

Used during team transitions and offboarding, on desktop and mobile browsers, with fresh accounts created through email/password registration and email confirmation. Sources vary in sensitivity: project-wide, role-scoped, user-scoped, or restricted. A handover moves through draft, in_review, approved, shared, and acknowledged states; source changes can mark an approved handover outdated with a diff.

## Capabilities and Constraints

- Sources: upload TXT, MD, CSV, JSON, PDF, DOCX; GitHub and Google Drive connectors; confirmation answers.
- Extraction: Gemini when configured, deterministic rules otherwise; every item needs a verbatim quote, validated exact, normalized, or failed.
- Reconstruction: supersession, same-topic conflicts, ownership gaps, stale items, readiness score, project phase, next actions.
- Clarifications: outgoing questions to the departing member, plus incoming recipient questions about items in their live shared handover boundary; leads and the departing member can answer or decline; answers become person-confirmed evidence.
- Handover workflow: recipient-specific draft, item review accept/edit/reject, submit, approve, share link, acknowledge, version history, regenerate, freshness diff.
- Access: fail-closed source and claim visibility; read-time recheck; withheld content reported as counts only; lead-only audit log; permissions enforced on the API.
- Auth: email/password registration, email verification, short-lived access tokens with rotating per-device refresh sessions.
- Constraint: the browser holds no permission logic and renders what the API returns.

## Brand Commitments

Original visual identity for Threadline. Do not copy the Kavach landing page or ship a generic AI-generated SaaS look (nested rounded cards, shadows, pill toggles, gradient text, three-card sections).

## Evidence on Hand

Repository README, docs/ARCHITECTURE.md, synthetic test fixtures, existing React screens and routes, docs/screens captures, and synthetic profile content used in tests and examples.

## Product Principles

- Show the source, not just a summary.
- Make permission boundaries legible without leaking restricted content.
- Keep humans in the approval path.
- Make the current state and next action obvious in every workflow screen.
- Prefer dense, scannable working surfaces over decorative containers.

## Accessibility & Inclusion

Keyboard reachable controls and dialogs with focus trapping and restoration; visible focus rings; semantic headings and live regions; readable contrast; reduced-motion support; responsive layouts without horizontal overflow down to 320px.
