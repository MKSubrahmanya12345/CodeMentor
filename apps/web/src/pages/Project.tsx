import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import type { ProjectStage } from '@codementor/shared';
import { getProjectStatus } from '../api';
import { ProgressSteps } from '../components/ProgressSteps';

export function Project() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [stage, setStage] = useState<ProjectStage>('queued');
  const [progress, setProgress] = useState(0);
  const [message, setMessage] = useState('Connecting to live progress stream...');
  const [failedError, setFailedError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let closed = false;

    getProjectStatus(id)
      .then((status) => {
        if (closed) return;
        setLoading(false);
        setStage(status.stage);
        setProgress(status.progress);
        if (status.status === 'done') {
          navigate(`/p/${id}/report`, { replace: true });
        } else if (status.status === 'failed') {
          setFailedError(status.error || 'Analysis failed');
        }
      })
      .catch((err) => {
        if (!closed) {
          setLoading(false);
          setFailedError(err instanceof Error ? err.message : 'Project not found');
        }
      });

    const es = new EventSource(`/api/projects/${id}/events`);

    es.addEventListener('progress', (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent).data) as {
          stage: ProjectStage;
          progress: number;
          message: string;
        };
        setLoading(false);
        setStage(data.stage);
        setProgress(data.progress);
        setMessage(data.message);
      } catch {
        // Ignore malformed frame
      }
    });

    es.addEventListener('done', () => {
      es.close();
      navigate(`/p/${id}/report`, { replace: true });
    });

    es.addEventListener('failed', (evt) => {
      try {
        const data = JSON.parse((evt as MessageEvent).data) as { error?: string };
        setFailedError(data.error || 'Project analysis failed');
      } catch {
        setFailedError('Project analysis failed');
      }
      setLoading(false);
      es.close();
    });

    return () => {
      closed = true;
      es.close();
    };
  }, [id, navigate]);

  return (
    <div className="mx-auto max-w-3xl py-12 px-4">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-white">Analyzing Your Repository</h1>
        <p className="mt-1 text-sm text-slate-400">
          Static checks and module-level AI reviews run in an isolated sandbox without executing
          any code.
        </p>
      </div>

      {loading ? (
        <div className="animate-pulse space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
          <div className="h-4 w-1/3 rounded bg-slate-800" />
          <div className="h-2.5 w-full rounded bg-slate-800" />
          <div className="grid gap-3 sm:grid-cols-3 pt-4">
            <div className="h-20 rounded-xl bg-slate-800" />
            <div className="h-20 rounded-xl bg-slate-800" />
            <div className="h-20 rounded-xl bg-slate-800" />
          </div>
        </div>
      ) : failedError ? (
        <div className="rounded-2xl border border-rose-800 bg-rose-950/40 p-6">
          <h2 className="text-lg font-semibold text-rose-200">Analysis Failed</h2>
          <p className="mt-2 text-sm text-rose-300">{failedError}</p>
          <Link
            to="/"
            className="mt-5 inline-flex items-center rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-700"
          >
            &larr; Retry with another project
          </Link>
        </div>
      ) : (
        <ProgressSteps stage={stage} progress={progress} message={message} />
      )}
    </div>
  );
}
