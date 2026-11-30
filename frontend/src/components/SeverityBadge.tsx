import type { Severity } from '../api';

const BADGE_CLASSES: Record<Severity, string> = {
  critical: 'bg-red-950/80 text-red-300 border-red-700/70',
  high: 'bg-orange-950/80 text-orange-300 border-orange-700/70',
  medium: 'bg-amber-950/80 text-amber-300 border-amber-700/70',
  low: 'bg-slate-800/80 text-slate-300 border-slate-600/70',
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wide ${BADGE_CLASSES[severity]}`}
    >
      {severity}
    </span>
  );
}
