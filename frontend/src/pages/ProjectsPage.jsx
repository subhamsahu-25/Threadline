import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  CalendarClock,
  CalendarDays,
  FolderPlus,
  Layers,
  Search,
  Users,
  Waypoints,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useWorkspace } from '../context/WorkspaceContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { api, errorMessage } from '../lib/api.js';
import { daysUntil, formatDate, formatIstIso, formatRelative } from '../lib/format.js';
import { RoleBadge } from '../components/badges.jsx';
import {
  Avatar,
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Field,
  Input,
  LoadingBlock,
  Modal,
  PageHeader,
  SearchInput,
  Select,
  Textarea,
} from '../components/ui.jsx';

const EMPTY_FORM = {
  key: '',
  name: '',
  description: '',
  startedAt: formatIstIso(new Date()).slice(0, 10),
  targetDate: '',
  outgoingName: '',
  plannedDepartureAt: '',
  context: '',
};

function ProjectRow({ project }) {
  const departure = daysUntil(project.transition?.plannedDepartureAt);
  return (
    <Link
      to={`/projects/${project.id}`}
      className="group grid gap-3 border-b border-line px-4 py-4 transition hover:bg-brand-50 sm:grid-cols-[minmax(0,1fr)_200px_150px_28px] sm:items-center sm:gap-6"
    >
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex h-6 items-center rounded-[2px] bg-brand-900 px-1.5 font-mono text-[10px] font-semibold tracking-wide text-surface">
            {project.key}
          </span>
          <h2 className="font-display text-[19px] font-semibold leading-6 tracking-[-0.015em]">
            {project.name}
          </h2>
          {project.incoming ? (
            <Badge tone="green">Incoming recipient</Badge>
          ) : (
            <RoleBadge role={project.role} />
          )}
        </div>
        <p className="mt-1 line-clamp-1 max-w-[70ch] text-[12.5px] leading-5 text-ink-muted">
          {project.description || 'No project description yet.'}
        </p>
      </div>

      <div className="text-[11.5px] leading-5">
        {project.transition?.outgoingName ? (
          <>
            <p className="flex items-center gap-1.5 font-semibold text-ink-soft">
              <CalendarClock className="h-3.5 w-3.5 text-inferred" aria-hidden="true" />
              {project.transition.outgoingName}
            </p>
            <p className="mt-0.5 flex items-center gap-2 text-ink-muted">
              {formatDate(project.transition.plannedDepartureAt)}
              {departure !== null && (
                <Badge tone={departure <= 7 ? 'red' : 'amber'}>
                  {departure >= 0 ? `T-${departure}d` : `${Math.abs(departure)}d over`}
                </Badge>
              )}
            </p>
          </>
        ) : (
          <p className="text-[11.5px] text-ink-faint">No transition scheduled</p>
        )}
      </div>

      <div>
        <div className="flex items-center gap-2">
          <div className="flex -space-x-1.5">
            {project.members.slice(0, 3).map((member) => (
              <Avatar
                key={member.userId}
                name={member.name || member.email}
                size="xs"
                className="outline outline-2 outline-surface"
              />
            ))}
          </div>
          <span className="text-[11px] text-ink-muted">
            {project.members.length} {project.members.length === 1 ? 'member' : 'members'}
          </span>
        </div>
        <span className="mt-1 inline-flex items-center gap-1 font-mono text-[9.5px] text-ink-faint">
          <CalendarDays className="h-3 w-3" aria-hidden="true" />
          {formatRelative(project.updatedAt)}
        </span>
      </div>

      <span className="hidden h-7 w-7 items-center justify-center rounded-[2px] border border-line bg-surface text-ink-faint transition group-hover:border-brand-500 group-hover:text-brand-700 sm:flex">
        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
      </span>
    </Link>
  );
}

