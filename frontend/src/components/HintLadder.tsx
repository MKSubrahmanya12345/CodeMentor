import { useState } from 'react';
import Editor from '@monaco-editor/react';
import {
  advanceFindingLevel,
  mapFileToMonacoLanguage,
  submitCheckAnswer,
  submitCodeAttempt,
  type AttemptItem,
  type Finding,
  type FixProgress,
  type Verdict,
  type VisibleLadder,
} from '../api';

const VERDICT_META: Record<Verdict, { label: string; cls: string }> = {
  correct: {
    label: 'Correct',
    cls: 'bg-emerald-950/80 text-emerald-300 border-emerald-700/70',
  },
  partial: {
    label: 'Partial',
    cls: 'bg-amber-950/80 text-amber-300 border-amber-700/70',
  },
  incorrect: {
    label: 'Needs Work',
    cls: 'bg-rose-950/80 text-rose-300 border-rose-700/70',
  },
};

export function HintLadder({
  finding,
  progress,
  ladder,
  attempts,
  onChange,
}: {
  finding: Finding;
  progress: FixProgress;
  ladder: VisibleLadder;
  attempts: AttemptItem[];
  onChange: (next: {
    progress: FixProgress;
    ladder: VisibleLadder;
    attempt?: AttemptItem;
  }) => void;
}) {
  const editorLanguage = mapFileToMonacoLanguage(finding.file);

  const [answer, setAnswer] = useState('');
  const [code, setCode] = useState(finding.snippet || '');
  const [busyAdvance, setBusyAdvance] = useState(false);
  const [busyCheck, setBusyCheck] = useState(false);
  const [busyCode, setBusyCode] = useState(false);
  const [latestAttempt, setLatestAttempt] = useState<AttemptItem | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  async function handleAdvance() {
    setErrMsg(null);
    setBusyAdvance(true);
    try {
      const res = await advanceFindingLevel(finding.id);
      onChange({ progress: res.progress, ladder: res.ladder });
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to unlock Level 2');
    } finally {
      setBusyAdvance(false);
    }
  }

  async function handleCheckSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!answer.trim()) return;
    setErrMsg(null);
    setBusyCheck(true);
    try {
      const res = await submitCheckAnswer(finding.id, answer.trim());
      setLatestAttempt(res.attempt);
      onChange({
        progress: res.progress,
        ladder: res.ladder,
        attempt: res.attempt,
      });
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to grade answer');
    } finally {
      setBusyCheck(false);
    }
  }

  async function handleCodeSubmit() {
    if (!code.trim()) return;
    setErrMsg(null);
    setBusyCode(true);
    try {
      const res = await submitCodeAttempt(finding.id, code);
      setLatestAttempt(res.attempt);
      onChange({
        progress: res.progress,
        ladder: res.ladder,
        attempt: res.attempt,
      });
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'Failed to review code attempt');
    } finally {
      setBusyCode(false);
    }
  }

  return (
    <div className="space-y-6">
      {errMsg && (
        <div className="rounded-xl border border-rose-800 bg-rose-950/60 px-4 py-3 text-sm text-rose-200">
          {errMsg}
        </div>
      )}

      {/* Level 1: Concept + Check Question */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
        <span className="rounded-md border border-indigo-800 bg-indigo-950 px-2.5 py-0.5 text-xs font-semibold text-indigo-300">
          Level 1 &middot; Concept
        </span>
        <p className="mt-3 text-sm leading-relaxed text-slate-200">{ladder.l1_concept}</p>

        <form onSubmit={handleCheckSubmit} className="mt-4 border-t border-slate-800 pt-4">
          <label className="block text-xs font-semibold uppercase tracking-wide text-indigo-300">
            Check Question
          </label>
          <p className="mt-1 text-sm text-slate-200">{ladder.check_question}</p>
          <textarea
            rows={3}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            placeholder="Explain in 1-3 sentences..."
            className="mt-2.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <button
              type="submit"
              disabled={busyCheck || !answer.trim()}
              className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
            >
              {busyCheck ? 'Grading...' : 'Submit answer'}
            </button>

            {progress.current_level < 2 && !ladder.l2_approach && (
              <button
                type="button"
                onClick={handleAdvance}
                disabled={busyAdvance}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                {busyAdvance ? 'Unlocking...' : 'I need more help'}
              </button>
            )}
          </div>
        </form>
      </section>

      {/* Level 2: Strategy */}
      {ladder.l2_approach && (
        <section className="rounded-xl border border-indigo-900/60 bg-slate-900/75 p-5">
          <span className="rounded-md border border-indigo-800 bg-indigo-950 px-2.5 py-0.5 text-xs font-semibold text-indigo-300">
            Level 2 &middot; Fix Approach
          </span>
          <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-slate-200">
            {ladder.l2_approach}
          </p>
        </section>
      )}

      {/* Monaco Fix Editor */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">
              Attempt Your Fix ({editorLanguage})
            </h3>
            <p className="text-xs text-slate-400">
              Edit the snippet and submit for Socratic FixReviewer feedback.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCodeSubmit}
            disabled={busyCode || !code.trim()}
            className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
          >
            {busyCode ? 'Reviewing...' : 'Submit my fix'}
          </button>
        </div>

        <div className="overflow-hidden rounded-lg border border-slate-800">
          <Editor
            height="260px"
            language={editorLanguage}
            theme="vs-dark"
            value={code}
            onChange={(v) => setCode(v ?? '')}
            options={{
              minimap: { enabled: false },
              fontSize: 13,
              scrollBeyondLastLine: false,
              wordWrap: 'on',
              automaticLayout: true,
            }}
          />
        </div>

        {latestAttempt && (
          <div className="mt-4 rounded-lg border border-slate-700 bg-slate-950 p-4">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${VERDICT_META[latestAttempt.verdict].cls}`}
              >
                {VERDICT_META[latestAttempt.verdict].label}
              </span>
              <span className="text-xs text-slate-400">
                {latestAttempt.kind === 'code' ? 'FixReviewer' : 'CheckGrader'}
              </span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-slate-200">{latestAttempt.feedback}</p>
          </div>
        )}
      </section>

      {/* Level 3: Reference Code */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
        <span className="rounded-md border border-slate-700 bg-slate-800 px-2.5 py-0.5 text-xs font-semibold text-slate-200">
          Level 3 &middot; Reference Code
        </span>

        {progress.l3_unlocked && ladder.l3_code ? (
          <div className="mt-3 overflow-hidden rounded-lg border border-slate-800">
            <Editor
              height="240px"
              language={editorLanguage}
              theme="vs-dark"
              value={ladder.l3_code}
              options={{
                readOnly: true,
                minimap: { enabled: false },
                fontSize: 13,
                scrollBeyondLastLine: false,
                wordWrap: 'on',
                automaticLayout: true,
              }}
            />
          </div>
        ) : (
          <div className="mt-3 flex items-center gap-3 rounded-lg border border-dashed border-slate-700 bg-slate-950/60 p-4 text-slate-400">
            <svg
              className="h-5 w-5 shrink-0 text-slate-500"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <rect x="5" y="11" width="14" height="10" rx="2" />
              <path d="M8 11V7a4 4 0 0 1 8 0v4" />
            </svg>
            <p className="text-xs">
              Unlocks after you answer the check question (correct/partial) or submit a code fix
              attempt.
            </p>
          </div>
        )}
      </section>

      {/* Past Attempts */}
      {attempts.length > 0 && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/75 p-5">
          <h3 className="text-sm font-semibold text-slate-200">
            Attempt History ({attempts.length})
          </h3>
          <div className="mt-3 space-y-3">
            {attempts.map((a) => (
              <div
                key={a.id}
                className="rounded-lg border border-slate-800 bg-slate-950/70 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${VERDICT_META[a.verdict].cls}`}
                    >
                      {VERDICT_META[a.verdict].label}
                    </span>
                    <span className="text-xs text-slate-400">
                      {a.kind === 'code' ? 'Code Attempt' : 'Concept Answer'}
                    </span>
                  </div>
                  <span className="text-xs text-slate-500">
                    {new Date(a.created_at).toLocaleTimeString()}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-300">{a.feedback}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
