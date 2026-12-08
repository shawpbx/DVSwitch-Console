import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  ShieldCheck,
  ShieldOff,
  Terminal,
  Trash2,
} from 'lucide-react';
import type {
  UfwActionResult,
  UfwExpectedRule,
  UfwProto,
  UfwStatusResponse,
} from '../types/dvswitch';
import { authFetch } from '../lib/auth';

interface UfwFirewallViewProps {
  onNotice?: (message: string) => void;
}

const CATEGORY_LABELS: Record<UfwExpectedRule['category'], string> = {
  system: 'System / SSH',
  webui: 'WebUI & SSL',
  asl3: 'AllStarLink 3',
  dvswitch: 'DVSwitch',
  reflectors: 'Reflectors',
  pbx: 'Internal PBX',
};

export function UfwFirewallView({ onNotice }: UfwFirewallViewProps) {
  const [status, setStatus] = useState<UfwStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<UfwActionResult | null>(null);
  const [showRawStatus, setShowRawStatus] = useState(false);

  // Custom rule form state
  const [customPort, setCustomPort] = useState('');
  const [customProto, setCustomProto] = useState<UfwProto>('udp');
  const [customAction, setCustomAction] = useState<'allow' | 'deny'>('allow');
  const [customFrom, setCustomFrom] = useState('');
  const [customComment, setCustomComment] = useState('');

  const fetchStatus = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/firewall/ufw/status');
      const data = (await res.json().catch(() => ({}))) as UfwStatusResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error ?? `HTTP ${res.status}`);
      }
      setStatus(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check UFW firewall status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchStatus();
  }, [fetchStatus]);

  const handleSyncMissing = async (enableUfw: boolean) => {
    setBusyAction(enableUfw ? 'sync-enable' : 'sync');
    setError(null);
    try {
      const res = await authFetch('/api/firewall/ufw/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ installIfMissing: true, enableUfw }),
      });
      const data = (await res.json().catch(() => ({}))) as UfwActionResult;
      if (data.status) setStatus(data.status);
      setLastResult(data);
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? 'Failed to update UFW firewall rules.');
      } else {
        onNotice?.(data.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update firewall rules.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAllowSingleExpected = async (rule: UfwExpectedRule) => {
    setBusyAction(`allow:${rule.id}`);
    setError(null);
    try {
      const res = await authFetch('/api/firewall/ufw/rule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          portSpec: rule.portSpec,
          proto: rule.proto,
          action: 'allow',
          from: 'any',
          comment: rule.comment,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as UfwActionResult;
      if (data.status) setStatus(data.status);
      setLastResult(data);
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? 'Failed to allow port.');
      } else {
        onNotice?.(data.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add firewall rule.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAddCustomRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPort.trim()) {
      setError('Enter a port (e.g. 4569) or port range (e.g. 5198:5199).');
      return;
    }
    setBusyAction('add-custom');
    setError(null);
    try {
      const res = await authFetch('/api/firewall/ufw/rule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          portSpec: customPort.trim(),
          proto: customProto,
          action: customAction,
          from: customFrom.trim() || 'any',
          comment: customComment.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as UfwActionResult;
      if (data.status) setStatus(data.status);
      setLastResult(data);
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? 'Failed to add firewall rule.');
      } else {
        setCustomPort('');
        setCustomFrom('');
        setCustomComment('');
        onNotice?.(data.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add firewall rule.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeleteRule = async (ruleNum: number) => {
    setBusyAction(`delete:${ruleNum}`);
    setError(null);
    try {
      const res = await authFetch(`/api/firewall/ufw/rule/${ruleNum}`, {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => ({}))) as UfwActionResult;
      if (data.status) setStatus(data.status);
      setLastResult(data);
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? 'Failed to delete UFW rule.');
      } else {
        onNotice?.(data.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete firewall rule.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleUfw = async (enable: boolean) => {
    setBusyAction('toggle');
    setError(null);
    try {
      const res = await authFetch('/api/firewall/ufw/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: enable }),
      });
      const data = (await res.json().catch(() => ({}))) as UfwActionResult;
      if (data.status) setStatus(data.status);
      setLastResult(data);
      if (!res.ok || !data.ok) {
        setError(data.error ?? data.message ?? `Failed to ${enable ? 'enable' : 'disable'} UFW.`);
      } else {
        onNotice?.(data.message);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle UFW state.');
    } finally {
      setBusyAction(null);
    }
  };

  const busy = busyAction !== null;

  return (
    <div className="space-y-6">
      {/* Header & Primary Status / Actions */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2">
              {status?.active ? (
                <ShieldCheck className="h-5 w-5 text-[#22C55E]" />
              ) : (
                <ShieldAlert className="h-5 w-5 text-[#F59E0B]" />
              )}
              <h2 className="text-base font-semibold text-[#EEF2F6]">
                UFW Firewall Checker &amp; Rule Updater
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-[#94A3B8]">
              Audits your live Debian UFW rules against all configured AllStarLink 3, DVSwitch, Reflector, Caddy SSL (80/443), and WebGUI ports. SSH ports ({(status?.sshPorts ?? [22]).join(', ')}/tcp) are always protected first to prevent lockout.
            </p>
            {status && (
              <div className="pt-1 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs tabular-nums">
                <span>
                  UFW:{' '}
                  <span
                    className={
                      !status.installed
                        ? 'text-[#EF4444]'
                        : status.active
                        ? 'text-[#22C55E]'
                        : 'text-[#F59E0B]'
                    }
                  >
                    {!status.installed ? 'Not Installed' : status.active ? 'Active' : 'Inactive'}
                  </span>
                </span>
                <span className="text-[#94A3B8]">
                  Required ports:{' '}
                  <span className={status.missingCount === 0 ? 'text-[#22C55E]' : 'text-[#F59E0B]'}>
                    {status.openCount} / {status.expectedRules.length} open
                  </span>
                  {status.missingCount > 0 ? ` (${status.missingCount} missing)` : ''}
                </span>
                <span className="text-[#64748B]">
                  Policy: {status.defaultIncoming} · {status.defaultOutgoing}
                </span>
                <span className="text-[#64748B]">
                  Mode: {status.mode === 'live-debian' ? 'Live Debian' : 'Workbench Preview'}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={loading || busy}
              onClick={() => void fetchStatus()}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#38BDF8]' : ''}`} />
              <span>{loading ? 'Checking...' : 'Re-check UFW'}</span>
            </button>

            <button
              type="button"
              disabled={loading || busy}
              onClick={() => void handleSyncMissing(false)}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-40 cursor-pointer"
            >
              <Shield className="h-3.5 w-3.5" />
              <span>
                {busyAction === 'sync'
                  ? 'Updating Rules...'
                  : status && status.missingCount > 0
                  ? `Update Firewall Rules (${status.missingCount})`
                  : 'Sync Firewall Rules'}
              </span>
            </button>

            {status && status.installed && !status.active && (
              <button
                type="button"
                disabled={loading || busy}
                onClick={() => void handleSyncMissing(true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#22C55E]/50 bg-[#0D2118] px-3 py-2 text-xs font-medium text-[#86EFAC] hover:border-[#22C55E] disabled:opacity-40 cursor-pointer"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>
                  {busyAction === 'sync-enable' ? 'Enabling...' : 'Sync & Enable UFW'}
                </span>
              </button>
            )}

            {status && status.installed && status.active && (
              <button
                type="button"
                disabled={loading || busy}
                onClick={() => void handleToggleUfw(false)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#FCA5A5] hover:border-[#EF4444] disabled:opacity-40 cursor-pointer"
              >
                <ShieldOff className="h-3.5 w-3.5" />
                <span>{busyAction === 'toggle' ? 'Working...' : 'Disable UFW'}</span>
              </button>
            )}
          </div>
        </div>

        {status?.warning && (
          <div className="flex items-start gap-2.5 rounded-md border border-[#F59E0B]/40 bg-[#231A0B] px-3.5 py-2.5 text-xs text-[#FCD34D]">
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
            <span>{status.warning}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-md border border-[#DC2626]/50 bg-[#261114] px-3.5 py-2.5 text-xs text-[#FCA5A5]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-[#F87171]" />
            <span>{error}</span>
          </div>
        )}

        {lastResult && lastResult.ok && (
          <div className="rounded-md border border-[#16A34A]/40 bg-[#0D2118] px-3.5 py-2.5 text-xs text-[#BBF7D0] space-y-1.5">
            <div className="flex items-center gap-2 font-semibold text-[#DCFCE7]">
              <CheckCircle2 className="h-4 w-4 text-[#22C55E] shrink-0" />
              <span>{lastResult.message}</span>
            </div>
            {lastResult.steps.length > 0 && (
              <ul className="space-y-0.5 pl-6 font-mono text-[11px] text-[#86EFAC]">
                {lastResult.steps.map((step, idx) => (
                  <li key={idx}>• {step}</li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Recommended Rules Audit Table */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[#EEF2F6]">
              Required Ports Check (From Current Configuration)
            </h3>
            <p className="text-xs text-[#94A3B8]">
              Automatically derived from your active modules, ASL3 IAX2/EchoLink, DVSwitch remote USRP bridges, DVReflectors, Analog_Reflector, and Port-443 Caddy SSL.
            </p>
          </div>
          {status && (
            <span className="font-mono text-[11px] text-[#64748B] tabular-nums">
              Checked {new Date(status.checkedAt).toLocaleTimeString()}
            </span>
          )}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#1E2734] bg-[#0B0F14]/70 text-[11px] uppercase tracking-wider text-[#64748B]">
                <th className="px-5 py-2.5 font-medium">Port / Proto</th>
                <th className="px-4 py-2.5 font-medium">Category</th>
                <th className="px-4 py-2.5 font-medium">Service</th>
                <th className="px-4 py-2.5 font-medium">Purpose</th>
                <th className="px-4 py-2.5 font-medium">UFW Status</th>
                <th className="px-5 py-2.5 font-medium text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A222E]">
              {!status || status.expectedRules.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-5 py-6 text-center text-[#64748B]">
                    {loading ? 'Checking UFW firewall rules...' : 'No expected firewall rules detected.'}
                  </td>
                </tr>
              ) : (
                status.expectedRules.map((rule) => {
                  const busyRule = busyAction === `allow:${rule.id}`;
                  return (
                    <tr key={rule.id} className="hover:bg-[#141B24]/60">
                      <td className="px-5 py-3 font-mono font-semibold text-[#EEF2F6] tabular-nums whitespace-nowrap">
                        {rule.portSpec}/{rule.proto}
                      </td>
                      <td className="px-4 py-3 text-[#94A3B8] whitespace-nowrap">
                        {CATEGORY_LABELS[rule.category]}
                      </td>
                      <td className="px-4 py-3 font-medium text-[#EEF2F6] whitespace-nowrap">
                        {rule.service}
                      </td>
                      <td className="px-4 py-3 text-[#94A3B8]">{rule.reason}</td>
                      <td className="px-4 py-3 font-mono whitespace-nowrap">
                        {rule.status === 'open' ? (
                          <span className="text-[#22C55E]">
                            Open{rule.matchedRuleNum ? ` (#${rule.matchedRuleNum})` : ''}
                          </span>
                        ) : (
                          <span className="text-[#F59E0B]">Missing</span>
                        )}
                      </td>
                      <td className="px-5 py-3 text-right whitespace-nowrap">
                        {rule.status === 'open' ? (
                          <span className="font-mono text-[11px] text-[#64748B]">Allowed</span>
                        ) : (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleAllowSingleExpected(rule)}
                            className="inline-flex items-center gap-1 rounded border border-[#0284C7]/60 bg-[#0C2438] px-2.5 py-1 text-[11px] font-medium text-[#38BDF8] hover:border-[#38BDF8] disabled:opacity-40 cursor-pointer"
                          >
                            <Plus className="h-3 w-3" />
                            <span>{busyRule ? 'Adding...' : 'Allow Port'}</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Custom Rule Form + Active Rules Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Add Custom Rule */}
        <section className="lg:col-span-4 rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-4">
          <div className="border-b border-[#1E2734] pb-3">
            <h3 className="text-sm font-semibold text-[#EEF2F6]">Add Custom Firewall Rule</h3>
            <p className="mt-0.5 text-xs text-[#94A3B8]">
              Open or block a specific port, range, or source IP/subnet.
            </p>
          </div>

          <form onSubmit={(e) => void handleAddCustomRule(e)} className="space-y-3.5">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ufw-port" className="block text-xs text-[#94A3B8]">
                  Port or Range
                </label>
                <input
                  id="ufw-port"
                  type="text"
                  value={customPort}
                  onChange={(e) => setCustomPort(e.target.value)}
                  placeholder="4569 or 5198:5199"
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="ufw-proto" className="block text-xs text-[#94A3B8]">
                  Protocol
                </label>
                <select
                  id="ufw-proto"
                  value={customProto}
                  onChange={(e) => setCustomProto(e.target.value as UfwProto)}
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="udp">UDP</option>
                  <option value="tcp">TCP</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ufw-action" className="block text-xs text-[#94A3B8]">
                  Action
                </label>
                <select
                  id="ufw-action"
                  value={customAction}
                  onChange={(e) => setCustomAction(e.target.value as 'allow' | 'deny')}
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="allow">ALLOW</option>
                  <option value="deny">DENY</option>
                </select>
              </div>

              <div>
                <label htmlFor="ufw-from" className="block text-xs text-[#94A3B8]">
                  From IP / CIDR (Optional)
                </label>
                <input
                  id="ufw-from"
                  type="text"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  placeholder="any (or 192.168.1.0/24)"
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label htmlFor="ufw-comment" className="block text-xs text-[#94A3B8]">
                Comment (Optional)
              </label>
              <input
                id="ufw-comment"
                type="text"
                value={customComment}
                onChange={(e) => setCustomComment(e.target.value)}
                placeholder="e.g. Remote ASL USRP"
                className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-40 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{busyAction === 'add-custom' ? 'Applying Rule...' : 'Add UFW Rule'}</span>
            </button>
          </form>
        </section>

        {/* Active UFW Rules Table */}
        <section className="lg:col-span-8 rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] px-5 py-3.5">
            <div>
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                Active UFW Rules ({status?.activeRules.length ?? 0})
              </h3>
              <p className="text-xs text-[#94A3B8]">
                Live output of <code className="font-mono text-[#CBD5E1]">ufw status numbered</code>. Active SSH rules are protected from accidental deletion.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowRawStatus((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded border border-[#222B38] bg-[#0B0F14] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
            >
              <Terminal className="h-3 w-3 text-[#38BDF8]" />
              <span>{showRawStatus ? 'Hide Raw Output' : 'View Raw UFW Output'}</span>
            </button>
          </div>

          {showRawStatus && status && (
            <pre className="border-b border-[#1E2734] bg-[#0B0F14] p-4 font-mono text-[11px] leading-relaxed text-[#CBD5E1] overflow-x-auto max-h-60">
              {status.rawStatus}
            </pre>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#1E2734] bg-[#0B0F14]/70 text-[11px] uppercase tracking-wider text-[#64748B]">
                  <th className="px-4 py-2.5 font-medium">#</th>
                  <th className="px-4 py-2.5 font-medium">To</th>
                  <th className="px-4 py-2.5 font-medium">Action</th>
                  <th className="px-4 py-2.5 font-medium">From</th>
                  <th className="px-4 py-2.5 font-medium">Comment</th>
                  <th className="px-4 py-2.5 font-medium text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1A222E]">
                {!status || status.activeRules.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-6 text-center text-[#64748B]">
                      {loading ? 'Loading UFW rules...' : 'No UFW rules currently configured.'}
                    </td>
                  </tr>
                ) : (
                  status.activeRules.map((rule) => {
                    const isDeleting = busyAction === `delete:${rule.num}`;
                    const isAllow = /\bALLOW\b/i.test(rule.action);
                    const isDeny = /\b(DENY|REJECT)\b/i.test(rule.action);
                    return (
                      <tr key={rule.num} className="hover:bg-[#141B24]/60">
                        <td className="px-4 py-2.5 font-mono text-[#64748B] tabular-nums">
                          {rule.num}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[#EEF2F6] whitespace-nowrap">
                          {rule.to}
                        </td>
                        <td
                          className={`px-4 py-2.5 font-mono whitespace-nowrap ${
                            isAllow
                              ? 'text-[#22C55E]'
                              : isDeny
                              ? 'text-[#EF4444]'
                              : 'text-[#CBD5E1]'
                          }`}
                        >
                          {rule.action}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[#94A3B8] whitespace-nowrap">
                          {rule.from}
                        </td>
                        <td className="px-4 py-2.5 text-[#94A3B8]">{rule.comment || '—'}</td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteRule(rule.num)}
                            aria-label={`Delete UFW rule ${rule.num}`}
                            className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#FCA5A5] hover:border-[#EF4444] disabled:opacity-40 cursor-pointer"
                          >
                            <Trash2 className="h-3 w-3" />
                            <span>{isDeleting ? '...' : 'Delete'}</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
