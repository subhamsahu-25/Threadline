import { Check } from 'lucide-react';

const STEPS = [
  { key: 'draft', label: 'Draft' },
  { key: 'in_review', label: 'In review' },
  { key: 'approved', label: 'Approved' },
  { key: 'shared', label: 'Shared' },
  { key: 'acknowledged', label: 'Acknowledged' },
];

export default function WorkflowStepper({ status }) {
  const rejected = status === 'rejected';
  const current = rejected ? -1 : STEPS.findIndex((step) => step.key === status);
  return (
    <div className="flex items-start">
      {STEPS.map((step, index) => {
        const done = !rejected && index < current;
        const active = !rejected && index === current;
        return (
          <div key={step.key} className="flex flex-1 flex-col items-center">
            <div className="flex w-full items-center">
              <span
                className={`h-px flex-1 ${index === 0 ? 'bg-transparent' : done || active ? 'bg-brand-300' : 'bg-line'}`}
              />
              <span
                className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-[2px] border text-[9px] font-semibold ${
                  done
                    ? 'border-brand-600 bg-brand-700 text-surface'
                    : active
                      ? 'border-brand-500 bg-surface text-brand-700 outline outline-2 outline-brand-100'
                      : rejected
                        ? 'border-critical/30 bg-critical/10 text-critical'
                        : 'border-line bg-surface text-ink-faint'
                }`}
              >
                {done ? <Check className="h-3 w-3" /> : index + 1}
              </span>
              <span
                className={`h-px flex-1 ${index === STEPS.length - 1 ? 'bg-transparent' : done ? 'bg-brand-300' : 'bg-line'}`}
              />
            </div>
            <span
              className={`mt-1 text-[9.5px] font-medium ${
                active ? 'text-brand-800' : done ? 'text-ink-soft' : 'text-ink-faint'
              }`}
            >
              {step.label}
            </span>
          </div>
        );
      })}
    </div>
  );
}
