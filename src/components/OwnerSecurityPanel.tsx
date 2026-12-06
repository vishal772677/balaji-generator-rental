import { FormEvent, useState } from 'react';
import { Check, Eye, EyeOff, KeyRound, LogOut, ShieldCheck } from 'lucide-react';
import { OwnerSecuritySummary } from '../types';
import {
  changeOwnerPasscode,
  revokeAllOwnerSessions,
  revokeOwnerSession,
} from '../services/googleSheets';
import { evaluatePasscodeStrength } from '../utils/ownerSecurity';

interface OwnerSecurityPanelProps {
  ownerToken: string;
  security: OwnerSecuritySummary;
  onTokenRotated: (nextToken: string, notice: string) => void;
  onForceSignOut: (notice: string) => void;
  onRefreshDashboard: (notice?: string) => void;
  onError: (message: string) => void;
}

function getStrengthBarColor(score: number): string {
  if (score >= 4) return 'bg-emerald-600';
  if (score === 3) return 'bg-emerald-500';
  if (score === 2) return 'bg-amber-500';
  return 'bg-red-500';
}

function getOutcomeClass(outcome: 'success' | 'warning' | 'blocked'): string {
  if (outcome === 'blocked') return 'text-red-700 font-semibold';
  if (outcome === 'warning') return 'text-amber-700 font-semibold';
  return 'text-emerald-700 font-semibold';
}

function getOutcomeLabel(outcome: 'success' | 'warning' | 'blocked'): string {
  if (outcome === 'blocked') return 'Blocked';
  if (outcome === 'warning') return 'Warning';
  return 'Verified';
}

