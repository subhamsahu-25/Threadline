import { useParams } from 'react-router-dom';
import { CheckCircle2, RefreshCw, ShieldCheck } from 'lucide-react';
import { api, errorMessage } from '../lib/api.js';
import { useAsync } from '../hooks/useAsync.js';
import { useProject } from './ProjectLayout.jsx';
import { useToast } from '../context/ToastContext.jsx';
import {
  Badge,
  Button,
  Card,
  ErrorState,
  LoadingBlock,
  PageHeader,
  SectionHeading,
  Stat,
} from '../components/ui.jsx';

const ROLE_LABEL = {
  lead: 'Lead',
  contributor: 'Contributor',
  observer: 'Observer',
  incoming: 'Incoming recipient',
};

export default function TrustPage() {
  const { projectId } = useParams();
  const { project } = useProject();
  const toast = useToast();
  const { data, error, loading, reload } = useAsync(
    () => api.get(`/api/projects/${projectId}/trust`),
    [projectId],
  );
  const trust = data?.trust;
  const canRecheck = project.canContribute;

  const recheck = async () => {
    try {
      const response = await api.post(`/api/projects/${projectId}/evidence/recheck`, {});
      const recheckResult = response.recheck;
      toast.success(
        `Rechecked ${recheckResult.rechecked} quote(s); ${recheckResult.updated} updated, ${
          recheckResult.skipped
        } person-confirmed skipped.`,
      );
      await reload();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  return (
    <div>
      <PageHeader
        eyebrow={`${project.key} · Proof`}
        title="Trust and proof"
        description="Quote recheck accuracy, per-source access labels and what each role can actually read. Re-run the quote checks whenever sources change."
        actions={
          canRecheck ? (
            <Button icon={ShieldCheck} onClick={recheck}>
              Re-run quote checks
            </Button>
          ) : null
        }
      />

      {loading && !data ? (
        <LoadingBlock rows={3} />
      ) : error && !data ? (
        <ErrorState
          title="Could not load trust metrics"
          error={error}
          onRetry={() => reload().catch(() => {})}
        />
      ) : !trust ? null : (
        <div className="space-y-4">
          <div className="grid gap-2 sm:grid-cols-4">
            <Stat
              label="Quote pass rate"
              value={`${trust.quotes.passRate}%`}
              hint={`${trust.quotes.verified} of ${trust.quotes.total} citations verified`}
            />
            <Stat label="Exact matches" value={trust.quotes.exact} hint="Verbatim in source" />
            <Stat
              label="Normalized matches"
              value={trust.quotes.normalized}
              hint="Matched after whitespace cleanup"
            />
            <Stat
              label="Failed quotes"
              value={trust.quotes.failed}
              hint={trust.quotes.failed > 0 ? 'Need reviewer attention' : 'No drift detected'}
            />
          </div>

          <Card className="p-5">
            <SectionHeading
              eyebrow="Quote integrity"
              title="Canaries and rechecks"
              description={`${trust.canaries.checks} role view(s) checked; ${trust.canaries.restrictedRoles} role(s) see restricted sources. ${trust.quotes.person_confirmed} person-confirmed answer(s) are excluded from quote accuracy.`}
              action={
                <Badge tone={trust.quotes.failed === 0 ? 'green' : 'red'}>
                  {trust.quotes.failed === 0 ? 'Quotes intact' : `${trust.quotes.failed} drifted`}
                </Badge>
              }
            />
            <div className="mt-3 flex flex-wrap gap-2">
              {[
                ['Exact', trust.quotes.exact, 'green'],
                ['Normalized', trust.quotes.normalized, 'blue'],
                ['Person-confirmed', trust.quotes.person_confirmed, 'violet'],
                ['Failed', trust.quotes.failed, 'red'],
                ['Unchecked', trust.quotes.unchecked, 'slate'],
              ].map(([label, value, tone]) => (
                <Badge key={label} tone={tone}>
                  {label}: {value}
                </Badge>
              ))}
            </div>
          </Card>

          <Card className="p-5">
            <SectionHeading
              eyebrow="Source access"
              title="Public, Team and Restricted sources"
              description={`${trust.sources.total} visible source(s). Public is visible to the whole project, Team to chosen roles, Restricted to named people.`}
            />
            <div className="mt-3 grid gap-2 sm:grid-cols-4">
              <Stat label="Total" value={trust.sources.total} />
              <Stat label="Public" value={trust.sources.public} hint="Whole project" />
              <Stat label="Team" value={trust.sources.team} hint="Named roles" />
              <Stat label="Restricted" value={trust.sources.restricted} hint="Named people" />
            </div>
          </Card>

          <Card className="overflow-hidden">
            <div className="p-5 pb-3">
              <SectionHeading
                eyebrow="Role matrix"
                title="What each role can read"
                description="Computed from the same visibility rules the API enforces at read time."
              />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-[11.5px]">
                <thead className="border-y border-line bg-slate-50/70 font-mono text-[9.5px] uppercase tracking-wider text-ink-faint">
                  <tr>
                    <th className="px-5 py-2 font-medium">Role</th>
                    <th className="px-3 py-2 font-medium">Person</th>
                    <th className="px-3 py-2 font-medium">Claims</th>
                    <th className="px-3 py-2 font-medium">Sources</th>
                    <th className="px-3 py-2 font-medium">Restricted sources</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {(trust.byRole || []).map((entry) => (
                    <tr key={`${entry.role}-${entry.userId}`}>
                      <td className="px-5 py-2.5">
                        <Badge
                          tone={
                            entry.role === 'incoming'
                              ? 'green'
                              : entry.role === 'lead'
                                ? 'navy'
                                : 'slate'
                          }
                        >
                          {ROLE_LABEL[entry.role] || entry.role}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 text-ink-soft">{entry.name || '—'}</td>
                      <td className="px-3 py-2.5 font-mono text-ink-muted">{entry.claims}</td>
                      <td className="px-3 py-2.5 font-mono text-ink-muted">{entry.sources}</td>
                      <td className="px-3 py-2.5 font-mono text-ink-muted">
                        {entry.restrictedSources}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {trust.byRole?.length === 1 && (
              <p className="flex items-center gap-1.5 border-t border-line px-5 py-2.5 text-[10.5px] text-ink-muted">
                <CheckCircle2 className="h-3 w-3 text-emerald-600" aria-hidden="true" />
                Only your own role is shown; a project lead sees every role.
              </p>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
