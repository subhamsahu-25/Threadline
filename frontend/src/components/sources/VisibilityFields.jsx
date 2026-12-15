import { titleCase } from '../../lib/format.js';
import { Field, Select } from '../ui.jsx';

const VISIBILITY_SCOPES = [
  { value: 'project', label: 'Public — everyone on the project' },
  { value: 'roles', label: 'Team — specific project roles' },
  { value: 'users', label: 'Restricted — specific people' },
];

export default function VisibilityFields({ visibility, onChange, members = [], compact = false }) {
  const setScope = (scope) => {
    onChange({
      scope,
      roles: scope === 'roles' ? visibility.roles || [] : [],
      users: scope === 'users' ? visibility.users || [] : [],
    });
  };
  const toggleRole = (role) => {
    const current = visibility.roles || [];
    onChange({
      ...visibility,
      roles: current.includes(role) ? current.filter((entry) => entry !== role) : [...current, role],
    });
  };
  const toggleUser = (userId) => {
    const current = visibility.users || [];
    onChange({
      ...visibility,
      users: current.includes(userId)
        ? current.filter((entry) => entry !== userId)
        : [...current, userId],
    });
  };

  return (
    <div className={compact ? '' : 'rounded-lg border border-line bg-slate-50/60 p-3.5'}>
      <Field
        label="Who can read this source?"
        hint="Visibility is evaluated for every claim and handover item at read time."
      >
        <Select value={visibility.scope || 'project'} onChange={(event) => setScope(event.target.value)}>
          {VISIBILITY_SCOPES.map((scope) => (
            <option key={scope.value} value={scope.value}>
              {scope.label}
            </option>
          ))}
        </Select>
      </Field>

      {visibility.scope === 'roles' && (
        <fieldset className="mt-3">
          <legend className="mb-1.5 text-[11px] font-semibold text-ink-soft">Allowed roles</legend>
          <div className="flex flex-wrap gap-2">
            {['lead', 'contributor', 'observer'].map((role) => (
              <label
                key={role}
                className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1.5 text-[11.5px] text-ink-soft"
              >
                <input
                  type="checkbox"
                  checked={(visibility.roles || []).includes(role)}
                  onChange={() => toggleRole(role)}
                  className="h-3.5 w-3.5 rounded border-line-strong text-brand-700 focus:ring-brand-200"
                />
                {titleCase(role)}
              </label>
            ))}
          </div>
          {(visibility.roles || []).length === 0 && (
            <p className="mt-1.5 text-[11px] text-amber-700">Choose at least one role.</p>
          )}
        </fieldset>
      )}

      {visibility.scope === 'users' && (
        <fieldset className="mt-3">
          <legend className="mb-1.5 text-[11px] font-semibold text-ink-soft">Allowed people</legend>
          <div className="grid gap-1.5 sm:grid-cols-2">
            {members.map((member) => (
              <label
                key={member.userId}
                className="flex cursor-pointer items-center gap-2 rounded-md border border-line bg-white px-2.5 py-1.5 text-[11.5px] text-ink-soft"
              >
                <input
                  type="checkbox"
                  checked={(visibility.users || []).includes(member.userId)}
                  onChange={() => toggleUser(member.userId)}
                  className="h-3.5 w-3.5 rounded border-line-strong text-brand-700 focus:ring-brand-200"
                />
                <span className="min-w-0 flex-1 truncate">{member.name || member.email}</span>
                <span className="font-mono text-[9px] uppercase text-ink-faint">{member.role}</span>
              </label>
            ))}
          </div>
          {(visibility.users || []).length === 0 && (
            <p className="mt-1.5 text-[11px] text-amber-700">Choose at least one person.</p>
          )}
        </fieldset>
      )}
    </div>
  );
}
