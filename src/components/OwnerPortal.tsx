import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, Download, Eye, EyeOff, Lock, RefreshCw, Search } from 'lucide-react';
import { OwnerAuthStatus, OwnerDashboardData, QueryLeadStatus } from '../types';
import {
  connectOwnerSheet,
  disconnectOwnerSheet,
  fetchOwnerAuthStatus,
  fetchOwnerDashboard,
  loginOwner,
  logoutOwner,
  retrySyncQueryToSheet,
  setupOwnerPasscode,
  updateOwnerQueryStatus,
} from '../services/googleSheets';
import {
  diagnoseAppsScriptUrlError,
  formatQueriesCsv,
  formatRupees,
  SIMPLE_APPS_SCRIPT_CODE,
  validateAppsScriptUrl,
} from '../utils/bookingQuery';
import { evaluatePasscodeStrength, OWNER_IDLE_TIMEOUT_MS } from '../utils/ownerSecurity';
import { OwnerCatalogManager } from './OwnerCatalogManager';
import { OwnerSecurityPanel } from './OwnerSecurityPanel';

interface OwnerPortalProps {
  ownerToken: string | null;
  onSetOwnerToken: (token: string | null) => void;
  onGoToClientSite: () => void;
}

type OwnerTab = 'queries' | 'catalog' | 'sheets' | 'security';

const STATUS_OPTIONS: QueryLeadStatus[] = ['New', 'Contacted', 'Confirmed', 'Closed'];

function getStatusColorClass(status: QueryLeadStatus): string {
  switch (status) {
    case 'New':
      return 'text-amber-700';
    case 'Contacted':
      return 'text-blue-700';
    case 'Confirmed':
      return 'text-emerald-700';
    case 'Closed':
      return 'text-slate-500';
  }
}

