import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { GITHUB_URL_REGEX } from '@codementor/shared';
import { createProjectFromGithub, createProjectFromZip } from '../api';

export function Home() {
  const navigate = useNavigate();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [githubUrl, setGithubUrl] = useState('');
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!zipFile && !githubUrl.trim()) {
      setError('Enter a GitHub repository URL or upload a .zip archive.');
      return;
    }

    if (!zipFile && !GITHUB_URL_REGEX.test(githubUrl.trim())) {
      setError('Please enter a valid public URL like https://github.com/owner/repo');
      return;
    }

    setSubmitting(true);
    try {
      const res = zipFile
        ? await createProjectFromZip(zipFile)
        : await createProjectFromGithub(githubUrl.trim());
      navigate(`/p/${res.projectId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start analysis');
      setSubmitting(false);
    }
  }

  function handleFilePicked(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setError('Only .zip archives are supported.');
      return;
    }
    if (file.size > 25 * 1024 * 1024) {
      setError('Zip file must be 25 MB or smaller.');
      return;
    }
    setError(null);
    setZipFile(file);
  }

  return (
    <div className="mx-auto max-w-2xl py-12 px-4">
      <div className="text-center">
        <span className="inline-block rounded-full border border-indigo-800/70 bg-indigo-950/60 px-3 py-1 text-xs font-medium text-indigo-300">
          Static Analysis + Socratic AI Tutor
        </span>
        <h1 className="mt-4 text-3xl font-bold tracking-tight text-white sm:text-4xl">
          Learn Architecture &amp; Security From Your Own Code
        </h1>
        <p className="mt-3 text-base text-slate-400">
          Submit a Node.js repository to get an interactive architecture map, ranked real-world
          flaws, and a 3-step guided fix tutor.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="mt-8 rounded-2xl border border-slate-800 bg-slate-900/80 p-6 shadow-xl space-y-5"
      >
        {error && (
          <div className="rounded-lg border border-rose-800 bg-rose-950/60 px-4 py-3 text-sm text-rose-200">
            {error}
          </div>
        )}

        <div>
          <label
            htmlFor="github-url"
            className="block text-xs font-semibold uppercase tracking-wider text-slate-300"
          >
            Public GitHub Repository URL
          </label>
          <input
            id="github-url"
            type="url"
            value={githubUrl}
            disabled={Boolean(zipFile) || submitting}
            onChange={(e) => setGithubUrl(e.target.value)}
            placeholder="https://github.com/owner/project"
            className="mt-2 w-full rounded-xl border border-slate-700 bg-slate-950 px-4 py-3 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none disabled:opacity-50"
          />
        </div>

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-slate-800" />
          <span className="mx-3 flex-shrink text-xs uppercase tracking-wider text-slate-500">
            or upload .zip
          </span>
          <div className="flex-grow border-t border-slate-800" />
        </div>

        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            handleFilePicked(e.dataTransfer.files?.[0]);
          }}
          onClick={() => fileInputRef.current?.click()}
          className={`cursor-pointer rounded-xl border-2 border-dashed p-6 text-center transition ${
            dragActive
              ? 'border-indigo-500 bg-indigo-950/30'
              : zipFile
                ? 'border-emerald-700 bg-emerald-950/20'
                : 'border-slate-700 bg-slate-950/50 hover:border-slate-600'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(e) => handleFilePicked(e.target.files?.[0])}
          />
          {zipFile ? (
            <div className="flex items-center justify-center gap-3">
              <span className="text-sm font-medium text-emerald-300">
                {zipFile.name} ({(zipFile.size / (1024 * 1024)).toFixed(2)} MB)
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setZipFile(null);
                }}
                className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300 hover:bg-slate-700"
              >
                Remove
              </button>
            </div>
          ) : (
            <div>
              <p className="text-sm font-medium text-slate-300">
                Drop your project <span className="text-indigo-400">.zip</span> here, or click to
                browse
              </p>
              <p className="mt-1 text-xs text-slate-500">Max 25 MB</p>
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={submitting}
          className="w-full rounded-xl bg-indigo-600 py-3 text-sm font-semibold text-white shadow-lg shadow-indigo-950/50 transition hover:bg-indigo-500 disabled:opacity-50"
        >
          {submitting ? 'Submitting project...' : 'Analyze Project'}
        </button>

        <p className="text-center text-xs text-slate-500">
          JS/Node.js projects only. Your code is never executed.
        </p>
      </form>
    </div>
  );
}
