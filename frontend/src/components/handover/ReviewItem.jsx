import { memo } from 'react';
import { BadgeCheck, CalendarClock, Check, Clock, Pencil, UserRound, X } from 'lucide-react';
import { evidenceStatus, expectsOwner, formatDate } from '../../lib/format.js';
import {
  DecisionBadge,
  SensitivityBadge,
  StateBadge,
  TypeBadge,
} from '../badges.jsx';
import { CitationList } from '../ClaimCard.jsx';
import { Badge, Card } from '../ui.jsx';

const ReviewItem = memo(function ReviewItem({
  item,
  canReview,
  canShareAnswer,
  busy,
  onDecision,
  onEdit,
  onEvidence,
  onShare,
}) {
  const edited = item.decision === 'edited';
  const current = item.statement;
  const certainty = evidenceStatus(item);
  const buttonBase =
    'inline-flex h-7 items-center gap-1 rounded-md border px-2 text-[10.5px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50';

  return (
    <Card className={`p-4 ${item.decision === 'rejected' ? 'opacity-75' : ''}`}>
      <div className="flex flex-wrap items-center gap-1.5">
        <TypeBadge type={item.type} />
        <StateBadge state={item.state} />
        <Badge tone={certainty.tone} title={certainty.title}>
          {certainty.label}
        </Badge>
        <DecisionBadge decision={item.decision} />
        {item.origin === 'person_confirmed' && (
          <Badge tone="violet" title="Answered by a named teammate instead of a document quote.">
            <BadgeCheck className="mr-0.5 inline h-3 w-3" aria-hidden="true" />
            Person-confirmed
          </Badge>
        )}
        {item.sensitivity === 'confidential' && <SensitivityBadge sensitivity="confidential" />}
        {item.redactionCount > 0 && (
          <Badge
            tone="slate"
            title="Emails, phone numbers, credentials and 12-digit IDs were replaced with a typed marker when this draft was composed."
          >
            {item.redactionCount} redacted
          </Badge>
        )}
        {edited && <Badge tone="blue">Edited</Badge>}
        {item.changedSinceReview && (
          <Badge
            tone="amber"
            title="The statement, status, owner or evidence changed after this item was reviewed. Its earlier decision was not carried over."
          >
            Changed since your review
          </Badge>
        )}
        {item.acceptedWithoutEvidence && <Badge tone="orange">No verified evidence</Badge>}
        {item.topic && (
          <span className="max-w-[180px] truncate font-mono text-[10px] text-ink-faint">
            {item.topic}
          </span>
        )}
        <span className="ml-auto font-mono text-[9.5px] uppercase tracking-wider text-ink-faint">
          #{String(item.claimId).slice(-6)}
        </span>
      </div>

      <p className="mt-2.5 text-[13px] font-medium leading-6 text-ink">{current}</p>
      {item.origin === 'person_confirmed' && (
        <p className="mt-1 flex items-center gap-1 text-[10.5px] text-violet-800">
          <BadgeCheck className="h-3 w-3" aria-hidden="true" />
          Confirmed by {item.confirmedByName || 'a teammate'}
          {item.confirmedAt ? ` · ${formatDate(item.confirmedAt)}` : ''}
        </p>
      )}

      {item.origin === 'person_confirmed' && canReview && (
        item.restrictedToRecipient ? (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50/70 px-2.5 py-1.5">
            <p className="text-[10.5px] leading-4 text-amber-900">
              The recipient cannot open this answer until it is shared with the project.
            </p>
            {canShareAnswer ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onShare(item)}
                className={`${buttonBase} border-amber-300 bg-white text-amber-900 hover:border-amber-400`}
              >
                Share with project
              </button>
            ) : (
              <span className="text-[10px] text-amber-800">A project lead must share it</span>
            )}
          </div>
        ) : (
          <p className="mt-1 text-[10.5px] text-emerald-800">Shared with the project</p>
        )
      )}

      {edited && item.originalStatement && (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-[10px] font-medium text-ink-muted">
            Original extracted wording
          </summary>
          <p className="mt-1 rounded-md border border-line bg-slate-50 px-2.5 py-2 text-[11px] leading-4 text-ink-muted">
            {item.originalStatement}
          </p>
        </details>
      )}

      {(expectsOwner(item) || item.dueAt || item.occurredAt) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-ink-muted">
          {expectsOwner(item) && (
            <span className="inline-flex items-center gap-1">
              <UserRound className="h-3 w-3 text-ink-faint" aria-hidden="true" />
              {item.ownerName || <span className="text-amber-700">No owner recorded</span>}
            </span>
          )}
          {item.dueAt && (
            <span className="inline-flex items-center gap-1">
              <CalendarClock className="h-3 w-3" aria-hidden="true" />
              Due {formatDate(item.dueAt)}
            </span>
          )}
          {item.occurredAt && (
            <span className="ml-auto font-mono text-[9.5px] text-ink-faint">
              {formatDate(item.occurredAt)}
            </span>
          )}
        </div>
      )}

      {item.resolutionNote && (
        <p className="mt-2 rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 py-1.5 text-[10.5px] leading-4 text-emerald-900">
          <span className="font-semibold">Closure note:</span> {item.resolutionNote}
          {item.resolutionByName ? ` — ${item.resolutionByName}` : ''}
        </p>
      )}

      {item.reviewerNote && (
        <p className="mt-2 rounded-md border border-line bg-slate-50 px-2.5 py-1.5 text-[10.5px] leading-4 text-ink-muted">
          <span className="font-semibold text-ink-soft">Reviewer note:</span> {item.reviewerNote}
        </p>
      )}

      {item.citations?.length > 0 && (
        <div className="mt-3 border-t border-line pt-2.5">
          <CitationList citations={item.citations} onEvidence={onEvidence} />
        </div>
      )}

      {canReview && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => onDecision(item, 'accepted')}
            className={`${buttonBase} ${
              item.decision === 'accepted'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                : 'border-line bg-white text-ink-muted hover:border-emerald-200 hover:text-emerald-800'
            }`}
          >
            <Check className="h-3 w-3" /> Accept
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onEdit(item)}
            className={`${buttonBase} ${
              item.decision === 'edited'
                ? 'border-blue-300 bg-blue-50 text-blue-800'
                : 'border-line bg-white text-ink-muted hover:border-blue-200 hover:text-blue-800'
            }`}
          >
            <Pencil className="h-3 w-3" /> Edit
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onDecision(item, 'rejected')}
            className={`${buttonBase} ${
              item.decision === 'rejected'
                ? 'border-red-300 bg-red-50 text-red-800'
                : 'border-line bg-white text-ink-muted hover:border-red-200 hover:text-red-700'
            }`}
          >
            <X className="h-3 w-3" /> Reject
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onDecision(item, 'pending')}
            className={`${buttonBase} ${
              item.decision === 'pending'
                ? 'border-amber-300 bg-amber-50 text-amber-800'
                : 'border-line bg-white text-ink-muted hover:border-amber-200 hover:text-amber-800'
            }`}
          >
            <Clock className="h-3 w-3" /> Pending
          </button>
          {busy && <span className="text-[10px] text-ink-muted">Saving…</span>}
        </div>
      )}
    </Card>
  );
});

export default ReviewItem;
