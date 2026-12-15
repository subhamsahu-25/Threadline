import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeftRight,
  BadgeCheck,
  CalendarClock,
  Database,
  FileSignature,
  FolderKanban,
  LayoutDashboard,
  ListChecks,
  Loader2,
  LogOut,
  MessageSquareText,
  MonitorSmartphone,
  MoreHorizontal,
  ScrollText,
  ShieldAlert,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { useWorkspace } from '../context/WorkspaceContext.jsx';
import { api, errorMessage } from '../lib/api.js';
import { daysUntil, formatDateTime } from '../lib/format.js';
import { ROLE_LABELS } from '../lib/constants.js';
import NotificationBell, { NotificationsProvider } from './NotificationBell.jsx';
import { Avatar, Badge, Button, Modal, useDialogFocus } from './ui.jsx';

export function BrandMark({ className = 'h-9 w-9' }) {
  return (
    <span
      className={`inline-flex items-center justify-center rounded-xl bg-brand-900 text-white shadow-sm ${className}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 24 24" fill="none" className="h-5 w-5">
        <path
          d="M5.5 5.5h6.2a4.1 4.1 0 1 1 0 8.2H8.7a4.1 4.1 0 1 0 0 8.2h9.8"
          stroke="currentColor"
          strokeWidth="1.7"
          strokeLinecap="round"
        />
        <circle cx="5.5" cy="5.5" r="1.7" fill="currentColor" />
        <circle cx="18.5" cy="21.9" r="1.4" fill="currentColor" opacity="0.6" />
      </svg>
    </span>
  );
}

const PROJECT_NAV = [
  { to: '', label: 'Overview', icon: LayoutDashboard, end: true },
  { to: 'sources', label: 'Sources', icon: Database },
  { to: 'claims', label: 'Claims', icon: ListChecks },
  { to: 'questions', label: 'Questions', icon: MessageSquareText },
  { to: 'risks', label: 'Risks', icon: ShieldAlert },
  { to: 'trust', label: 'Trust', icon: BadgeCheck },
  { to: 'handovers', label: 'Handovers', icon: FileSignature },
  { to: 'audit', label: 'Audit log', icon: ScrollText, leadOnly: true },
  { to: 'people', label: 'People', icon: Users },
];

const MOBILE_NAV = PROJECT_NAV.filter((item) =>
  ['', 'sources', 'claims', 'handovers'].includes(item.to),
);

function NavItem({ item, projectId, onNavigate, count = 0 }) {
  const target = item.to ? `/projects/${projectId}/${item.to}` : `/projects/${projectId}`;
  return (
    <NavLink
      to={target}
      end={item.end}
      onClick={onNavigate}
      className={({ isActive }) =>
        `group flex h-9 items-center gap-2.5 rounded-lg px-3 text-[13px] font-medium transition ${
          isActive
            ? 'bg-brand-50 text-brand-900 ring-1 ring-inset ring-brand-100'
            : 'text-ink-muted hover:bg-slate-50 hover:text-ink'
        }`
      }
    >
      {({ isActive }) => (
        <>
          <item.icon
            className={`h-4 w-4 ${isActive ? 'text-brand-700' : 'text-ink-faint group-hover:text-ink-muted'}`}
            aria-hidden="true"
          />
          <span className="flex-1">{item.label}</span>
          {count > 0 ? (
            <span
              className="rounded-full bg-amber-100 px-1.5 py-0.5 font-mono text-[9.5px] font-semibold text-amber-800"
              aria-label={`${count} open questions for you`}
            >
              {count}
            </span>
          ) : (
            isActive && <span className="h-1.5 w-1.5 rounded-full bg-brand-600" aria-hidden="true" />
          )}
        </>
      )}
    </NavLink>
  );
}

function ProjectSwitcher({ project, projects, onChange }) {
  return (
    <div className="rounded-card border border-line bg-white p-3 shadow-sm">
      <div className="flex items-center gap-2">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-brand-900 font-mono text-[10px] font-semibold text-white">
          {project.key?.slice(0, 4)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12.5px] font-semibold leading-4">{project.name}</p>
          <p className="text-[10.5px] text-ink-muted">
            {project.incoming ? 'Incoming recipient' : ROLE_LABELS[project.role] || 'Member'}
          </p>
        </div>
      </div>
      {projects.length > 1 && (
        <label className="mt-2.5 block">
          <span className="sr-only">Switch project</span>
          <select
            value={project.id}
            onChange={(event) => onChange(event.target.value)}
            className="h-8 w-full cursor-pointer rounded-md border border-line bg-slate-50 px-2 text-[11.5px] font-medium text-ink-soft focus:border-brand-500 focus:outline-none"
          >
            {projects.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.key} · {entry.name}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

function Sidebar({ project, projects, user, logout, onNavigate, onDevices }) {
  const navigate = useNavigate();
  const isLead = project?.role === 'lead';
  const [openQuestions, setOpenQuestions] = useState(0);

  useEffect(() => {
    let active = true;
    if (!project || !user?.id) {
      setOpenQuestions(0);
      return undefined;
    }
    api
      .get('/api/clarifications?status=open')
      .then((response) => {
        if (!active) return;
        const count = (response.clarifications || []).filter(
          (entry) =>
            String(entry.projectId) === String(project.id) &&
            String(entry.askedOf) === String(user.id),
        ).length;
        setOpenQuestions(count);
      })
      .catch(() => {
        if (active) setOpenQuestions(0);
      });
    return () => {
      active = false;
    };
  }, [project?.id, user?.id]);

  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-line bg-white/95 backdrop-blur lg:flex">
      <div className="flex h-16 items-center gap-3 px-5">
        <Link to="/app" className="flex items-center gap-3" aria-label="Threadline home">
          <BrandMark />
          <span>
            <span className="block font-display text-[16px] font-semibold leading-5 tracking-tight">
              Threadline
            </span>
            <span className="block text-[10px] font-medium uppercase tracking-[0.14em] text-ink-muted">
              Knowledge handover
            </span>
          </span>
        </Link>
      </div>

      <div className="flex-1 overflow-y-auto px-3 pb-4">
        <Link
          to="/app"
          onClick={onNavigate}
          className="mb-3 flex h-8 items-center gap-2 rounded-lg px-3 text-[12.5px] font-medium text-ink-muted transition hover:bg-slate-50 hover:text-ink"
        >
          <FolderKanban className="h-3.5 w-3.5" aria-hidden="true" />
          All projects
          <span className="ml-auto font-mono text-[10px] text-ink-faint">{projects.length}</span>
        </Link>

        {project ? (
          <>
            <ProjectSwitcher
              project={project}
              projects={projects}
              onChange={(id) => {
                navigate(`/projects/${id}`);
                onNavigate?.();
              }}
            />
            <nav className="mt-4" aria-label="Project sections">
              <p className="eyebrow px-3 pb-1.5">{project.key} workspace</p>
              <div className="space-y-0.5">
                {PROJECT_NAV.filter(
                  (item) =>
                    (!item.leadOnly || isLead) &&
                    (!project.incoming || ['sources', 'handovers'].includes(item.to)),
                ).map((item) => (
                  <NavItem
                    key={item.label}
                    item={item}
                    projectId={project.id}
                    onNavigate={onNavigate}
                    count={item.to === 'questions' ? openQuestions : 0}
                  />
                ))}
              </div>
            </nav>

            <div className="mt-5 rounded-lg border border-line bg-slate-50/70 p-3">
              <p className="flex items-center gap-1.5 text-[11px] font-semibold text-ink-soft">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
                Fail-closed access
              </p>
              <p className="mt-1 text-[10.5px] leading-4 text-ink-muted">
                Evidence and handover items are filtered per person at read time.
              </p>
            </div>
          </>
        ) : (
          <nav aria-label="Workspace">
            <p className="eyebrow px-3 pb-1.5">Your workspace</p>
            <NavLink
              to="/app"
              end
              onClick={onNavigate}
              className={({ isActive }) =>
                `flex h-9 items-center gap-2.5 rounded-lg px-3 text-[13px] font-medium ${
                  isActive ? 'bg-brand-50 text-brand-900' : 'text-ink-muted hover:bg-slate-50'
                }`
              }
            >
              <FolderKanban className="h-4 w-4" aria-hidden="true" />
              Projects
            </NavLink>
            {projects.length > 0 && (
              <div className="mt-4">
                <p className="eyebrow px-3 pb-1.5">Recent</p>
                <div className="space-y-0.5">
                  {projects.slice(0, 5).map((entry) => (
                    <Link
                      key={entry.id}
                      to={`/projects/${entry.id}`}
                      onClick={onNavigate}
                      className="flex items-center gap-2 rounded-lg px-3 py-2 text-[12px] text-ink-muted transition hover:bg-slate-50 hover:text-ink"
                    >
                      <span className="font-mono text-[9.5px] font-semibold text-brand-700">
                        {entry.key}
                      </span>
                      <span className="truncate">{entry.name}</span>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </nav>
        )}
      </div>

      <div className="border-t border-line p-3">
        <div className="flex items-center gap-2.5 rounded-lg px-1 py-1">
          <Avatar name={user?.name} size="sm" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[12px] font-semibold leading-4">{user?.name}</p>
            <p className="truncate text-[10.5px] text-ink-muted">{user?.email}</p>
          </div>
          <button
            type="button"
            onClick={onDevices}
            className="rounded-md p-1.5 text-ink-faint transition hover:bg-slate-100 hover:text-ink"
            aria-label="Your devices"
            title="Your devices"
          >
            <MonitorSmartphone className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={logout}
            className="rounded-md p-1.5 text-ink-faint transition hover:bg-slate-100 hover:text-ink"
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </aside>
  );
}

function MobileMoreSheet({ open, onClose, project, logout, isLead, onDevices }) {
  const navigate = useNavigate();
  const sheetRef = useRef(null);
  useDialogFocus(open, sheetRef);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  const go = (path) => {
    onClose();
    navigate(path);
  };
  return (
    <div className="fixed inset-0 z-[65] lg:hidden">
      <div className="absolute inset-0 bg-[#081422]/50" onClick={onClose} aria-hidden="true" />
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-label="Workspace menu"
        tabIndex={-1}
        className="absolute inset-x-0 bottom-0 animate-fade-up rounded-t-2xl border-t border-line bg-white p-4 pb-8 shadow-lift outline-none"
      >
        <div className="mb-3 flex items-center justify-between">
          <div>
            <p className="font-display text-[15px] font-semibold">{project ? project.key : 'Threadline'}</p>
            <p className="text-[11.5px] text-ink-muted">{project ? project.name : 'Workspace menu'}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-2 text-ink-muted hover:bg-slate-100"
            aria-label="Close menu"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="space-y-1">
          {project && isLead && (
            <button
              type="button"
              onClick={() => go(`/projects/${project.id}/audit`)}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium text-ink-soft hover:bg-slate-50"
            >
              <ScrollText className="h-4 w-4 text-ink-muted" /> Audit log
            </button>
          )}
          {project && (
            <button
              type="button"
              onClick={() => go(`/projects/${project.id}/questions`)}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium text-ink-soft hover:bg-slate-50"
            >
              <MessageSquareText className="h-4 w-4 text-ink-muted" /> Questions
            </button>
          )}
          {project && (
            <button
              type="button"
              onClick={() => go(`/projects/${project.id}/people`)}
              className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium text-ink-soft hover:bg-slate-50"
            >
              <Users className="h-4 w-4 text-ink-muted" /> People & settings
            </button>
          )}
          <button
            type="button"
            onClick={() => go('/app')}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium text-ink-soft hover:bg-slate-50"
          >
            <ArrowLeftRight className="h-4 w-4 text-ink-muted" /> Switch project
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onDevices();
            }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium text-ink-soft hover:bg-slate-50"
          >
            <MonitorSmartphone className="h-4 w-4 text-ink-muted" /> Your devices
          </button>
          <button
            type="button"
            onClick={logout}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-[13px] font-medium text-red-600 hover:bg-red-50"
          >
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </div>
    </div>
  );
}

function DevicesDialog({ open, onClose }) {
  const toast = useToast();
  const [sessions, setSessions] = useState(null);
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    if (!open) return undefined;
    let active = true;
    setSessions(null);
    api
      .get('/api/auth/sessions')
      .then((data) => {
        if (active) setSessions(data.sessions || []);
      })
      .catch((err) => {
        if (!active) return;
        setSessions([]);
        toast.error(errorMessage(err));
      });
    return () => {
      active = false;
    };
  }, [open, toast]);

  const revoke = async (id) => {
    setBusy(id);
    try {
      await api.del(`/api/auth/sessions/${id}`);
      setSessions((current) => (current || []).filter((session) => session.id !== id));
      toast.success('That device has been signed out.');
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Your devices"
      description="Every browser signed in to your account. Sign out any device you do not recognise."
      size="sm"
    >
      {sessions === null ? (
        <p className="flex items-center gap-2 text-[12px] text-ink-muted">
          <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> Loading sessions…
        </p>
      ) : sessions.length === 0 ? (
        <p className="text-[12px] text-ink-muted">No active sessions were found.</p>
      ) : (
        <ul className="space-y-2">
          {sessions.map((session) => (
            <li
              key={session.id}
              className="flex items-start justify-between gap-3 rounded-lg border border-line px-3 py-2.5"
            >
              <div className="min-w-0">
                <p className="truncate text-[12px] font-semibold text-ink">
                  {session.userAgent}
                  {session.current && (
                    <span className="ml-2 rounded bg-brand-50 px-1.5 py-0.5 text-[9.5px] font-semibold uppercase tracking-wide text-brand-700">
                      This device
                    </span>
                  )}
                </p>
                <p className="text-[10.5px] leading-4 text-ink-muted">
                  Last seen {formatDateTime(session.lastSeenAt)}
                  {session.ip ? ` · ${session.ip}` : ''}
                </p>
              </div>
              {!session.current && (
                <Button
                  variant="ghost"
                  size="sm"
                  loading={busy === session.id}
                  onClick={() => revoke(session.id)}
                >
                  Sign out
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

export default function AppShell() {
  const { user, logout } = useAuth();
  const { projects, currentProject } = useWorkspace();
  const [moreOpen, setMoreOpen] = useState(false);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const location = useLocation();
  const projectMatch = location.pathname.match(/^\/projects\/([^/]+)/);
  const routeProject = projectMatch
    ? projects.find((entry) => entry.id === projectMatch[1]) || currentProject
    : null;
  const project = routeProject;
  const isLead = project?.role === 'lead';
  const routeProjectId = project?.id || projectMatch?.[1] || null;
  const inProject = Boolean(routeProjectId);

  const departure = project?.transition?.plannedDepartureAt
    ? daysUntil(project.transition.plannedDepartureAt)
    : null;

  return (
    <NotificationsProvider>
      <div className="min-h-screen">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-white focus:px-4 focus:py-2 focus:text-sm focus:shadow-lift"
        >
          Skip to content
        </a>

        <Sidebar
          project={project}
          projects={projects}
          user={user}
          logout={logout}
          onDevices={() => setDevicesOpen(true)}
          onNavigate={() => setMoreOpen(false)}
        />

        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-line bg-canvas/90 px-4 backdrop-blur lg:hidden">
          <Link to="/app" className="flex min-w-0 items-center gap-2.5">
            <BrandMark className="h-8 w-8 rounded-lg" />
            <span className="font-display text-[15px] font-semibold leading-4">Threadline</span>
            {project && <Badge tone="navy">{project.key}</Badge>}
          </Link>
          <div className="flex items-center gap-1.5">
            {!project?.incoming && departure !== null && departure >= 0 && (
              <Badge tone="amber" title="Days until the planned departure">
                T-{departure}d
              </Badge>
            )}
            <NotificationBell />
            <Avatar name={user?.name} size="sm" />
          </div>
        </header>

        <div
          role="region"
          aria-label="Project context"
          className="hidden h-14 items-center justify-between border-b border-line bg-canvas/80 px-8 backdrop-blur lg:sticky lg:top-0 lg:z-30 lg:flex lg:pl-72"
        >
          <div className="flex min-w-0 items-center gap-2 text-[12px]">
            <Link to="/app" className="font-medium text-ink-muted transition hover:text-ink">
              Projects
            </Link>
            {project && (
              <>
                <span className="text-line-strong">/</span>
                <Link
                  to={project.incoming ? `/projects/${project.id}/handovers` : `/projects/${project.id}`}
                  className="max-w-[320px] truncate font-medium text-ink-muted transition hover:text-ink"
                >
                  {project.name}
                </Link>
                <span className="text-line-strong">/</span>
                <span className="font-medium text-ink">
                  {PROJECT_NAV.find((item) =>
                    item.to
                      ? location.pathname.includes(`/${item.to}`)
                      : location.pathname === `/projects/${project.id}`,
                  )?.label || 'Handover'}
                </span>
              </>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-3">
            <NotificationBell />
            {!project?.incoming && departure !== null && (
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 font-mono text-[10.5px] font-medium text-amber-800">
                <CalendarClock className="h-3 w-3 shrink-0" aria-hidden="true" />
                {departure >= 0 ? `Handover due in ${departure}d` : `Handover ${Math.abs(departure)}d overdue`}
              </span>
            )}
            <span className="hidden items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-white px-2.5 py-1 font-mono text-[10.5px] text-ink-muted xl:inline-flex">
              <ShieldCheck className="h-3 w-3 shrink-0 text-emerald-600" aria-hidden="true" />
              Permission-aware
            </span>
            <div className="flex shrink-0 items-center gap-2 border-l border-line pl-3">
              <Avatar name={user?.name} size="sm" />
              <span className="whitespace-nowrap px-1.5 py-1 leading-tight">
                <span className="block text-[11.5px] font-semibold">{user?.name}</span>
                <span className="block text-[10px] text-ink-muted">
                  {project
                    ? project.incoming
                      ? 'Incoming recipient'
                      : ROLE_LABELS[project.role]
                    : 'Workspace member'}
                </span>
              </span>
            </div>
          </div>
        </div>

        <main id="main" className="lg:pl-64">
          <div
            className={`mx-auto w-full max-w-[1440px] px-4 pt-5 sm:px-6 lg:px-8 lg:pt-7 ${
              inProject ? 'pb-28 lg:pb-14' : 'pb-12'
            }`}
          >
            <Outlet />
          </div>
        </main>

        {inProject && (
          <nav
            className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
            aria-label="Project sections"
          >
            <div
              className={`mx-auto grid max-w-lg ${project?.incoming ? 'grid-cols-3' : 'grid-cols-5'}`}
            >
              {(project?.incoming
                ? MOBILE_NAV.filter((item) => ['sources', 'handovers'].includes(item.to))
                : MOBILE_NAV
              ).map((item) => {
                const target = item.to
                  ? `/projects/${routeProjectId}/${item.to}`
                  : `/projects/${routeProjectId}`;
                return (
                  <NavLink
                    key={item.label}
                    to={target}
                    end={item.end}
                    className={({ isActive }) =>
                      `flex flex-col items-center gap-1 py-2 text-[9.5px] font-semibold ${
                        isActive ? 'text-brand-800' : 'text-ink-muted'
                      }`
                    }
                  >
                    {({ isActive }) => (
                      <>
                        <span
                          className={`flex h-7 w-9 items-center justify-center rounded-lg ${
                            isActive ? 'bg-brand-50' : ''
                          }`}
                        >
                          <item.icon className="h-4 w-4" aria-hidden="true" />
                        </span>
                        {item.label === 'Handovers' ? 'Handover' : item.label}
                      </>
                    )}
                  </NavLink>
                );
              })}
              <button
                type="button"
                onClick={() => setMoreOpen(true)}
                className="flex flex-col items-center gap-1 py-2 text-[9.5px] font-semibold text-ink-muted"
              >
                <span className="flex h-7 w-9 items-center justify-center rounded-lg">
                  <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                </span>
                More
              </button>
            </div>
          </nav>
        )}

        <MobileMoreSheet
          open={moreOpen}
          onClose={() => setMoreOpen(false)}
          project={project}
          logout={logout}
          isLead={isLead}
          onDevices={() => setDevicesOpen(true)}
        />

        <DevicesDialog open={devicesOpen} onClose={() => setDevicesOpen(false)} />
      </div>
    </NotificationsProvider>
  );
}
