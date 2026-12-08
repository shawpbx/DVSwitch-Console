import { useState } from 'react';
import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, Play, Radio, ShieldCheck, UserPlus } from 'lucide-react';
import type { ConsoleUserRole } from '../types/dvswitch';
import { setAuthToken } from '../lib/auth';

interface LoginViewProps {
  needsSetup: boolean;
  envManaged: boolean;
  demoMode?: boolean;
  consoleTitle?: string;
  landingTitle?: string;
  onBackToLanding?: () => void;
  onAuthenticated: (result: {
    username: string;
    role: ConsoleUserRole;
    allowedNodes: string[];
    allowAllNodes: boolean;
    allowWeatherAlerts?: boolean;
    weatherAllowAllNodes?: boolean;
    weatherAllowedNodes?: string[];
    stationConfigured: boolean;
    demoMode?: boolean;
  }) => void;
}

export function LoginView({
  needsSetup,
  envManaged,
  demoMode = false,
  consoleTitle = 'DVSwitch Console',
  landingTitle,
  onBackToLanding,
  onAuthenticated,
}: LoginViewProps) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDemoLogin = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/demo', { method: 'POST' });
      const body = (await res.json().catch(() => ({}))) as {
        token?: string;
        username?: string;
        role?: ConsoleUserRole;
        allowedNodes?: string[];
        allowAllNodes?: boolean;
        stationConfigured?: boolean;
        demoMode?: boolean;
        error?: string;
      };
      if (!res.ok || !body.token) {
        setError(body.error ?? 'Unable to start Live Demo session.');
        return;
      }
      setAuthToken(body.token);
      onAuthenticated({
        username: body.username ?? 'demo',
        role: 'admin',
        allowedNodes: [],
        allowAllNodes: true,
        allowWeatherAlerts: true,
        weatherAllowAllNodes: true,
        weatherAllowedNodes: [],
        stationConfigured: true,
        demoMode: true,
      });
    } catch {
      setError('Unable to reach the DVSwitch backend server.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanUser = username.trim();
    if (!cleanUser) {
      setError('Enter a username.');
      return;
    }
    if (!password) {
      setError('Enter a password.');
      return;
    }

    if (needsSetup) {
      if (password.length < 8) {
        setError('Admin password must be at least 8 characters.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: cleanUser, password }),
      });

      const body = (await res.json().catch(() => ({}))) as {
        token?: string;
        username?: string;
        role?: ConsoleUserRole;
        allowedNodes?: string[];
        allowAllNodes?: boolean;
        allowWeatherAlerts?: boolean;
        weatherAllowAllNodes?: boolean;
        weatherAllowedNodes?: string[];
        stationConfigured?: boolean;
        error?: string;
      };

      if (!res.ok || !body.token) {
        setError(body.error ?? (needsSetup ? 'Unable to initialize admin account.' : 'Invalid username or password.'));
        return;
      }

      setAuthToken(body.token);
      setPassword('');
      setConfirmPassword('');
      onAuthenticated({
        username: body.username ?? cleanUser,
        role: body.role === 'announcement_manager' ? 'announcement_manager' : 'admin',
        allowedNodes: Array.isArray(body.allowedNodes) ? body.allowedNodes : [],
        allowAllNodes: Boolean(body.allowAllNodes),
        allowWeatherAlerts: Boolean(body.allowWeatherAlerts),
        weatherAllowAllNodes: Boolean(body.weatherAllowAllNodes),
        weatherAllowedNodes: Array.isArray(body.weatherAllowedNodes) ? body.weatherAllowedNodes : [],
        stationConfigured: Boolean(body.stationConfigured),
      });
    } catch {
      setError('Unable to reach the DVSwitch backend server.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B0F14] text-[#EEF2F6] flex flex-col items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        {onBackToLanding && (
          <button
            type="button"
            onClick={onBackToLanding}
            className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8] hover:text-[#38BDF8] transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to {landingTitle?.trim() || 'Public Station Page'}</span>
          </button>
        )}

        {/* Console Brand Header */}
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-md border border-[#222B38] bg-[#11161D] text-[#38BDF8]">
            <Radio className="h-5 w-5" />
          </div>
          <div>
            <h1 className="font-display text-lg font-bold tracking-tight text-[#EEF2F6]">
              {consoleTitle}
            </h1>
            <p className="font-mono text-xs text-[#94A3B8]">
              Digital Voice Bridge &amp; AllStarLink 3 Controller
            </p>
          </div>
        </div>

        {/* Auth Card or Live Demo Sandbox Card */}
        {demoMode ? (
          <div className="rounded-md border border-[#F59E0B]/40 bg-[#11161D] p-6 space-y-5">
            <div className="border-b border-[#1E2734] pb-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#FCD34D]">
                <ShieldCheck className="h-4 w-4 text-[#F59E0B]" />
                <span>Live Demo Mode (Read-Only Sandbox)</span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[#94A3B8]">
                Explore the full DVSwitch &amp; AllStarLink 3 WebGUI with sample station data — no
                credentials required.
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-md border border-[#DC2626]/50 bg-[#261114] px-3.5 py-2.5 text-xs text-[#FCA5A5]"
              >
                {error}
              </div>
            )}

            <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-3.5 py-3 text-xs text-[#CBD5E1] space-y-1.5">
              <div className="font-medium text-[#EEF2F6]">Disabled in Sandbox:</div>
              <ul className="list-disc pl-4 space-y-1 text-[#94A3B8]">
                <li>Connecting or disconnecting AllStarLink nodes</li>
                <li>Tuning Digital Talkgroups or Reflectors (DMR, YSF, P25, NXDN, D-STAR)</li>
                <li>Live radio transmission (PTT) and RX/TX audio streams</li>
                <li>Saving configs, File Manager, Backups, and Remote Control</li>
              </ul>
            </div>

            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleDemoLogin()}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-[#D97706] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#B45309] disabled:opacity-50 transition-colors cursor-pointer"
            >
              <Play className="h-4 w-4" />
              <span>{submitting ? 'Opening Demo Console...' : 'Enter Live Demo Console'}</span>
            </button>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="rounded-md border border-[#222B38] bg-[#11161D] p-6 space-y-5"
          >
            <div className="border-b border-[#1E2734] pb-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#EEF2F6]">
                {needsSetup ? (
                  <>
                    <UserPlus className="h-4 w-4 text-[#38BDF8]" />
                    <span>Create Console Admin Account</span>
                  </>
                ) : (
                  <>
                    <Lock className="h-4 w-4 text-[#38BDF8]" />
                    <span>Operator Sign In</span>
                  </>
                )}
              </div>
              <p className="mt-1 text-xs text-[#94A3B8]">
                {needsSetup
                  ? 'Set an administrator username and password to secure this DVSwitch console before configuring your station.'
                  : envManaged
                  ? 'Authentication is managed by the server DVSWITCH_ADMIN_PASSWORD environment variable.'
                  : 'Sign in with your Administrator or Announcement Manager credentials.'}
              </p>
            </div>

            {error && (
              <div
                role="alert"
                className="rounded-md border border-[#DC2626]/50 bg-[#261114] px-3.5 py-2.5 text-xs text-[#FCA5A5]"
              >
                {error}
              </div>
            )}

            <div className="space-y-4">
              <div>
                <label htmlFor="login-username" className="block text-xs text-[#94A3B8]">
                  Username
                </label>
                <input
                  id="login-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="admin"
                  required
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="login-password" className="block text-xs text-[#94A3B8]">
                  Password
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete={needsSetup ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={needsSetup ? 'Minimum 8 characters' : 'Enter password'}
                    required
                    className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 pr-10 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#CBD5E1] cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {needsSetup && (
                <div>
                  <label htmlFor="login-confirm-password" className="block text-xs text-[#94A3B8]">
                    Confirm Password
                  </label>
                  <input
                    id="login-confirm-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter password"
                    required
                    className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
              )}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="flex w-full items-center justify-center gap-2 rounded-md bg-[#0284C7] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 transition-colors cursor-pointer"
            >
              {needsSetup ? (
                <>
                  <ShieldCheck className="h-4 w-4" />
                  <span>{submitting ? 'Creating Account...' : 'Create Admin Account & Continue'}</span>
                </>
              ) : (
                <>
                  <KeyRound className="h-4 w-4" />
                  <span>{submitting ? 'Signing In...' : 'Sign In to Console'}</span>
                </>
              )}
            </button>
          </form>
        )}

        <p className="text-center font-mono text-[11px] text-[#64748B]">
          {demoMode
            ? 'Read-only demo sessions expire automatically and never alter host settings.'
            : 'Session tokens are held in memory only and cleared on sign out.'}
        </p>
      </div>
    </div>
  );
}
