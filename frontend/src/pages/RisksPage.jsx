import { Link, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  KeyRound,
  MessageSquareText,
  RefreshCw,
  ShieldAlert,
  UserRoundX,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useAsync } from '../hooks/useAsync.js';
import { useProject } from './ProjectLayout.jsx';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  LoadingBlock,
  PageHeader,
  SectionHeading,
  Stat,
} from '../components/ui.jsx';

const GRADE_TONE = {
  Critical: 'red',
  High: 'orange',
  Moderate: 'amber',
  Low: 'green',
};

const KIND_META = {
  bus_factor: { label: 'Bus factor', icon: UserRoundX },
  single_owner: { label: 'Single owner', icon: ShieldAlert },
  unowned_secret: { label: 'Unowned secret', icon: KeyRound },
};

export default function RisksPage() {
  const { projectId } = useParams();
  const { project } = useProject();
  const { data, error, loading, reload } = useAsync(
    () => api.get(`/api/projects/${projectId}/risk-radar`),
    [projectId],
  );
  const radar = data?.radar;

  return (
    <div>
      <PageHeader
        eyebrow={`${project.key} · Knowledge at risk`}
        title="Risk radar"
        description="Areas where knowledge lives in one person, one owner or an unowned secret. Each risk comes with the question to ask next."
        actions={
          <Button
            variant="secondary"
            size="sm"
            icon={RefreshCw}
            loading={loading}
            onClick={() => reload().catch(() => {})}
          >
            Refresh
          </Button>
        }
      />

      {loading && !data ? (
        <LoadingBlock rows={3} />
      ) : error && !data ? (
        <ErrorState
          title="Could not load the risk radar"
          error={error}
          onRetry={() => reload().catch(() => {})}
        />
      ) : !radar ? (
        <EmptyState
          icon={ShieldAlert}
          title="No risk data yet"
          description="Ingest sources and claims so Threadline can rank what is at risk."
        />
      ) : (
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-4">
            <Stat label="Risk score" value={radar.score} hint="0 safest · 100 highest risk" />
            <Stat label="Grade" value={radar.grade} hint="Overall risk band" />
            <Stat
              label="Bus factor"
              value={radar.busFactor ?? '—'}
              hint={
                radar.busFactor == null
                  ? 'Needs at least 5 ingested commits'
                  : `${radar.busFactor} author(s) cover 80% of commits`
              }
            />
            <Stat label="Open risks" value={(radar.items || []).length} hint="Ranked by score" />
          </div>

          {(radar.authors || []).length > 0 && (
            <Card className="p-5">
              <SectionHeading
                eyebrow="Commit concentration"
                title="Who wrote the history"
                description="Authors ranked by ingested commits."
              />
              <div className="mt-3 space-y-1.5">
                {radar.authors.map((author) => {
                  const total = radar.authors.reduce((sum, entry) => sum + entry.count, 0);
                  const share = total > 0 ? Math.round((author.count / total) * 100) : 0;
                  return (
                    <div key={author.name} className="flex items-center gap-3">
                      <span className="w-36 truncate text-[11.5px] text-ink-soft">{author.name}</span>
                      <span className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100">
                        <span
                          className="block h-full rounded-full bg-brand-700"
                          style={{ width: `${share}%` }}
                        />
                      </span>
                      <span className="w-16 text-right font-mono text-[10.5px] text-ink-muted">
                        {author.count} · {share}%
                      </span>
                    </div>
                  );
                })}
              </div>
            </Card>
          )}

          {(radar.items || []).length === 0 ? (
            <Card className="flex items-start gap-2.5 p-4 text-[11.5px] leading-5 text-ink-muted">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" aria-hidden="true" />
              <p>No single-owner areas, bus-factor risks or unowned secrets were found.</p>
            </Card>
          ) : (
            <div className="space-y-2.5">
              {(radar.items || []).map((item) => {
                const meta = KIND_META[item.kind] || {
                  label: item.kind,
                  icon: AlertTriangle,
                };
                const Icon = meta.icon;
                return (
                  <Card key={item.id} className="p-4">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Icon className="h-3.5 w-3.5 text-amber-600" aria-hidden="true" />
                      <Badge tone={GRADE_TONE[radar.grade] || 'slate'}>{meta.label}</Badge>
                      <Badge
                        tone={item.score >= 80 ? 'red' : item.score >= 60 ? 'orange' : 'amber'}
                      >
                        score {item.score}
                      </Badge>
                      {item.ownerName && (
                        <span className="text-[10.5px] text-ink-muted">Owner: {item.ownerName}</span>
                      )}
                    </div>
                    <p className="mt-2 text-[13px] font-medium leading-6 text-ink">{item.title}</p>
                    <p className="mt-0.5 text-[11.5px] leading-4 text-ink-muted">{item.detail}</p>
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2">
                      <p className="flex items-start gap-1.5 text-[11.5px] leading-4 text-amber-900">
                        <MessageSquareText
                          className="mt-0.5 h-3.5 w-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        {item.question}
                      </p>
                      <Link
                        to={`/projects/${projectId}/questions`}
                        className="inline-flex shrink-0 items-center gap-1 text-[11px] font-semibold text-brand-700 hover:text-brand-900"
                      >
                        Ask in Questions
                        <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
