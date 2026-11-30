import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom';
import { FixMode } from './pages/FixMode';
import { Home } from './pages/Home';
import { Project } from './pages/Project';
import { Report } from './pages/Report';

export function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
        <header className="border-b border-slate-800/80 bg-slate-950/90 backdrop-blur sticky top-0 z-20">
          <div className="mx-auto max-w-6xl px-4 h-14 flex items-center justify-between">
            <Link to="/" className="flex items-center gap-2 font-bold text-white tracking-tight">
              <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-600 text-xs font-extrabold text-white">
                RM
              </span>
              <span>RepoMind</span>
            </Link>
            <Link
              to="/"
              className="text-xs font-medium text-slate-400 hover:text-white transition"
            >
              Analyze Repo
            </Link>
          </div>
        </header>

        <main className="flex-1">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/p/:id" element={<Project />} />
            <Route path="/p/:id/report" element={<Report />} />
            <Route path="/p/:id/fix/:findingId" element={<FixMode />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </BrowserRouter>
  );
}
