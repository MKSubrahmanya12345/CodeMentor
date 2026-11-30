import { useEffect, useRef } from 'react';
import type { ActivityEvent } from '../api';

const AGENT_CHIP_STYLES: Record<string, string> = {
  Cartographer: 'bg-sky-950/90 text-sky-300 border-sky-700/70',
  SecurityAuditor: 'bg-rose-950/90 text-rose-300 border-rose-700/70',
  PerformanceScalabilityReviewer: 'bg-amber-950/90 text-amber-300 border-amber-700/70',
  DatabaseReviewer: 'bg-emerald-950/90 text-emerald-300 border-emerald-700/70',
  ReliabilityReviewer: 'bg-purple-950/90 text-purple-300 border-purple-700/70',
  ArchitectureReviewer: 'bg-cyan-950/90 text-cyan-300 border-cyan-700/70',
  Synthesizer: 'bg-indigo-950/90 text-indigo-300 border-indigo-700/70',
  ReportWriter: 'bg-teal-950/90 text-teal-300 border-teal-700/70',
  Tutor: 'bg-fuchsia-950/90 text-fuchsia-300 border-fuchsia-700/70',
  pipeline: 'bg-slate-800 text-slate-300 border-slate-700',
};

function rowTextClass(type: ActivityEvent['type']): string {
  switch (type) {
    case 'finding':
      return 'text-amber-200 font-medium';
    case 'tool_call':
      return 'text-indigo-300 font-mono';
    case 'tool_result':
      return 'text-slate-400 font-mono';
    case 'agent_start':
      return 'text-emerald-300 font-medium';
    case 'agent_end':
      return 'text-slate-300';
    case 'stage':
      return 'text-sky-200 font-semibold';
    case 'failed':
      return 'text-rose-300 font-semibold';
    default:
      return 'text-slate-200';
  }
}

export function AgentFeed({ events }: { events: ActivityEvent[] }) {
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [events.length]);

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/80 flex flex-col h-[560px] shadow-xl">
      <div className="border-b border-slate-800 px-5 py-3.5 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 animate-pulse" />
          <h2 className="text-sm font-semibold text-slate-100">Live Multi-Agent Activity Stream</h2>
        </div>
        <span className="font-mono text-xs text-slate-500">{events.length} events</span>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-2 text-xs">
        {events.length === 0 ? (
          <div className="text-slate-500 py-8 text-center">
            Waiting for agents to begin exploring repository...
          </div>
        ) : (
          events.map((ev, idx) => {
            const agentLabel = ev.agent || 'system';
            const chipClass =
              AGENT_CHIP_STYLES[agentLabel] ||
              'bg-slate-800/90 text-slate-300 border-slate-700';

            return (
              <div
                key={ev.id ?? `${ev.type}-${idx}`}
                className={`flex items-start gap-2.5 rounded-lg px-3 py-2 ${
                  ev.type === 'finding'
                    ? 'bg-amber-950/25 border border-amber-800/40'
                    : ev.type === 'stage'
                      ? 'bg-sky-950/20 border border-sky-900/40'
                      : 'bg-slate-950/50'
                }`}
              >
                <span
                  className={`shrink-0 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${chipClass}`}
                >
                  {agentLabel}
                </span>
                <span className="shrink-0 uppercase tracking-wider text-[10px] text-slate-500 pt-0.5 w-20">
                  {ev.type.replace('_', ' ')}
                </span>
                <span className={`break-words leading-relaxed ${rowTextClass(ev.type)}`}>
                  {ev.message}
                </span>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
