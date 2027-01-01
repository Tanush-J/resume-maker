import { auth } from '../../firebase';
import type { ResumeDocument } from './resumeModel';

export type AIProvider = 'gemini' | 'openrouter';

export interface AIUsage {
  month: string;
  sharedUsed: number;
  sharedLimit: number;
  sharedRemaining: number;
}

export interface AIEditPatch {
  operation: string;
  itemId?: string;
  text?: string;
  description?: string | string[];
  tags?: string[];
}

export interface AIEditResult {
  patch: {
    explanation: string;
    change: AIEditPatch;
  };
  updatedResume: ResumeDocument;
  explanation: string;
  privacy: {
    mode: string;
    maskedCategories: string[];
  };
}

export interface AIProposal {
  id: string;
  resumeId: string;
  stale: boolean;
  explanation: string;
  change: AIEditPatch;
  original: string | string[];
}

export interface AISettings {
  defaultProvider: AIProvider;
  sharedConfigured: boolean;
  byokSupported: AIProvider[];
  keyStorage: 'session-only';
}

const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:5000';

const getToken = async () => {
  const user = auth.currentUser;
  if (!user) throw new Error('You must be signed in to use the AI assistant.');
  return user.getIdToken();
};

const requestJson = async (path: string, init: RequestInit = {}) => {
  const token = await getToken();
  const response = await fetch(`${apiUrl}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { code?: string; message?: string } | null;
    const error = new Error(body?.message || 'AI request failed.') as Error & { code?: string };
    error.code = body?.code;
    throw error;
  }
  if (response.status === 204) return null;
  return response.json();
};

export const getAISettings = () =>
  requestJson('/api/ai/settings') as Promise<AISettings>;

export const getAIUsage = () =>
  requestJson('/api/ai/usage') as Promise<AIUsage>;

export const testAIProvider = (provider: AIProvider, byokKey: string, sessionId?: string) =>
  requestJson('/api/ai/settings/test', {
    method: 'POST',
    body: JSON.stringify({ provider, byokKey, ...(sessionId ? { sessionId } : {}) }),
  }) as Promise<{ provider: AIProvider; mode: 'shared' | 'byok' }>;

export const generateAIEdit = (
  resumeId: string,
  instruction: string,
  provider: AIProvider,
  byokKey?: string,
  resume?: ResumeDocument,
  sessionId?: string,
) =>
  requestJson('/api/ai/edit', {
    method: 'POST',
    body: JSON.stringify({
      resumeId,
      instruction,
      provider,
      byokKey,
      resume,
      ...(sessionId ? { sessionId } : {}),
    }),
  }) as Promise<AIEditResult>;