export function OwnerSecurityPanel({
  ownerToken,
  security,
  onTokenRotated,
  onForceSignOut,
  onRefreshDashboard,
  onError,
}: OwnerSecurityPanelProps) {
  const [currentPasscode, setCurrentPasscode] = useState('');
  const [newPasscode, setNewPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [showPasscodes, setShowPasscodes] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [isUpdatingPasscode, setIsUpdatingPasscode] = useState(false);

  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [isRevokingAll, setIsRevokingAll] = useState(false);

  const strength = evaluatePasscodeStrength(newPasscode);

  const handleChangePasscode = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!currentPasscode.trim()) {
      setFormError('Enter your current owner passcode.');
      return;
    }
    if (!strength.valid) {
      setFormError(strength.error ?? 'Choose a stronger new passcode.');
      return;
    }
    if (newPasscode !== confirmPasscode) {
      setFormError('New passcodes do not match.');
      return;
    }

    setIsUpdatingPasscode(true);
    try {
      const res = await changeOwnerPasscode(ownerToken, currentPasscode, newPasscode.trim());
      setCurrentPasscode('');
      setNewPasscode('');
      setConfirmPasscode('');
      onTokenRotated(
        res.token,
        res.revokedOthers > 0
          ? `Passcode updated and ${res.revokedOthers} other active session(s) signed out.`
          : 'Owner passcode updated and session refreshed.'
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to update owner passcode.');
    } finally {
      setIsUpdatingPasscode(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    setRevokingId(sessionId);
    try {
      const res = await revokeOwnerSession(ownerToken, sessionId);
      if (res.revokedSelf) {
        onForceSignOut('You revoked your current session. Sign in again to continue.');
      } else {
        onRefreshDashboard(`Signed out session ${sessionId}.`);
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to revoke session.');
    } finally {
      setRevokingId(null);
    }
  };

  const handleSignOutAll = async (includeCurrent: boolean) => {
    setIsRevokingAll(true);
    try {
      const res = await revokeAllOwnerSessions(ownerToken, includeCurrent);
      if (includeCurrent) {
        onForceSignOut('Signed out all active owner sessions.');
      } else {
        onRefreshDashboard(
          res.revokedCount > 0
            ? `Signed out ${res.revokedCount} other active session(s).`
            : 'No other active sessions found.'
        );
      }
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to sign out sessions.');
    } finally {
      setIsRevokingAll(false);
    }
  };

  const otherSessionCount = security.sessions.filter((s) => !s.isCurrent).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-5">
        <div>
          <p className="text-xs font-medium text-slate-500">
            Access Controls · Auto-Locks After {security.idleTimeoutMinutes} Min Idle
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">Portal Security</h1>
          <p className="mt-1 text-sm text-slate-600">
            Update your owner passcode, monitor signed-in browsers, and review recent sign-in activity.
          </p>
        </div>

        <button
          type="button"
          disabled={isRevokingAll}
          onClick={() => void handleSignOutAll(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-red-200 bg-white px-4 py-2 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isRevokingAll ? 'Signing Out...' : 'Sign Out All Devices'}</span>
        </button>
      </div>

      {/* Security Protections Overview */}
      <section className="grid grid-cols-1 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white sm:grid-cols-2 lg:grid-cols-4 sm:divide-y-0 sm:divide-x">
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500">Passcode Protection</p>
          <p className="mt-1 text-sm font-semibold text-slate-950">
            {security.envPasscodeActive ? 'Server Secret (Locked)' : 'Strong Salted Hash'}
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500">Inactivity Auto-Lock</p>
          <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-950">
            {security.idleTimeoutMinutes} min idle · {security.maxSessionHours}h max
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500">Sign-In Lockout</p>
          <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-950">
            {security.maxFailedAttempts} failed tries → Lock
          </p>
        </div>
        <div className="px-5 py-4">
          <p className="text-xs font-medium text-slate-500">Active Owner Sessions</p>
          <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-emerald-700">
            {security.sessions.length} signed in
          </p>
        </div>
      </section>

      {/* Change Passcode + Active Sessions */}
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Left: Change Owner Passcode */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <KeyRound className="h-4 w-4 text-slate-700" aria-hidden="true" />
              <h2 className="text-base font-bold text-slate-950">Change Owner Passcode</h2>
            </div>
            {!security.envPasscodeActive && (
              <button
                type="button"
                onClick={() => setShowPasscodes((prev) => !prev)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900"
              >
                {showPasscodes ? (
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
            )}
          </div>

          {security.envPasscodeActive ? (
            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
              <p className="font-semibold text-slate-900">Managed by server secret</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                Your passcode is set via <span className="font-mono">OWNER_PASSCODE</span> in server environment
                settings. To rotate it, update that secret and restart the app.
              </p>
            </div>
          ) : (
            <form onSubmit={handleChangePasscode} noValidate className="mt-4 space-y-4">
              <div>
                <label htmlFor="sec-current-passcode" className="block text-xs font-semibold text-slate-700">
                  Current Passcode
                </label>
                <input
                  id="sec-current-passcode"
                  type={showPasscodes ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter current passcode"
                  value={currentPasscode}
                  onChange={(e) => {
                    setCurrentPasscode(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="sec-new-passcode" className="block text-xs font-semibold text-slate-700">
                  New Strong Passcode
                </label>
                <input
                  id="sec-new-passcode"
                  type={showPasscodes ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="At least 8 chars with letters & numbers"
                  value={newPasscode}
                  onChange={(e) => {
                    setNewPasscode(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                />

                {newPasscode.length > 0 && (
                  <div className="mt-2 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-slate-500">Strength</span>
                      <span className="font-semibold text-slate-800">{strength.label}</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      {[1, 2, 3, 4].map((step) => (
                        <div
                          key={step}
                          className={`h-1.5 rounded-full ${
                            strength.score >= step ? getStrengthBarColor(strength.score) : 'bg-slate-200'
                          }`}
                        />
                      ))}
                    </div>
                    <ul className="space-y-1 text-xs text-slate-600">
                      <li className="flex items-center gap-1.5">
                        <Check
                          className={`h-3.5 w-3.5 ${
                            strength.checks.minLength ? 'text-emerald-600' : 'text-slate-300'
                          }`}
                          aria-hidden="true"
                        />
                        <span>At least 8 characters</span>
                      </li>
                      <li className="flex items-center gap-1.5">
                        <Check
                          className={`h-3.5 w-3.5 ${
                            strength.checks.hasLetter && strength.checks.hasNumber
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

              <div>
                <label htmlFor="sec-confirm-passcode" className="block text-xs font-semibold text-slate-700">
                  Confirm New Passcode
                </label>
                <input
                  id="sec-confirm-passcode"
                  type={showPasscodes ? 'text' : 'password'}
                  autoComplete="new-password"
                  placeholder="Re-enter new passcode"
                  value={confirmPasscode}
                  onChange={(e) => {
                    setConfirmPasscode(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
                />
              </div>

              {formError && (
                <p
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-800"
                >
                  {formError}
                </p>
              )}

              <button
                type="submit"
                disabled={isUpdatingPasscode}
                className="w-full rounded-lg bg-slate-950 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {isUpdatingPasscode ? 'Updating Passcode...' : 'Update Passcode & Refresh Session'}
              </button>
              <p className="text-xs text-slate-500">
                Updating your passcode automatically signs out any other browsers logged into this portal.
              </p>
            </form>
          )}
        </section>

        {/* Right: Active Sessions */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-4 w-4 text-slate-700" aria-hidden="true" />
              <h2 className="text-base font-bold text-slate-950">Active Owner Sessions</h2>
            </div>

            {otherSessionCount > 0 && (
              <button
                type="button"
                disabled={isRevokingAll}
                onClick={() => void handleSignOutAll(false)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Sign Out {otherSessionCount} Other Device{otherSessionCount === 1 ? '' : 's'}
              </button>
            )}
          </div>

          <p className="mt-1 text-xs text-slate-600">
            Sessions are stored only in browser memory and expire after {security.idleTimeoutMinutes} minutes of
            inactivity or {security.maxSessionHours} hours total.
          </p>

          <div className="mt-4 divide-y divide-slate-200 border-t border-slate-200">
            {security.sessions.map((session) => (
              <div key={session.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5 text-sm">
                <div>
                  <div className="flex items-center gap-2">
                    <p className="font-semibold text-slate-950">{session.deviceLabel}</p>
                    {session.isCurrent && (
                      <span className="text-xs font-semibold text-emerald-700">· Current session</span>
                    )}
                  </div>
                  <p className="mt-0.5 font-mono text-xs text-slate-500">
                    {session.id} · {session.ipMasked} · Active {new Date(session.lastActivityAt).toLocaleTimeString()}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={revokingId === session.id}
                  onClick={() => void handleRevokeSession(session.id)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700 disabled:opacity-50 whitespace-nowrap"
                >
                  {revokingId === session.id
                    ? 'Revoking...'
                    : session.isCurrent
                      ? 'Lock Session'
                      : 'Revoke'}
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Recent Security Activity Log */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-base font-bold text-slate-950">Recent Security Activity</h2>
          <p className="mt-0.5 text-xs text-slate-600">
            Tracks sign-ins, failed passcode attempts, lockouts, and catalog or sheet changes.
          </p>
        </div>

        {security.auditLog.length === 0 ? (
          <p className="px-6 py-8 text-center text-sm text-slate-500">No security activity recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th className="px-5 py-3">Time</th>
                  <th className="px-5 py-3">Event</th>
                  <th className="px-5 py-3">Details</th>
                  <th className="px-5 py-3">Source</th>
                  <th className="px-5 py-3">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {security.auditLog.map((event) => (
                  <tr key={event.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                      {new Date(event.timestamp).toLocaleTimeString()}
                    </td>
                    <td className="px-5 py-3 font-semibold text-slate-900 whitespace-nowrap">{event.action}</td>
                    <td className="px-5 py-3 text-slate-600">{event.detail}</td>
                    <td className="px-5 py-3 font-mono text-slate-500 whitespace-nowrap">{event.ipMasked}</td>
                    <td className={`px-5 py-3 whitespace-nowrap ${getOutcomeClass(event.outcome)}`}>
                      {getOutcomeLabel(event.outcome)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
