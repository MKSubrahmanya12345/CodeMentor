import { useState } from 'react';
import Editor from '@monaco-editor/react';
import type {
  FixAttempt,
  FixProgress,
  Flaw,
  Verdict,
  VisibleLadder,
} from '@codementor/shared';
import { advanceFlawLevel, submitCheckAnswer, submitFixAttempt } from '../api';

const VERDICT_BADGES: Record<Verdict, { label: string; className: string }> = {
  correct: {
    label: 'Correct',
    className: 'bg-emerald-950/80 text-emerald-300 border-emerald-700/70',
  },
  partial: {
    label: 'Partial',
    className: 'bg-amber-950/80 text-amber-300 border-amber-700/70',
  },
  incorrect: {
    label: 'Needs Work',
    className: 'bg-rose-950/80 text-rose-300 border-rose-700/70',
  },
};

function inferEditorLanguage(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.ts') || lower.endsWith('.tsx')) return 'typescript';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'yaml';
  return 'javascript';
}

export function HintLadder({
  flaw,
  progress,
  ladder,
  attempts,
  onUpdate,
}: {
  flaw: Flaw;
  progress: FixProgress;
  ladder: VisibleLadder;
  attempts: FixAttempt[];
  onUpdate: (next: {
    progress: FixProgress;
    ladder: VisibleLadder;
    newAttempt?: FixAttempt;
  }) => void;
}) {
  const [answerText, setAnswerText] = useState('');
  const [codeDraft, setCodeDraft] = useState(
    flaw.codeSnippet || '// Write your fixed code here\n',
  );
  const [advancing, setAdvancing] = useState(false);
  const [checkingAnswer, setCheckingAnswer] = useState(false);
  const [submittingFix, setSubmittingFix] = useState(false);
  const [latestFeedback, setLatestFeedback] = useState<FixAttempt | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const editorLang = inferEditorLanguage(flaw.file);

  async function handleAdvance() {
    setActionError(null);
    setAdvancing(true);
    try {
      const res = await advanceFlawLevel(flaw.id);
      onUpdate({ progress: res.progress, ladder: res.ladder });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to unlock Level 2');
    } finally {
      setAdvancing(false);
    }
  }

  async function handleCheckAnswer(e: React.FormEvent) {
    e.preventDefault();
    if (!answerText.trim()) return;
    setActionError(null);
    setCheckingAnswer(true);
    try {
      const res = await submitCheckAnswer(flaw.id, answerText.trim());
      setLatestFeedback(res.attempt);
      onUpdate({
        progress: res.progress,
        ladder: res.ladder,
        newAttempt: res.attempt,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to grade answer');
    } finally {
      setCheckingAnswer(false);
    }
  }

  async function handleAttemptFix() {
    if (!codeDraft.trim()) return;
    setActionError(null);
    setSubmittingFix(true);
    try {
      const res = await submitFixAttempt(flaw.id, codeDraft);
      setLatestFeedback(res.attempt);
      onUpdate({
        progress: res.progress,
        ladder: res.ladder,
        newAttempt: res.attempt,
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to review code fix');
    } finally {
      setSubmittingFix(false);
    }
  }

  return (
    <div className="space-y-6">
      {actionError && (
        <div className="rounded-lg border border-rose-800 bg-rose-950/60 px-4 py-3 text-sm text-rose-200">
          {actionError}
        </div>
      )}

      {/* Level 1: Concept + Check Question */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex items-center gap-2">
          <span className="rounded-md bg-indigo-950 px-2 py-0.5 text-xs font-semibold text-indigo-300 border border-indigo-800">
            Level 1 &middot; Concept
          </span>
        </div>
        <p className="mt-3 text-sm leading-relaxed text-slate-200">{ladder.level1_concept}</p>

        <form onSubmit={handleCheckAnswer} className="mt-4 border-t border-slate-800 pt-4">
          <label className="block text-xs font-semibold uppercase tracking-wide text-indigo-300">
            Concept Check Question
          </label>
          <p className="mt-1 text-sm text-slate-200">{ladder.check_question}</p>
          <textarea
            rows={3}
            value={answerText}
            onChange={(e) => setAnswerText(e.target.value)}
            placeholder="Write a 1-3 sentence explanation in your own words..."
            className="mt-2.5 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
          />
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
            <button
              type="submit"
              disabled={checkingAnswer || !answerText.trim()}
              className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
            >
              {checkingAnswer ? 'Grading...' : 'Submit answer'}
            </button>

            {progress.currentLevel < 2 && !ladder.level2_approach && (
              <button
                type="button"
                onClick={handleAdvance}
                disabled={advancing}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
              >
                {advancing ? 'Unlocking...' : 'I need more help'}
              </button>
            )}
          </div>
        </form>
      </section>

      {/* Level 2: Strategy / Approach */}
      {ladder.level2_approach && (
        <section className="rounded-xl border border-indigo-900/60 bg-slate-900/70 p-5">
          <span className="rounded-md bg-indigo-950 px-2 py-0.5 text-xs font-semibold text-indigo-300 border border-indigo-800">
            Level 2 &middot; Fix Approach
          </span>
          <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-slate-200">
            {ladder.level2_approach}
          </p>
        </section>
      )}

      {/* Interactive Fix Editor */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-slate-100">Attempt Your Fix</h3>
            <p className="text-xs text-slate-400">
              Edit the snippet below and submit for Socratic AI review.
            </p>
          </div>
          <button
            type="button"
            onClick={handleAttemptFix}
            disabled={submittingFix || !codeDraft.trim()}
            className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
          >
            {submittingFix ? 'Reviewing fix...' : 'Submit my fix'}
          </button>
        </div>

        <div className="overflow-hidden rounded-lg border border-slate-800">
          <Editor
            height="260px"
            language={editorLang}
            theme="vs-dark"
            value={codeDraft}
            onChange={(val) => setCodeDraft(val ?? '')}
            options={{
              minimap: { enabled: false },
              fontSize: 13,
              scrollBeyondLastLine: false,
              wordWrap: 'on',
              automaticLayout: true,
            }}
          />
        </div>

        {latestFeedback && (
          <div className="mt-4 rounded-lg border border-slate-700 bg-slate-950/90 p-4">
            <div className="flex items-center gap-2">
              <span
                className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${VERDICT_BADGES[latestFeedback.verdict].className}`}
              >
                {VERDICT_BADGES[latestFeedback.verdict].label}
              </span>
              <span className="text-xs text-slate-400">
                {latestFeedback.kind === 'code' ? 'Code Fix Review' : 'Concept Check'}
              </span>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-slate-200">
              {latestFeedback.feedback}
            </p>
          </div>
        )}
      </section>

      {/* Level 3: Reference Code */}
      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
        <div className="flex items-center justify-between">
          <span className="rounded-md bg-slate-800 px-2 py-0.5 text-xs font-semibold text-slate-200 border border-slate-700">
            Level 3 &middot; Reference Code
          </span>
        </div>

        {progress.level3Unlocked && ladder.level3_code ? (
          <div className="mt-3 overflow-hidden rounded-lg border border-slate-800">
            <Editor
              height="240px"
              language={editorLang}
              theme="vs-dark"
              value={ladder.level3_code}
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
              Unlocks after you answer the check question or submit an attempt
            </p>
          </div>
        )}
      </section>

      {/* Past Attempts */}
      {attempts.length > 0 && (
        <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-5">
          <h3 className="text-sm font-semibold text-slate-200">
            Past Attempts ({attempts.length})
          </h3>
          <div className="mt-3 space-y-3">
            {attempts.map((att) => (
              <div
                key={att.id}
                className="rounded-lg border border-slate-800 bg-slate-950/70 p-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold ${VERDICT_BADGES[att.verdict].className}`}
                    >
                      {VERDICT_BADGES[att.verdict].label}
                    </span>
                    <span className="text-xs font-medium text-slate-400">
                      {att.kind === 'code' ? 'Code Fix' : 'Check Answer'}
                    </span>
                  </div>
                  <span className="text-xs text-slate-500">
                    {new Date(att.createdAt).toLocaleTimeString()}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-300">{att.feedback}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
