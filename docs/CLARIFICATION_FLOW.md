# Clarification flows

Threadline has two question flows:

1. **Outgoing questions** — the outgoing team asks the recorded departing member about a gap, conflict or open question in the project record.
2. **Recipient questions** — an incoming recipient asks the project leads and the departing member about an item in the handover shared with them.

Both flows turn a named person's answer into person-confirmed evidence and feed the normal claim and handover review rules. They are described separately below.

## 1. Outgoing questions

### Missing details

`buildClarificationCandidates` offers three kinds of candidate:

| Kind | Source | Default question |
| --- | --- | --- |
| `missing_owner` | an ownership gap (open task/responsibility with no owner) | “Who owns *…* after Rohan leaves?” |
| `conflict` | two active statements on the same topic | “Which decision is current for *…*?” |
| `open_question` | a claim of type `question` that is still open | the question statement itself |

A candidate is **askable** only when the recorded departing member can read the underlying claim(s). If a restricted source holds the item, the card says so and the API refuses the request. Asking must not disclose the item's existence or content to someone who may not read it.

### Asking

1. Sign in as a lead or contributor, open the project → **Questions**.
2. The page lists candidates under **Ask the departing member**. Use **Ask this** on one card, or **Ask all open gaps (N)**.
3. `POST /api/projects/:projectId/clarifications` accepts `{ claimIds: [...] }` or `{ askForAll: true }`. A custom prompt is allowed for a single item only.
4. Duplicate open questions are skipped (`already_open`), unreadable items are skipped (`outgoing_member_lacks_access`), and every creation writes `clarification.asked` to the audit log.
5. The addressee gets a count badge next to **Questions** in the sidebar and an in-app notice.

Only the project's recorded outgoing member is offered as the addressee (`project.transition.outgoingUserId`). If no departing member is recorded, the candidate list is empty and the API returns `422 no_outgoing_member`.

### Answering

1. Sign in as the recorded outgoing member and open **Questions**.
2. Pick a suggested owner/statement chip or type an answer. Submit.
3. `POST /api/clarifications/:id/answer` checks:
   - the caller is `askedOf` and still a current contributor (`403` otherwise);
   - the question is still `open` (`409` otherwise);
   - the answer is non-empty after sanitising (`400` otherwise);
   - the caller can still read the referenced claim.
4. The answer creates, in one operation:
   - a `Source` of kind `confirmation`;
   - a `Document` whose raw text is the answer (marked `personConfirmed`);
   - an `Evidence` row with `validation: person_confirmed` and the answer as the quote;
   - a `Claim` with `origin: person_confirmed`, `state: confirmed` and the `person_confirmed` flag.

   For `missing_owner`, the referenced claim's owner is set to the named project member. For `open_question`, the original claim is marked `resolved`. For a `conflict`, the answer becomes a new decision claim.
5. The clarification becomes `answered` and the result claim id is stored on the record. Audit events: `clarification.answered` plus the relevant `claim.*` event.
6. The answer is **excluded from quote accuracy** because it is confirmed by a named person, not located in a document. It carries `validation: person_confirmed` rather than `exact`.

### Declining

The addressee may decline with an optional note. The clarification becomes `declined`, the note is redacted and stored, and the outgoing claim is flagged `clarification_declined` so the gap stays visible to the lead instead of silently disappearing.

## 2. Recipient questions

### What can be asked

An incoming recipient can ask about any **accepted or edited item in a live handover boundary** they can currently view:

- The handover must belong to them and be `shared` or `acknowledged`.
- `handoverAccess` must still allow them to view it.
- The item must be `accepted` or `edited`.
- The live claim must still exist, not be retired, and not be `superseded`.
- Every citation on the item must resolve to a source the recipient can still read, and the item must have verified evidence or an accepted-without-evidence note.

Hidden, revoked or out-of-boundary claims are rejected fail-closed with `403 outside_recipient_handover`. Only one item can be asked about per question, and `askForAll` is refused. The prompt is required and trimmed to 500 characters. Duplicate open questions by the same asker on the same claim return `409`.

### Asking

- `GET /api/projects/:projectId/clarifications/candidates` returns the recipient's visible handover items as candidates.
- `POST /api/projects/:projectId/clarifications` accepts `{ claimIds: [claimId], prompt }`.
- The clarification is stored with `kind: 'recipient_question'`, the handover and claim references, `askedBy` the recipient, and `answerers` made of the unique set of the departing member (when recorded) and every current project lead. `askedOf` is the departing member when present, otherwise the first lead.
- Every answerer is notified (`clarification.asked`) and gets the question in their list. The outgoing claim is **not mutated**.

### Answering and declining

- Leads and the departing member can answer, decline or draft an answer. Other roles and outsiders receive `403`.
- The actor must still be a current contributor and must still be able to read the referenced claim.
- Answering creates the same person-confirmed `Source`, `Document`, `Evidence` and `Claim`, with the answer as a decision claim. The original handover item and its claim stay as they were.
- The confirmation source is visible to the answering actor, all project leads, the asker, and the question's answerers.
- Declining closes the question with an optional note and does **not** flag the original handover claim.
- Both answer and decline use an atomic `open → answering` transition so simultaneous submissions produce one result. A stale `answering` row recovers on read.

## 3. Reviewing the result

A person-confirmed claim behaves like any other claim:

- it appears in claims and state views for viewers allowed to read it;
- a lead creates a handover and accepts, edits or rejects it;
- handovers show a **Person confirmed** label and quote the answer;
- approving and sharing follow the normal workflow, including the permission re-check.

## 4. Trying it locally

1. Register three accounts (lead, outgoing member, incoming recipient) and confirm their email addresses. Add the outgoing member and the recipient to a project; record the outgoing member in the project transition.
2. As the lead, upload a source, resolve conflicts or assign owners, create a handover for the recipient, accept the items, submit, approve and share.
3. As the lead or outgoing member, open **Questions** and ask about an open gap; as the outgoing member, answer with an owner. The new statement is labelled person-confirmed.
4. As the recipient, open the shared handover, ask a question about one item, then answer it as a lead or the outgoing member. The asker and leads see the person-confirmed answer without the original handover claim changing.

## 5. Verification

- `backend/tests/clarifications.test.js` covers candidate gating, ask-one and ask-all, addressee-only answer/decline, validation, person-confirmed evidence creation, owner assignment, resolved questions, and the resulting claim appearing in a reviewed handover.
- `backend/tests/recipient-questions.test.js` covers the recipient boundary, fail-closed rejection outside the shared boundary, leads and departing member as answerers, duplicate questions, no mutation of the original claim, decline behaviour, and confirmation visibility.
- `backend/tests/tier0-clarifications.test.js` and the API suites cover role boundaries and fail-closed states.
