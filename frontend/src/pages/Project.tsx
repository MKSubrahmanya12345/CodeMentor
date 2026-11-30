import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { getProject, type ActivityEvent } from '../api';
import { AgentFeed } from '../components/AgentFeed';

const STAGES = [
  { key: 'clone', label: 'Clone Repo' },
  { key: 'index', label: 'Index & Detect Languages' },
  { key: 'map', label: 'Cartographer Map' },
  { key: 'review', label: 'Parallel Specialist Reviews' },
  { key: 'synthesize', label: 'Deduplicate & Rank' },
  { key: 'report', label: 'Mermaid & Executive Report' },
  { key: 'ladders', label: 'Socratic Hint Ladders' },
];

const EVENT_NAMES: Array<ActivityEvent['type']> = [
  'stage',
  'agent_start',
  'agent_end',
  'tool_call',
  'tool_result',
  'finding',
];

export function Project() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [repoName, setRepoName] = useState<string>('');
  const [stage, setStage] = useState<string>('queued');
  const [progress, setProgress] = useState<number>(0);
  const [events, setEvents] = useState<ActivityEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [failedError, setFailedError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let active = true;

    getProject(id)
      .then((proj) => {
        if (!active) return;
        setLoading(false);
        setRepoName(proj.repo_name);
        setStage(proj.stage);
        setProgress(proj.progress);
        if (proj.status === 'done') {
          navigate(`/p/${id}/report`, { replace: true });
        } else if (proj.status === 'failed') {
          setFailedError(proj.error || 'Analysis failed');
        }
      })
      .catch((err) => {
        if (active) {
          setLoading(false);
          setFailedError(err instanceof Error ? err.message : 'Project not found');
        }
      });

    const es = new EventSource(`/api/projects/${id}/events`);

    const pushEvent = (evt: MessageEvent) => {
      try {
        const parsed = JSON.parse(evt.data) as ActivityEvent;
        setLoading(false);
        if (typeof parsed.stage === 'string') setStage(parsed.stage);
        if (typeof parsed.progress === 'number') setProgress(parsed.progress);
        setEvents((prev) => {
          if (parsed.id && prev.some((p) => p.id === parsed.id)) {
            return prev;
          }
          return [...prev, parsed];
        });
      } catch {
        // Ignore malformed frame
      }
    };

    for (const evType of EVENT_NAMES) {
      es.addEventListener(evType, (e) => pushEvent(e as MessageEvent));
    }

    es.addEventListener('done', () => {
      es.close();
      navigate(`/p/${id}/report`, { replace: true });
    });

    es.addEventListener('failed', (e) => {
      try {
        const parsed = JSON.parse((e as MessageEvent).data) as ActivityEvent;
        setFailedError(parsed.error || parsed.message || 'Analysis failed');
      } catch {
        setFailedError('Analysis failed');
      }
      setLoading(false);
      es.close();
    });

    return () => {
      active = false;
      es.close();
    };
  }, [id, navigate]);

  const activeStageIdx = STAGES.findIndex((s) => s.key === stage);

  return (
    <div className="mx-auto max-w-6xl py-8 px-4">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-white">
            {repoName ? `Exploring ${repoName}` : 'Exploring Repository'}
          </h1>
          <p className="mt-1 text-xs text-slate-400">
            Agents are inspecting files statically via read-only tools.
          </p>
        </div>
        <span className="font-mono text-sm font-semibold text-indigo-400">{progress}%</span>
      </div>

      {loading ? (
        <div className="grid gap-6 lg:grid-cols-12 animate-pulse">
          <div className="lg:col-span-4 h-96 rounded-2xl bg-slate-900" />
          <div className="lg:col-span-8 h-96 rounded-2xl bg-slate-900" />
        </div>
      ) : failedError ? (
        <div className="rounded-2xl border border-rose-800 bg-rose-950/40 p-6">
          <h2 className="text-lg font-semibold text-rose-200">Analysis Failed</h2>
          <p className="mt-2 text-sm text-rose-300">{failedError}</p>
          <Link
            to="/"
            className="mt-5 inline-flex items-center rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
          >
            Retry with another repository
          </Link>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-12 items-start">
          {/* Left: Stage Progress Sidebar */}
          <aside className="lg:col-span-4 rounded-2xl border border-slate-800 bg-slate-900/80 p-5 space-y-5">
            <div>
              <div className="flex justify-between text-xs text-slate-400 mb-2">
                <span>Overall Progress</span>
                <span>{progress}%</span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full rounded-full bg-indigo-500 transition-all duration-500"
                  style={{ width: `${Math.max(3, Math.min(100, progress))}%` }}
                />
              </div>
            </div>

            <ol className="space-y-2.5">
              {STAGES.map((s, idx) => {
                const done = activeStageIdx > idx || stage === 'done';
                const current = activeStageIdx === idx;
                return (
                  <li
                    key={s.key}
                    className={`flex items-center gap-3 rounded-xl border px-3.5 py-2.5 text-xs ${
                      current
                        ? 'border-indigo-500/70 bg-indigo-950/40 text-white font-semibold'
                        : done
                          ? 'border-emerald-800/50 bg-emerald-950/20 text-emerald-300'
                          : 'border-slate-800 bg-slate-950/40 text-slate-500'
                    }`}
                  >
                    <span
                      className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-bold ${
                        done
                          ? 'bg-emerald-600 text-white'
                          : current
                            ? 'bg-indigo-600 text-white animate-pulse'
                            : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {done ? '✓' : idx + 1}
                    </span>
                    <span>{s.label}</span>
                  </li>
                );
              })}
            </ol>
          </aside>

          {/* Main: Live Agent Feed */}
          <div className="lg:col-span-8">
            <AgentFeed events={events} />
          </div>
        </div>
      )}
    </div>
  );
}
