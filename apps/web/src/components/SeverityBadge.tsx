import type { FlawSeverity } from '@codementor/shared';

const STYLES: Record<FlawSeverity, string> = {
  critical: 'bg-red-950/80 text-red-300 border-red-700/70',
  high: 'bg-orange-950/80 text-orange-300 border-orange-700/70',
  medium: 'bg-amber-950/80 text-amber-300 border-amber-700/70',
  low: 'bg-slate-800/80 text-slate-300 border-slate-600/70',
};

export function SeverityBadge({ severity }: { severity: FlawSeverity }) {
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold uppercase tracking-wide border ${STYLES[severity]}`}
    >
      {severity}
    </span>
  );
}