export default function ProjectsPage() {
  const { user } = useAuth();
  const {
    projects,
    loading,
    error: projectsError,
    reloadProjects,
    upsertProject,
    setCurrentProject,
  } = useWorkspace();
  const toast = useToast();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [invites, setInvites] = useState([]);

  useEffect(() => {
    setCurrentProject(null);
  }, [setCurrentProject]);

  const filtered = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return projects;
    return projects.filter(
      (project) =>
        project.name.toLowerCase().includes(term) ||
        project.key.toLowerCase().includes(term) ||
        project.description?.toLowerCase().includes(term),
    );
  }, [projects, query]);

  const totals = useMemo(() => {
    const people = new Set();
    for (const project of projects) {
      for (const member of project.members) people.add(member.userId);
    }
    const transitions = projects.filter((project) => project.transition?.outgoingName).length;
    return { people: people.size, transitions };
  }, [projects]);

  const createProject = async (event) => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const data = await api.post('/api/projects', {
        key: form.key.trim().toUpperCase(),
        name: form.name.trim(),
        description: form.description.trim(),
        startedAt: form.startedAt || undefined,
        targetDate: form.targetDate || undefined,
        members: invites.filter((invite) => invite.email.trim()).map((invite) => ({
          email: invite.email.trim(),
          role: invite.role,
        })),
        transition: form.outgoingName
          ? {
              outgoingName: form.outgoingName.trim(),
              plannedDepartureAt: form.plannedDepartureAt || undefined,
              context: form.context.trim() || undefined,
            }
          : undefined,
      });
      upsertProject(data.project);
      setModalOpen(false);
      setForm(EMPTY_FORM);
      setInvites([]);
      toast.success(`${data.project.key} created`);
      navigate(`/projects/${data.project.id}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const updateInvite = (index, patch) => {
    setInvites((current) =>
      current.map((invite, position) => (position === index ? { ...invite, ...patch } : invite)),
    );
  };

  return (
    <div>
      <PageHeader
        eyebrow="Workspace"
        title={`Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'}, ${user?.name?.split(' ')[0] || 'there'}`}
        description="Each project turns authorized activity into an evidence-linked state of record, then into handovers that people can review and trust."
        actions={
          <Button icon={FolderPlus} onClick={() => setModalOpen(true)}>
            New project
          </Button>
        }
      >
        <div className="mt-6 grid max-w-xl grid-cols-3 gap-3">
          {[
            { label: 'Projects', value: projects.length, icon: Layers },
            { label: 'Active transitions', value: totals.transitions, icon: Waypoints },
            { label: 'People', value: totals.people, icon: Users },
          ].map((stat) => (
            <div key={stat.label} className="border-t border-line-strong pt-2.5">
              <div className="flex items-center gap-1.5 font-mono text-[9px] font-medium uppercase tracking-[0.12em] text-ink-muted">
                <stat.icon className="h-3 w-3" aria-hidden="true" />
                {stat.label}
              </div>
              <p className="mt-1 font-display text-[26px] font-semibold leading-none">{stat.value}</p>
            </div>
          ))}
        </div>
      </PageHeader>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-[13px] font-semibold text-ink-soft">
          {query ? `Results for “${query}”` : 'All projects'}
        </h2>
        <SearchInput
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search projects"
          className="w-full sm:w-64"
        />
      </div>

      {projectsError && projects.length === 0 ? (
        <ErrorState
          title="Could not load your projects"
          error={projectsError}
          onRetry={() => reloadProjects().catch(() => {})}
        />
      ) : loading ? (
        <LoadingBlock rows={2} />
      ) : filtered.length === 0 && projects.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No projects yet"
          description="Create a project and invite the people who will hand it over. Upload sources, review extracted items and share a permission-aware handover."
          action={
            <Button icon={FolderPlus} onClick={() => setModalOpen(true)}>
              Create a project
            </Button>
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No matching projects"
          description="Try a different name or project key."
          action={
            <Button variant="secondary" onClick={() => setQuery('')}>
              Clear search
            </Button>
          }
        />
      ) : (
        <div className="border border-line bg-surface">
          <div className="hidden border-b border-line bg-paper px-4 py-2 font-mono text-[9px] uppercase tracking-[0.12em] text-ink-muted sm:grid sm:grid-cols-[minmax(0,1fr)_200px_150px_28px] sm:gap-6">
            <span>Project</span>
            <span>Transition</span>
            <span>Team</span>
            <span />
          </div>
          <div className="border-t-2 border-brand-900">
            {filtered.map((project) => (
              <ProjectRow key={project.id} project={project} />
            ))}
          </div>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            className="flex w-full items-center gap-3 px-4 py-4 text-left transition hover:bg-brand-50"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-[2px] border border-line-strong text-ink-muted">
              <FolderPlus className="h-4 w-4" aria-hidden="true" />
            </span>
            <span>
              <span className="block text-[13px] font-semibold">Start a new project</span>
              <span className="block text-[11.5px] text-ink-muted">
                You become the project lead and can invite contributors and observers.
              </span>
            </span>
          </button>
        </div>
      )}

      <ol className="mt-8 border-t-2 border-brand-900">
        {[
          {
            title: '01 · Ingest',
            body: 'Upload documents or connect a repository. Each source carries its own visibility and sensitivity.',
          },
          {
            title: '02 · Reconstruct',
            body: 'The pipeline extracts decisions, tasks, risks and questions, then verifies every quote against the source text.',
          },
          {
            title: '03 · Hand over',
            body: 'Authors review items, leads approve, and recipients see only what they are authorized to read.',
          },
        ].map((step) => (
          <li key={step.title} className="grid gap-1 border-b border-line py-3.5 sm:grid-cols-[160px_minmax(0,1fr)] sm:gap-6">
            <p className="font-mono text-[10px] font-medium uppercase tracking-[0.1em] text-brand-700">
              {step.title}
            </p>
            <p className="max-w-[68ch] text-[12.5px] leading-5 text-ink-muted">{step.body}</p>
          </li>
        ))}
      </ol>

      <Modal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setError('');
        }}
        title="Create a project"
        description="You become the project lead. Invitations require an existing Threadline account."
        size="lg"
        footer={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setModalOpen(false);
                setError('');
              }}
            >
              Cancel
            </Button>
            <Button type="submit" form="create-project" loading={saving}>
              Create project
            </Button>
          </>
        }
      >
        <form id="create-project" onSubmit={createProject} className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[140px_1fr]">
            <Field label="Project key" htmlFor="project-key" required hint="Short and unique.">
              <Input
                id="project-key"
                value={form.key}
                onChange={(event) =>
                  setForm({ ...form, key: event.target.value.toUpperCase().slice(0, 16) })
                }
                placeholder="ATLAS"
                required
                pattern="[A-Za-z0-9\-]{2,16}"
              />
            </Field>
            <Field label="Project name" htmlFor="project-name" required>
              <Input
                id="project-name"
                value={form.name}
                onChange={(event) => setForm({ ...form, name: event.target.value })}
                placeholder="Billing service migration"
                required
                minLength={2}
                maxLength={120}
              />
            </Field>
          </div>

          <Field label="Description" htmlFor="project-description">
            <Textarea
              id="project-description"
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              rows={2}
              placeholder="What is this project responsible for?"
              maxLength={2000}
            />
          </Field>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Started" htmlFor="project-start">
              <Input
                id="project-start"
                type="date"
                value={form.startedAt}
                onChange={(event) => setForm({ ...form, startedAt: event.target.value })}
              />
            </Field>
            <Field label="Target date" htmlFor="project-target">
              <Input
                id="project-target"
                type="date"
                value={form.targetDate}
                onChange={(event) => setForm({ ...form, targetDate: event.target.value })}
              />
            </Field>
          </div>

          <div className="border-t border-line pt-3.5">
            <p className="mb-3 font-mono text-[10px] font-medium uppercase tracking-[0.12em] text-ink-muted">
              Handover transition (optional)
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Outgoing person" htmlFor="outgoing-name">
                <Input
                  id="outgoing-name"
                  value={form.outgoingName}
                  onChange={(event) => setForm({ ...form, outgoingName: event.target.value })}
                  placeholder="Who is leaving the project?"
                  maxLength={120}
                />
              </Field>
              <Field label="Planned departure" htmlFor="outgoing-date">
                <Input
                  id="outgoing-date"
                  type="date"
                  value={form.plannedDepartureAt}
                  onChange={(event) => setForm({ ...form, plannedDepartureAt: event.target.value })}
                />
              </Field>
            </div>
            <Field label="Transition context" htmlFor="outgoing-context" className="mt-3">
              <Textarea
                id="outgoing-context"
                value={form.context}
                onChange={(event) => setForm({ ...form, context: event.target.value })}
                rows={2}
                placeholder="Where are they going, who replaces them, what must not be lost?"
                maxLength={2000}
              />
            </Field>
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-[12px] font-semibold text-ink-soft">Invite members</p>
              <button
                type="button"
                onClick={() => setInvites([...invites, { email: '', role: 'contributor' }])}
                className="text-[11.5px] font-semibold text-brand-700 hover:text-brand-900"
              >
                + Add person
              </button>
            </div>
            {invites.length === 0 ? (
              <p className="border-l-2 border-l-line-strong pl-3 text-[11.5px] leading-5 text-ink-muted">
                You can invite people now or add them later from People &amp; settings.
              </p>
            ) : (
              <div className="space-y-2">
                {invites.map((invite, index) => (
                  <div key={index} className="flex gap-2">
                    <Input
                      type="email"
                      value={invite.email}
                      onChange={(event) => updateInvite(index, { email: event.target.value })}
                      placeholder="teammate@company.com"
                      aria-label={`Invite email ${index + 1}`}
                    />
                    <Select
                      value={invite.role}
                      onChange={(event) => updateInvite(index, { role: event.target.value })}
                      aria-label={`Invite role ${index + 1}`}
                      className="w-36"
                    >
                      <option value="contributor">Contributor</option>
                      <option value="observer">Observer</option>
                      <option value="lead">Project lead</option>
                    </Select>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="shrink-0"
                      onClick={() => setInvites(invites.filter((_, position) => position !== index))}
                      aria-label="Remove invitation"
                    >
                      Remove
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {error && (
            <p role="alert" className="border-l-2 border-l-critical bg-[#fbf1ee] px-3 py-2 text-[12px] leading-5 text-critical">
              {error}
            </p>
          )}
        </form>
      </Modal>

    </div>
  );
}
