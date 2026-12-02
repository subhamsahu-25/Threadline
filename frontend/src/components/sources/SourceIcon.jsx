import { Github, HardDrive, UploadCloud } from 'lucide-react';

export default function SourceIcon({ kind }) {
  const Icon = kind === 'github' ? Github : kind === 'drive' ? HardDrive : UploadCloud;
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-slate-50 text-ink-soft">
      <Icon className="h-4 w-4" aria-hidden="true" />
    </span>
  );
}
