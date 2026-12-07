import {
  BookingQueryInput,
  BookingQueryRecord,
  GeneratorOption,
  OwnerAuthStatus,
  OwnerDashboardData,
  QueryLeadStatus,
} from '../types';
import { CatalogUnitInput } from '../utils/catalog';

async function apiRequest<T>(
  url: string,
  options?: { method?: string; token?: string | null; body?: Record<string, unknown> }
): Promise<T> {
  const headers: Record<string, string> = {};
  if (options?.body) {
    headers['Content-Type'] = 'application/json';
  }
  if (options?.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const response = await fetch(url, {
    method: options?.method ?? (options?.body ? 'POST' : 'GET'),
    headers: Object.keys(headers).length > 0 ? headers : undefined,
    body: options?.body ? JSON.stringify(options.body) : undefined,
  });

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    const err = new Error(
      typeof data.error === 'string' && data.error
        ? data.error
        : `Request failed (${response.status}).`
    ) as Error & { status?: number; retryAfterSec?: number; remainingAttempts?: number; locked?: boolean };
    err.status = response.status;
    if (typeof data.retryAfterSec === 'number') err.retryAfterSec = data.retryAfterSec;
    if (typeof data.remainingAttempts === 'number') err.remainingAttempts = data.remainingAttempts;
    if (typeof data.locked === 'boolean') err.locked = data.locked;
    throw err;
  }

  return data as T;
}

// Public customer APIs (zero auth)
export async function fetchPublicCatalog(): Promise<GeneratorOption[]> {
  const data = await apiRequest<{ catalog: GeneratorOption[] }>('/api/catalog');
  return data.catalog;
}

export async function submitCustomerQuery(input: BookingQueryInput): Promise<BookingQueryRecord> {
  const data = await apiRequest<{ query: BookingQueryRecord }>('/api/queries', {
    method: 'POST',
    body: input as unknown as Record<string, unknown>,
  });
  return data.query;
}

// Owner authentication APIs
export async function fetchOwnerAuthStatus(): Promise<OwnerAuthStatus> {
  return apiRequest<OwnerAuthStatus>('/api/owner/status');
}

export async function setupOwnerPasscode(passcode: string): Promise<string> {
  const data = await apiRequest<{ token: string }>('/api/owner/setup', {
    method: 'POST',
    body: { passcode },
  });
  return data.token;
}

export async function loginOwner(passcode: string): Promise<string> {
  const data = await apiRequest<{ token: string }>('/api/owner/login', {
    method: 'POST',
    body: { passcode },
  });
  return data.token;
}

export async function logoutOwner(token: string): Promise<void> {
  await apiRequest('/api/owner/logout', { method: 'POST', token }).catch(() => undefined);
}

// Owner security controls
export async function changeOwnerPasscode(
  token: string,
  currentPasscode: string,
  newPasscode: string
): Promise<{ token: string; revokedOthers: number }> {
  return apiRequest('/api/owner/change-passcode', {
    method: 'POST',
    token,
    body: { currentPasscode, newPasscode },
  });
}

export async function revokeOwnerSession(
  token: string,
  sessionId: string
): Promise<{ revokedSelf: boolean }> {
  return apiRequest(`/api/owner/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
    token,
  });
}

export async function revokeAllOwnerSessions(
  token: string,
  includeCurrent = true
): Promise<{ revokedCount: number }> {
  return apiRequest('/api/owner/sessions/revoke-all', {
    method: 'POST',
    token,
    body: { includeCurrent },
  });
}

// Protected owner portal APIs
export async function fetchOwnerDashboard(token: string): Promise<OwnerDashboardData> {
  return apiRequest<OwnerDashboardData>('/api/owner/dashboard', { token });
}

export async function uploadCatalogPhoto(token: string, dataUrl: string): Promise<string> {
  const data = await apiRequest<{ imageUrl: string }>('/api/owner/uploads', {
    method: 'POST',
    token,
    body: { dataUrl },
  });
  return data.imageUrl;
}

export async function createCatalogUnit(
  token: string,
  input: CatalogUnitInput
): Promise<{ unit: GeneratorOption; catalog: GeneratorOption[] }> {
  return apiRequest('/api/owner/catalog', {
    method: 'POST',
    token,
    body: input as unknown as Record<string, unknown>,
  });
}

export async function updateCatalogUnit(
  token: string,
  id: string,
  input: CatalogUnitInput
): Promise<{ unit: GeneratorOption; catalog: GeneratorOption[] }> {
  return apiRequest(`/api/owner/catalog/${encodeURIComponent(id)}`, {
    method: 'PUT',
    token,
    body: input as unknown as Record<string, unknown>,
  });
}

export async function deleteCatalogUnit(
  token: string,
  id: string
): Promise<{ catalog: GeneratorOption[] }> {
  return apiRequest(`/api/owner/catalog/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    token,
  });
}

export async function deleteCatalogUnitPhoto(
  token: string,
  id: string
): Promise<{ unit: GeneratorOption; catalog: GeneratorOption[] }> {
  return apiRequest(`/api/owner/catalog/${encodeURIComponent(id)}/photo`, {
    method: 'DELETE',
    token,
  });
}

export async function connectOwnerSheet(
  token: string,
  webhookUrl: string
): Promise<{
  sheetConnected: boolean;
  sheetName: string;
  sheetUrlPreview: string | null;
  catalog?: GeneratorOption[];
}> {
  return apiRequest('/api/owner/sheet', {
    method: 'POST',
    token,
    body: { webhookUrl },
  });
}

export async function disconnectOwnerSheet(token: string): Promise<void> {
  await apiRequest('/api/owner/sheet', { method: 'DELETE', token });
}

export async function updateOwnerQueryStatus(
  token: string,
  queryId: string,
  status: QueryLeadStatus
): Promise<BookingQueryRecord> {
  const data = await apiRequest<{ query: BookingQueryRecord }>(
    `/api/owner/queries/${encodeURIComponent(queryId)}/status`,
    {
      method: 'PATCH',
      token,
      body: { status },
    }
  );
  return data.query;
}

export async function retrySyncQueryToSheet(
  token: string,
  queryId: string
): Promise<BookingQueryRecord> {
  const data = await apiRequest<{ query: BookingQueryRecord }>(
    `/api/owner/queries/${encodeURIComponent(queryId)}/retry`,
    {
      method: 'POST',
      token,
    }
  );
  return data.query;
}

