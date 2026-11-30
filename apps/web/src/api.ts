import type {
  FixAttempt,
  FixProgress,
  FlawDetailResponse,
  ProjectStatusResponse,
  ReportResponse,
  VisibleLadder,
} from '@codementor/shared';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed with status ${res.status}`);
  }
  return data;
}

export async function createProjectFromGithub(githubUrl: string): Promise<{ projectId: string }> {
  return requestJson<{ projectId: string }>('/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ githubUrl }),
  });
}

export async function createProjectFromZip(file: File): Promise<{ projectId: string }> {
  const form = new FormData();
  form.append('file', file);
  return requestJson<{ projectId: string }>('/api/projects', {
    method: 'POST',
    body: form,
  });
}

export async function getProjectStatus(projectId: string): Promise<ProjectStatusResponse> {
  return requestJson<ProjectStatusResponse>(`/api/projects/${projectId}`);
}

export async function getProjectReport(projectId: string): Promise<ReportResponse> {
  return requestJson<ReportResponse>(`/api/projects/${projectId}/report`);
}

export async function getFlawDetail(flawId: string): Promise<FlawDetailResponse> {
  return requestJson<FlawDetailResponse>(`/api/flaws/${flawId}`);
}

export async function advanceFlawLevel(
  flawId: string,
): Promise<{ progress: FixProgress; ladder: VisibleLadder }> {
  return requestJson<{ progress: FixProgress; ladder: VisibleLadder }>(
    `/api/flaws/${flawId}/advance`,
    { method: 'POST' },
  );
}

export async function submitCheckAnswer(
  flawId: string,
  answer: string,
): Promise<{ attempt: FixAttempt; progress: FixProgress; ladder: VisibleLadder }> {
  return requestJson<{ attempt: FixAttempt; progress: FixProgress; ladder: VisibleLadder }>(
    `/api/flaws/${flawId}/check-answer`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answer }),
    },
  );
}

export async function submitFixAttempt(
  flawId: string,
  code: string,
): Promise<{ attempt: FixAttempt; progress: FixProgress; ladder: VisibleLadder }> {
  return requestJson<{ attempt: FixAttempt; progress: FixProgress; ladder: VisibleLadder }>(
    `/api/flaws/${flawId}/attempt`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code }),
    },
  );
}

export async function getFlawAttempts(flawId: string): Promise<FixAttempt[]> {
  return requestJson<FixAttempt[]>(`/api/flaws/${flawId}/attempts`);
}
