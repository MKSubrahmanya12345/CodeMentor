import type { ProjectStage } from '@codementor/shared';

const ORDERED_STEPS: Array<{ key: ProjectStage; label: string; desc: string }> = [
  { key: 'ingest', label: 'Ingest', desc: 'Clone or extract repository & filter JS/TS files' },
  { key: 'parse', label: 'Parse & Graph', desc: 'Babel AST analysis & module dependency cycles' },
  { key: 'tools', label: 'Static Tools', desc: 'ESLint security, Semgrep SAST & npm audit' },
  { key: 'review', label: 'AI Review', desc: 'Module-by-module architectural & security review' },
  { key: 'ladder', label: 'Hint Ladders', desc: 'Build Socratic 3-step guidance for top flaws' },
  { key: 'report', label: 'Report', desc: 'Rank findings, build Mermaid graph & summary' },
];

export function ProgressSteps({
  stage,
  progress,
  message,
}: {
  stage: ProjectStage;
  progress: number;
  message: string;
}) {
  const activeIdx =
    stage === 'queued'
      ? 0
      : stage === 'done'
        ? ORDERED_STEPS.length
        : ORDERED_STEPS.findIndex((s) => s.key === stage);

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-6 shadow-xl">
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium text-slate-200">{message || 'Starting analysis...'}</span>
        <span className="font-mono text-indigo-400">{progress}%</span>
      </div>

      <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
        <div
          className="h-full rounded-full bg-indigo-500 transition-all duration-500"
          style={{ width: `${Math.max(2, Math.min(100, progress))}%` }}
        />
      </div>

      <ol className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {ORDERED_STEPS.map((step, idx) => {
          const isCompleted = idx < activeIdx;
          const isCurrent = idx === activeIdx && stage !== 'done';

          return (
            <li
              key={step.key}
              className={`rounded-xl border p-3.5 transition ${
                isCurrent
                  ? 'border-indigo-500/70 bg-indigo-950/30'
                  : isCompleted
                    ? 'border-emerald-800/60 bg-emerald-950/20'
                    : 'border-slate-800 bg-slate-950/40 opacity-60'
              }`}
            >
              <div className="flex items-center gap-2">
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-xs font-bold ${
                    isCompleted
                      ? 'bg-emerald-600 text-white'
                      : isCurrent
                        ? 'bg-indigo-600 text-white animate-pulse'
                        : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {isCompleted ? '✓' : idx + 1}
                </span>
                <span className="text-sm font-semibold text-slate-100">{step.label}</span>
              </div>
              <p className="mt-1.5 text-xs text-slate-400">{step.desc}</p>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