export function OwnerPortal({
  ownerToken,
  onSetOwnerToken,
  onGoToClientSite,
}: OwnerPortalProps) {
  const [authStatus, setAuthStatus] = useState<OwnerAuthStatus | null>(null);
  const [passcodeInput, setPasscodeInput] = useState('');
  const [confirmPasscodeInput, setConfirmPasscodeInput] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [lockoutSeconds, setLockoutSeconds] = useState(0);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAuthenticating, setIsAuthenticating] = useState(false);

  const [activeTab, setActiveTab] = useState<OwnerTab>('queries');
  const [dashboard, setDashboard] = useState<OwnerDashboardData | null>(null);
  const [isLoadingDashboard, setIsLoadingDashboard] = useState(false);
  const [banner, setBanner] = useState<{ text: string; tone: 'info' | 'error' } | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'All' | QueryLeadStatus>('All');
  const [retryingId, setRetryingId] = useState<string | null>(null);

  const [urlInput, setUrlInput] = useState('');
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [isConnectingSheet, setIsConnectingSheet] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const codeRef = useRef<HTMLPreElement | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  const setupStrength = useMemo(() => evaluatePasscodeStrength(passcodeInput), [passcodeInput]);

  const loadAuthStatus = useCallback(async () => {
    try {
      const status = await fetchOwnerAuthStatus();
      setAuthStatus(status);
      if (status.locked && typeof status.retryAfterSec === 'number' && status.retryAfterSec > 0) {
        setLockoutSeconds(status.retryAfterSec);
      }
    } catch {
      setAuthStatus({ needsSetup: false, envPasscodeActive: false });
    }
  }, []);

  const loadDashboard = useCallback(
    async (token: string) => {
      setIsLoadingDashboard(true);
      try {
        const data = await fetchOwnerDashboard(token);
        setDashboard(data);
      } catch (err) {
        const status = (err as Error & { status?: number }).status;
        if (status === 401) {
          onSetOwnerToken(null);
          setDashboard(null);
          setAuthError(
            err instanceof Error
              ? err.message
              : 'Session expired. Enter your owner passcode to continue.'
          );
          await loadAuthStatus();
        } else {
          setBanner({
            text: err instanceof Error ? err.message : 'Unable to load owner dashboard.',
            tone: 'error',
          });
        }
      } finally {
        setIsLoadingDashboard(false);
      }
    },
    [onSetOwnerToken, loadAuthStatus]
  );

  useEffect(() => {
    void loadAuthStatus();
  }, [loadAuthStatus]);

  useEffect(() => {
    if (ownerToken) {
      lastActivityRef.current = Date.now();
      void loadDashboard(ownerToken);
    }
  }, [ownerToken, loadDashboard]);

  // Countdown timer when temporarily locked out after failed sign-in attempts
  useEffect(() => {
    if (lockoutSeconds <= 0) return;
    const timer = window.setInterval(() => {
      setLockoutSeconds((prev) => {
        if (prev <= 1) {
          setAuthError(null);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutSeconds]);

  // Automatic idle lock after 15 minutes of inactivity
  useEffect(() => {
    if (!ownerToken) return;
    const markActivity = () => {
      lastActivityRef.current = Date.now();
    };
    const events: Array<keyof WindowEventMap> = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    for (const ev of events) {
      window.addEventListener(ev, markActivity, { passive: true });
    }

    const interval = window.setInterval(() => {
      if (Date.now() - lastActivityRef.current >= OWNER_IDLE_TIMEOUT_MS) {
        void logoutOwner(ownerToken);
        onSetOwnerToken(null);
        setDashboard(null);
        setBanner(null);
        setAuthError('Owner portal locked after 15 minutes of inactivity. Sign in again.');
      }
    }, 15_000);

    return () => {
      for (const ev of events) {
        window.removeEventListener(ev, markActivity);
      }
      window.clearInterval(interval);
    };
  }, [ownerToken, onSetOwnerToken]);

  const handleAuthSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setAuthError(null);

    if (lockoutSeconds > 0) return;

    if (authStatus?.needsSetup) {
      if (!setupStrength.valid) {
        setAuthError(setupStrength.error ?? 'Choose a stronger owner passcode.');
        return;
      }
      if (passcodeInput !== confirmPasscodeInput) {
        setAuthError('Passcodes do not match.');
        return;
      }

      setIsAuthenticating(true);
      try {
        const token = await setupOwnerPasscode(passcodeInput.trim());
        onSetOwnerToken(token);
        setPasscodeInput('');
        setConfirmPasscodeInput('');
        setShowPasscode(false);
        setAuthStatus({ needsSetup: false, envPasscodeActive: false });
      } catch (err) {
        setAuthError(err instanceof Error ? err.message : 'Unable to set passcode.');
      } finally {
        setIsAuthenticating(false);
      }
      return;
    }

    if (!passcodeInput.trim()) {
      setAuthError('Enter your owner passcode.');
      return;
    }

    setIsAuthenticating(true);
    try {
      const token = await loginOwner(passcodeInput.trim());
      onSetOwnerToken(token);
      setPasscodeInput('');
      setShowPasscode(false);
      setLockoutSeconds(0);
    } catch (err) {
      const typedErr = err as Error & { retryAfterSec?: number; locked?: boolean };
      if (typedErr.locked && typeof typedErr.retryAfterSec === 'number' && typedErr.retryAfterSec > 0) {
        setLockoutSeconds(typedErr.retryAfterSec);
      }
      setAuthError(err instanceof Error ? err.message : 'Incorrect owner passcode.');
    } finally {
      setIsAuthenticating(false);
    }
  };

  const handleSignOut = async () => {
    if (ownerToken) {
      await logoutOwner(ownerToken);
    }
    onSetOwnerToken(null);
    setDashboard(null);
    setBanner(null);
  };

  const handleConnectSheet = async (e: FormEvent) => {
    e.preventDefault();
    if (!ownerToken) return;
    setSheetError(null);

    const validated = validateAppsScriptUrl(urlInput);
    if (!validated) {
      setSheetError(diagnoseAppsScriptUrlError(urlInput));
      return;
    }

    setIsConnectingSheet(true);
    try {
      const res = await connectOwnerSheet(ownerToken, validated);
      setUrlInput('');
      setDashboard((prev) =>
        prev
          ? {
              ...prev,
              sheetConnected: res.sheetConnected,
              sheetName: res.sheetName,
              sheetUrlPreview: res.sheetUrlPreview,
              catalog: Array.isArray(res.catalog) ? res.catalog : prev.catalog,
            }
          : prev
      );
      setBanner({
        text: `Connected to "${res.sheetName}". Booking queries and catalog edits will sync automatically.`,
        tone: 'info',
      });
    } catch (err) {
      setSheetError(err instanceof Error ? err.message : 'Unable to connect Google Sheet.');
    } finally {
      setIsConnectingSheet(false);
    }
  };

  const handleDisconnectSheet = async () => {
    if (!ownerToken) return;
    try {
      await disconnectOwnerSheet(ownerToken);
      setDashboard((prev) =>
        prev
          ? { ...prev, sheetConnected: false, sheetName: null, sheetUrlPreview: null }
          : prev
      );
      setBanner({ text: 'Disconnected Google Sheet.', tone: 'info' });
    } catch (err) {
      setBanner({
        text: err instanceof Error ? err.message : 'Unable to disconnect Google Sheet.',
        tone: 'error',
      });
    }
  };

  const handleStatusChange = async (queryId: string, nextStatus: QueryLeadStatus) => {
    if (!ownerToken) return;
    try {
      const updated = await updateOwnerQueryStatus(ownerToken, queryId, nextStatus);
      setDashboard((prev) =>
        prev
          ? {
              ...prev,
              queries: prev.queries.map((q) => (q.queryId === queryId ? updated : q)),
            }
          : prev
      );
    } catch (err) {
      setBanner({
        text: err instanceof Error ? err.message : 'Unable to update query status.',
        tone: 'error',
      });
    }
  };

  const handleRetrySync = async (queryId: string) => {
    if (!ownerToken) return;
    setRetryingId(queryId);
    try {
      const updated = await retrySyncQueryToSheet(ownerToken, queryId);
      setDashboard((prev) =>
        prev
          ? {
              ...prev,
              queries: prev.queries.map((q) => (q.queryId === queryId ? updated : q)),
            }
          : prev
      );
      setBanner({ text: `Saved ${queryId} to Google Sheets.`, tone: 'info' });
    } catch (err) {
      setBanner({
        text: err instanceof Error ? err.message : 'Retry sync failed.',
        tone: 'error',
      });
    } finally {
      setRetryingId(null);
    }
  };

  const handleCopyScript = async () => {
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(SIMPLE_APPS_SCRIPT_CODE);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = SIMPLE_APPS_SCRIPT_CODE;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.focus();
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopyState('copied');
      window.setTimeout(() => setCopyState('idle'), 2500);
    } else {
      if (codeRef.current) {
        const range = document.createRange();
        range.selectNodeContents(codeRef.current);
        const selection = window.getSelection();
        selection?.removeAllRanges();
        selection?.addRange(range);
      }
      setCopyState('manual');
      window.setTimeout(() => setCopyState('idle'), 4000);
    }
  };

  const handleExportCsv = () => {
    const queries = dashboard?.queries ?? [];
    if (queries.length === 0) return;
    const csv = formatQueriesCsv(queries);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `balaji-generator-rental-queries-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const queries = dashboard?.queries ?? [];
  const filteredQueries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return queries.filter((item) => {
      if (statusFilter !== 'All' && item.status !== statusFilter) return false;
      if (!q) return true;
      return (
        item.queryId.toLowerCase().includes(q) ||
        item.customerName.toLowerCase().includes(q) ||
        item.phone.toLowerCase().includes(q) ||
        item.email.toLowerCase().includes(q) ||
        item.siteAddress.toLowerCase().includes(q) ||
        item.generatorName.toLowerCase().includes(q)
      );
    });
  }, [queries, search, statusFilter]);

  const metrics = useMemo(() => {
    const total = queries.length;
    const synced = queries.filter((q) => q.savedToSheet).length;
    const pending = queries.filter((q) => q.status === 'New').length;
    return { total, synced, pending };
  }, [queries]);

  // =====================================================================
  // LOCKED OWNER GATE
  // =====================================================================
  if (!ownerToken) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] text-[#0F172A] flex flex-col">
        <header className="border-b border-slate-800 bg-slate-950 text-white">
          <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
            <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
              Balaji Generator Rental · Owner
            </span>
            <button
              type="button"
              onClick={onGoToClientSite}
              className="rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-sm font-medium text-slate-100 hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              View Client Site
            </button>
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
          <section className="rounded-xl border border-slate-200 bg-white p-7 sm:p-8">
            <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-900">
              <Lock className="h-5 w-5" aria-hidden="true" />
            </div>

            <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-950">
              {authStatus?.needsSetup ? 'Set Strong Owner Passcode' : 'Owner Portal Sign In'}
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">
              {authStatus?.needsSetup
                ? 'Create a private passcode to protect customer queries, catalog controls, and your Google Sheets link.'
                : 'Enter your owner passcode to access customer queries, catalog management, and security settings.'}
            </p>

            <form onSubmit={handleAuthSubmit} noValidate className="mt-6 space-y-4">
              <div>
                <div className="flex items-center justify-between">
                  <label htmlFor="owner-passcode" className="block text-sm font-medium text-slate-800">
                    {authStatus?.needsSetup ? 'Create Passcode (min 8 chars)' : 'Owner Passcode'}
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowPasscode((prev) => !prev)}
                    className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-slate-900"
                  >
                    {showPasscode ? (
                      <>
                        <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Hide</span>
                      </>
                    ) : (
                      <>
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Show</span>
                      </>
                    )}
                  </button>
                </div>
                <input
                  id="owner-passcode"
                  type={showPasscode ? 'text' : 'password'}
                  autoComplete={authStatus?.needsSetup ? 'new-password' : 'current-password'}
                  placeholder={authStatus?.needsSetup ? 'At least 8 chars with letters & numbers' : 'Enter passcode'}
                  disabled={lockoutSeconds > 0}
                  value={passcodeInput}
                  onChange={(e) => {
                    setPasscodeInput(e.target.value);
                    if (authError) setAuthError(null);
                  }}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none disabled:bg-slate-100"
                />

                {authStatus?.needsSetup && passcodeInput.length > 0 && (
                  <div className="mt-2.5 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500">Passcode strength</span>
                      <span className="font-semibold text-slate-800">{setupStrength.label}</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {[1, 2, 3, 4].map((step) => (
                        <div
                          key={step}
                          className={`h-1.5 rounded-full ${
                            setupStrength.score >= step
                              ? setupStrength.score >= 3
                                ? 'bg-emerald-600'
                                : setupStrength.score === 2
                                  ? 'bg-amber-500'
                                  : 'bg-red-500'
                              : 'bg-slate-200'
                          }`}
                        />
                      ))}
                    </div>
                    <ul className="space-y-1 text-xs text-slate-600">
                      <li className="flex items-center gap-1.5">
                        <Check
                          className={`h-3.5 w-3.5 ${
                            setupStrength.checks.minLength ? 'text-emerald-600' : 'text-slate-300'
                          }`}
                          aria-hidden="true"
                        />
                        <span>At least 8 characters</span>
                      </li>
                      <li className="flex items-center gap-1.5">
                        <Check
                          className={`h-3.5 w-3.5 ${
                            setupStrength.checks.hasLetter && setupStrength.checks.hasNumber
                              ? 'text-emerald-600'
                              : 'text-slate-300'
                          }`}
                          aria-hidden="true"
                        />
                        <span>Includes both letters and numbers</span>
                      </li>
                    </ul>
                  </div>
                )}
              </div>

              {authStatus?.needsSetup && (
                <div>
                  <label htmlFor="owner-passcode-confirm" className="block text-sm font-medium text-slate-800">
                    Confirm Passcode
                  </label>
                  <input
                    id="owner-passcode-confirm"
                    type={showPasscode ? 'text' : 'password'}
                    autoComplete="new-password"
                    placeholder="Re-enter passcode"
                    value={confirmPasscodeInput}
                    onChange={(e) => {
                      setConfirmPasscodeInput(e.target.value);
                      if (authError) setAuthError(null);
                    }}
                    className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none"
                  />
                </div>
              )}

              {lockoutSeconds > 0 && (
                <p
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-semibold text-red-800 font-mono tabular-nums"
                >
                  Portal temporarily locked after repeated failed attempts. Try again in{' '}
                  {Math.floor(lockoutSeconds / 60)}m {String(lockoutSeconds % 60).padStart(2, '0')}s.
                </p>
              )}

              {authError && lockoutSeconds === 0 && (
                <p
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
                >
                  {authError}
                </p>
              )}

              <button
                type="submit"
                disabled={isAuthenticating || !authStatus || lockoutSeconds > 0}
                className="w-full rounded-lg bg-slate-950 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-slate-800 disabled:opacity-60"
              >
                {lockoutSeconds > 0
                  ? 'Temporarily Locked'
                  : isAuthenticating
                    ? 'Verifying...'
                    : authStatus?.needsSetup
                      ? 'Save Passcode & Open Portal'
                      : 'Unlock Owner Portal'}
              </button>

              <p className="text-center text-xs text-slate-500">
                Protected by 5-attempt lockout and automatic 15-minute idle lock.
              </p>
            </form>
          </section>
        </main>
      </div>
    );
  }

  // =====================================================================
  // UNLOCKED OWNER PORTAL
  // =====================================================================
  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#0F172A] flex flex-col">
      {/* Distinct Dark Top Bar for Owner Portal */}
      <header className="sticky top-0 z-30 border-b border-slate-800 bg-slate-950 text-white">
        <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => setActiveTab('queries')}
            className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Balaji Owner Portal
          </button>

          <nav className="flex items-center gap-6" aria-label="Owner portal navigation">
            <button
              type="button"
              onClick={() => setActiveTab('queries')}
              aria-current={activeTab === 'queries' ? 'page' : undefined}
              className={`relative py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'queries' ? 'text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Customer Queries
              {activeTab === 'queries' && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-amber-500" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('catalog')}
              aria-current={activeTab === 'catalog' ? 'page' : undefined}
              className={`relative py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'catalog' ? 'text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Manage Catalog
              {activeTab === 'catalog' && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-amber-500" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('sheets')}
              aria-current={activeTab === 'sheets' ? 'page' : undefined}
              className={`relative py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'sheets' ? 'text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Google Sheets
              {activeTab === 'sheets' && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-amber-500" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('security')}
              aria-current={activeTab === 'security' ? 'page' : undefined}
              className={`relative py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'security' ? 'text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Security
              {activeTab === 'security' && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-amber-500" aria-hidden="true" />
              )}
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onGoToClientSite}
              className="rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-100 hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              Client Site
            </button>
            <button
              type="button"
              onClick={handleSignOut}
              className="text-xs font-medium text-slate-400 hover:text-white whitespace-nowrap shrink-0"
            >
              Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
        {banner && (
          <div
            role="status"
            className={`mb-6 flex items-center justify-between gap-4 rounded-lg border px-4 py-3 text-sm ${
              banner.tone === 'error'
                ? 'border-red-200 bg-red-50 text-red-800'
                : 'border-slate-200 bg-white text-slate-800'
            }`}
          >
            <span>{banner.text}</span>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs font-semibold underline hover:opacity-80 whitespace-nowrap shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {activeTab === 'queries' ? (
          <div className="space-y-6">
            {/* Owner Summary Strip */}
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
              <div>
                <p className="text-xs font-medium text-slate-500">
                  Private Dispatch Inbox ·{' '}
                  {dashboard?.sheetConnected
                    ? `Connected to ${dashboard.sheetName}`
                    : 'Google Sheet not connected yet'}
                </p>
                <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
                  Customer Booking Queries
                </h1>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void loadDashboard(ownerToken)}
                  disabled={isLoadingDashboard}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isLoadingDashboard ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={queries.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Export CSV</span>
                </button>
                {!dashboard?.sheetConnected && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('sheets')}
                    className="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 whitespace-nowrap"
                  >
                    Connect Google Sheet
                  </button>
                )}
              </div>
            </div>

            <section className="grid grid-cols-1 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-3 sm:divide-y-0 sm:divide-x">
              <div className="px-6 py-4">
                <p className="text-xs font-medium text-slate-500">Total Queries Received</p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-950">
                  {metrics.total}
                </p>
              </div>
              <div className="px-6 py-4">
                <p className="text-xs font-medium text-slate-500">Waiting for Callback (New)</p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-amber-700">
                  {metrics.pending}
                </p>
              </div>
              <div className="px-6 py-4">
                <p className="text-xs font-medium text-slate-500">Synced to Google Sheets</p>
                <p className="mt-1 font-mono text-2xl font-semibold tabular-nums text-emerald-700">
                  {metrics.synced}
                  <span className="ml-1 text-sm font-normal text-slate-500">/ {metrics.total}</span>
                </p>
              </div>
            </section>

            {/* Filter Toolbar */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 w-fit">
                {(['All', ...STATUS_OPTIONS] as const).map((status) => {
                  const active = statusFilter === status;
                  return (
                    <button
                      key={status}
                      type="button"
                      onClick={() => setStatusFilter(status)}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        active ? 'bg-white text-slate-950 shadow-xs' : 'text-slate-600 hover:text-slate-950'
                      }`}
                    >
                      {status}
                    </button>
                  );
                })}
              </div>

              <div className="relative min-w-[240px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Search customer queries"
                  placeholder="Search name, phone, city, ID..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none"
                />
              </div>
            </div>

            {/* Queries Table */}
            {filteredQueries.length === 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white px-6 py-12 text-center">
                <h2 className="text-base font-semibold text-slate-950">
                  {queries.length === 0 ? 'No customer queries yet' : 'No matching queries'}
                </h2>
                <p className="mt-1.5 text-sm text-slate-600">
                  {queries.length === 0
                    ? 'When customers submit the booking form on the client site, their contact details and rental request will appear here immediately.'
                    : 'Try clearing your search or status filter.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
                  <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Query</th>
                      <th className="px-4 py-3">Customer &amp; Site</th>
                      <th className="px-4 py-3">Generator &amp; Dates</th>
                      <th className="px-4 py-3 text-right">Est. Rental</th>
                      <th className="px-4 py-3">Google Sheet</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredQueries.map((item) => (
                      <tr key={item.queryId} className="align-top hover:bg-slate-50/70">
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <p className="font-mono text-xs font-semibold text-slate-950">{item.queryId}</p>
                          <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                            {new Date(item.createdAt).toLocaleDateString()}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 max-w-xs">
                          <p className="font-semibold text-slate-950">{item.customerName}</p>
                          <p className="mt-0.5 text-xs text-slate-700">
                            {item.phone} · {item.email}
                          </p>
                          <p className="mt-0.5 text-xs text-slate-500">{item.siteAddress}</p>
                          {item.message && (
                            <p className="mt-1 text-xs italic text-slate-600">"{item.message}"</p>
                          )}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <p className="font-medium text-slate-950">
                            {item.generatorName} × {item.quantity}
                          </p>
                          <p className="mt-0.5 font-mono text-xs tabular-nums text-slate-600">
                            {item.startDate} → {item.endDate} ({item.days}d)
                          </p>
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono font-semibold tabular-nums text-slate-950 whitespace-nowrap">
                          {formatRupees(item.estimatedTotal)}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap text-xs">
                          {item.savedToSheet ? (
                            <span className="font-semibold text-emerald-700">Saved to Sheet</span>
                          ) : dashboard?.sheetConnected ? (
                            <button
                              type="button"
                              disabled={retryingId === item.queryId}
                              onClick={() => void handleRetrySync(item.queryId)}
                              className="font-semibold text-amber-700 underline hover:text-amber-800 disabled:opacity-50"
                            >
                              {retryingId === item.queryId ? 'Syncing...' : 'Sync to Sheet'}
                            </button>
                          ) : (
                            <span className="text-slate-500">Not synced</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <select
                            aria-label={`Status for ${item.queryId}`}
                            value={item.status}
                            onChange={(e) =>
                              void handleStatusChange(item.queryId, e.target.value as QueryLeadStatus)
                            }
                            className={`rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold focus:border-amber-600 focus:outline-none ${getStatusColorClass(
                              item.status
                            )}`}
                          >
                            {STATUS_OPTIONS.map((opt) => (
                              <option key={opt} value={opt} className="text-slate-900">
                                {opt}
                              </option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : activeTab === 'catalog' ? (
          <OwnerCatalogManager
            ownerToken={ownerToken}
            catalog={dashboard?.catalog ?? []}
            onCatalogUpdated={(nextCatalog, notice) => {
              setDashboard((prev) => (prev ? { ...prev, catalog: nextCatalog } : prev));
              setBanner({ text: notice, tone: 'info' });
            }}
            onError={(message) => setBanner({ text: message, tone: 'error' })}
          />
        ) : activeTab === 'security' ? (
          dashboard?.security ? (
            <OwnerSecurityPanel
              ownerToken={ownerToken}
              security={dashboard.security}
              onTokenRotated={(nextToken, notice) => {
                onSetOwnerToken(nextToken);
                setBanner({ text: notice, tone: 'info' });
              }}
              onForceSignOut={(notice) => {
                onSetOwnerToken(null);
                setDashboard(null);
                setBanner(null);
                setAuthError(notice);
              }}
              onRefreshDashboard={(notice) => {
                if (notice) setBanner({ text: notice, tone: 'info' });
                void loadDashboard(ownerToken);
              }}
              onError={(message) => setBanner({ text: message, tone: 'error' })}
            />
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
              Loading security details...
            </div>
          )
        ) : (
          /* Owner Tab 3: Google Sheets Setup */
          <div className="space-y-6">
            <div className="border-b border-slate-200 pb-5">
              <p className="text-xs font-medium text-slate-500">Server-Wide Integration · Shared by All Customers</p>
              <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
                Google Sheets Connection
              </h1>
              <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-600">
                Connect your Google Sheet here once. Booking queries save to your{' '}
                <span className="font-mono text-xs">Queries</span> tab, and catalog edits automatically back up to a{' '}
                <span className="font-mono text-xs">Catalog</span> tab so changes survive server restarts.
              </p>
            </div>

            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
                <p className="text-xs font-semibold text-slate-500">01. Connect Web App URL</p>
                <h2 className="mt-1 text-lg font-bold text-slate-950">
                  {dashboard?.sheetConnected ? dashboard.sheetName : 'Link Your Google Sheet'}
                </h2>

                {dashboard?.sheetConnected ? (
                  <div className="mt-4 space-y-4 border-t border-slate-200 pt-4 text-sm">
                    <div>
                      <p className="text-xs font-semibold text-emerald-700">
                        Active · All client booking queries save directly to Google Sheets
                      </p>
                      <p className="mt-1 font-mono text-xs text-slate-500 break-all">
                        {dashboard.useServerEnv
                          ? 'Managed via SHEETS_WEBAPP_URL server secret'
                          : dashboard.sheetUrlPreview}
                      </p>
                    </div>
                    {!dashboard.useServerEnv && (
                      <button
                        type="button"
                        onClick={() => void handleDisconnectSheet()}
                        className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        Disconnect Sheet
                      </button>
                    )}
                  </div>
                ) : (
                  <form onSubmit={handleConnectSheet} noValidate className="mt-4 space-y-3">
                    <label htmlFor="owner-webapp-url" className="block text-xs font-semibold text-slate-700">
                      Google Apps Script Web App URL (/exec)
                    </label>
                    <input
                      id="owner-webapp-url"
                      type="text"
                      inputMode="url"
                      placeholder="https://script.google.com/macros/s/.../exec"
                      value={urlInput}
                      onChange={(e) => {
                        setUrlInput(e.target.value);
                        if (sheetError) setSheetError(null);
                      }}
                      className="w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={isConnectingSheet}
                      className="w-full rounded-lg bg-amber-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
                    >
                      {isConnectingSheet ? 'Testing & Connecting...' : 'Save & Connect Sheet'}
                    </button>
                    {sheetError && (
                      <p
                        role="alert"
                        className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium leading-relaxed text-red-800"
                      >
                        {sheetError}
                      </p>
                    )}
                  </form>
                )}
              </section>

              <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold text-slate-500">02. One-Time Free Script</p>
                    <h2 className="mt-1 text-lg font-bold text-slate-950">Google Sheet Bridge Script</h2>
                  </div>
                  <button
                    type="button"
                    onClick={handleCopyScript}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                  >
                    {copyState === 'copied' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                        <span>Copied Script</span>
                      </>
                    ) : copyState === 'manual' ? (
                      <span>Selected — Press Ctrl+C</span>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Copy Script</span>
                      </>
                    )}
                  </button>
                </div>

                <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm text-slate-600">
                  <li>
                    Open your Google Sheet and click <span className="font-semibold text-slate-900">Extensions → Apps Script</span>.
                  </li>
                  <li>
                    Replace the starter code with the script below and click <span className="font-semibold text-slate-900">Save</span>.
                  </li>
                  <li>
                    Click <span className="font-semibold text-slate-900">Deploy → New deployment → Web app</span>, set{' '}
                    <span className="font-semibold text-slate-900">Execute as: Me</span> and{' '}
                    <span className="font-semibold text-slate-900">Who has access: Anyone</span>, then paste the{' '}
                    <span className="font-mono text-xs">/exec</span> URL into Step 01.
                  </li>
                </ol>

                <pre
                  ref={codeRef}
                  className="mt-4 max-h-64 overflow-auto rounded-lg border border-slate-200 bg-slate-950 p-4 font-mono text-xs leading-relaxed text-slate-200 select-all"
                >
                  <code>{SIMPLE_APPS_SCRIPT_CODE}</code>
                </pre>
              </section>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
