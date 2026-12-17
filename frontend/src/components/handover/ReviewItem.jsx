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
    'inline-flex h-7 items-center gap-1 rounded-[2px] border px-2 text-[10.5px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-50';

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
        <p className="mt-1 flex items-center gap-1 text-[10.5px] text-brand-700">
          <BadgeCheck className="h-3 w-3" aria-hidden="true" />
          Confirmed by {item.confirmedByName || 'a teammate'}
          {item.confirmedAt ? ` · ${formatDate(item.confirmedAt)}` : ''}
        </p>
      )}

      {item.origin === 'person_confirmed' && canReview && (
        item.restrictedToRecipient ? (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-l-2 border-l-inferred bg-inferred/10 px-2.5 py-1.5">
            <p className="text-[10.5px] leading-4 text-inferred">
              The recipient cannot open this answer until it is shared with the project.
            </p>
            {canShareAnswer ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onShare(item)}
                className={`${buttonBase} border-inferred/50 bg-surface text-inferred hover:border-inferred/50`}
              >
                Share with project
              </button>
            ) : (
              <span className="text-[10px] text-inferred">A project lead must share it</span>
            )}
          </div>
        ) : (
          <p className="mt-1 text-[10.5px] text-confirmed">Shared with the project</p>
        )
      )}

      {edited && item.originalStatement && (
        <details className="mt-1.5">
          <summary className="cursor-pointer text-[10px] font-medium text-ink-muted">
            Original extracted wording
          </summary>
          <p className="mt-1.5 border-l-2 border-l-line-strong pl-2.5 text-[11px] leading-4 text-ink-muted">
            {item.originalStatement}
          </p>
        </details>
      )}

      {(expectsOwner(item) || item.dueAt || item.occurredAt) && (
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-ink-muted">
          {expectsOwner(item) && (
            <span className="inline-flex items-center gap-1">
              <UserRound className="h-3 w-3 text-ink-faint" aria-hidden="true" />
              {item.ownerName || <span className="text-inferred">No owner recorded</span>}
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
        <p className="mt-2 border-l-2 border-l-confirmed bg-confirmed/10 px-2.5 py-1.5 text-[10.5px] leading-4 text-confirmed">
          <span className="font-semibold">Closure note:</span> {item.resolutionNote}
          {item.resolutionByName ? ` — ${item.resolutionByName}` : ''}
        </p>
      )}

      {item.reviewerNote && (
        <p className="mt-2 border-l-2 border-l-line-strong pl-2.5 text-[10.5px] leading-4 text-ink-muted">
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
                ? 'border-confirmed/50 bg-confirmed/10 text-confirmed'
                : 'border-line bg-surface text-ink-muted hover:border-confirmed/30 hover:text-confirmed'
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
                ? 'border-info/50 bg-info/10 text-info'
                : 'border-line bg-surface text-ink-muted hover:border-info/30 hover:text-info'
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
                ? 'border-critical/50 bg-critical/10 text-critical'
                : 'border-line bg-surface text-ink-muted hover:border-critical/30 hover:text-critical'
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
                ? 'border-inferred/50 bg-inferred/10 text-inferred'
                : 'border-line bg-surface text-ink-muted hover:border-inferred/30 hover:text-inferred'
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
