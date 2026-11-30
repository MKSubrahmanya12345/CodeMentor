import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createProject, REPO_URL_PATTERN } from '../api';

const EXAMPLE_REPOS = [
  'https://github.com/expressjs/express',
  'https://github.com/pallets/flask',
  'https://github.com/gin-gonic/gin',
];

export function Home() {
  const navigate = useNavigate();
  const [repoUrl, setRepoUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmed = repoUrl.trim();

    if (!REPO_URL_PATTERN.test(trimmed)) {
      setError('Enter a valid public https:// git repository URL (no credentials or SSH).');
      return;
    }

    setSubmitting(true);
    try {
      const { projectId } = await createProject(trimmed);
      navigate(`/p/${projectId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start analysis');
      setSubmitting(false);
    }
  }

  return (
    <div className="mx-auto max-w-2xl py-14 px-4">
      <div className="text-center">
        <span className="inline-block rounded-full border border-indigo-800/70 bg-indigo-950/60 px-3.5 py-1 text-xs font-medium text-indigo-300">
          Multi-Agent Codebase Explorer + Socratic Tutor
        </span>
        <h1 className="mt-4 text-3xl font-bold tracking-tight text-white sm:text-4xl">
          RepoMind
        </h1>
        <p className="mt-3 text-base text-slate-400">
          Paste any public Git repository URL. A team of specialist AI agents maps its
          architecture, hunts for real security &amp; design flaws, and coaches you through every
          fix.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="mt-8 rounded-2xl border border-slate-800 bg-slate-900/80 p-6 shadow-xl space-y-4"
      >
        {error && (
          <div className="rounded-lg border border-rose-800 bg-rose-950/60 px-4 py-3 text-sm text-rose-200">
            {error}
          </div>
        )}

        <div>
          <label
            htmlFor="repo-url"
            className="block text-xs font-semibold uppercase tracking-wider text-slate-300"
          >
            Public Git Repository URL
          </label>
          <input
            id="repo-url"
            type="url"
            required
            value={repoUrl}
            disabled={submitting}
            onChange={(e) => setRepoUrl(e.target.value)}
            placeholder="https://github.com/owner/repository"
            className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
          />
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-indigo-600 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-950/50 transition hover:bg-indigo-500 disabled:opacity-50"
        >
          {submitting ? 'Starting Agent Team...' : 'Analyze'}
        </button>

        <p className="text-center text-xs text-slate-400">
          Any public git repo, any language. Your code is never executed.
        </p>

        <div className="border-t border-slate-800 pt-3">
          <div className="text-[11px] uppercase tracking-wider text-slate-500 mb-2">
            Example URLs:
          </div>
          <div className="flex flex-wrap gap-2">
            {EXAMPLE_REPOS.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => setRepoUrl(example)}
                className="rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-400 hover:border-indigo-700 hover:text-indigo-300 transition"
              >
                {example}
              </button>
            ))}
          </div>
        </div>
      </form>
    </div>
  );
}
