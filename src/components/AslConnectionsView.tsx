import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Link2,
  Link2Off,
  Radio,
  RefreshCw,
  Server,
  Unlink,
} from 'lucide-react';
import type {
  AllStarConfig,
  AslConnectionsResponse,
  AslNodeConnectionStatus,
  BridgeConfig,
} from '../types/dvswitch';
import { authFetch } from '../lib/auth';

interface AslConnectionsViewProps {
  allstar: AllStarConfig;
  bridges: BridgeConfig[];
  isLiveHost: boolean;
  onNotify?: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export const AslConnectionsView: React.FC<AslConnectionsViewProps> = ({
  allstar,
  bridges,
  isLiveHost,
  onNotify,
}) => {
  const [data, setData] = useState<AslConnectionsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [targetInputs, setTargetInputs] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const fetchConnections = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await authFetch('/api/allstar/connections');
      const payload = (await res.json()) as AslConnectionsResponse & { error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'Failed to query ASL connections');
      }
      setData(payload);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchConnections(false);
  }, [fetchConnections, allstar.nodes?.length, bridges.length]);

  useEffect(() => {
    if (!autoRefresh) return;
    const id = window.setInterval(() => {
      void fetchConnections(true);
    }, 10000);
    return () => window.clearInterval(id);
  }, [autoRefresh, fetchConnections]);

  const handleLinkAction = async (
    localNode: string,
    action: 'connect' | 'permanent-connect' | 'monitor' | 'disconnect' | 'disconnect-all',
    targetNode?: string
  ) => {
    const cleanTarget = (targetNode ?? targetInputs[localNode] ?? '').replace(/\D/g, '').trim();
    if (action !== 'disconnect-all' && !cleanTarget) {
      onNotify?.('Enter a target ASL node number first.', 'error');
      return;
    }

    const opKey = `${localNode}:${action}:${cleanTarget}`;
    setBusyKey(opKey);
    try {
      const res = await authFetch('/api/allstar/connections/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          localNode,
          targetNode: action === 'disconnect-all' ? undefined : cleanTarget,
          action,
        }),
      });
      const payload = (await res.json()) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok) {
        throw new Error(payload.error || 'ASL link action failed');
      }
      onNotify?.(payload.message || 'Command sent to Asterisk.', 'success');
      if (action !== 'disconnect' && action !== 'disconnect-all') {
        setTargetInputs((prev) => ({ ...prev, [localNode]: '' }));
      }
      window.setTimeout(() => {
        void fetchConnections(true);
      }, 900);
    } catch (err) {
      onNotify?.((err as Error).message, 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const nodes: AslNodeConnectionStatus[] = data?.nodes ?? [];
  const totalConnectedPeers = nodes.reduce((sum, n) => sum + n.connectedNodes.length, 0);
  const privateCount = nodes.filter((n) => n.isPrivate).length;
  const publicCount = nodes.length - privateCount;

  return (
    <div className="space-y-5">
      {/* Header & Controls */}
      <div className="bg-[#11161D] border border-[#222B38] rounded-xl p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <Link2 className="w-5 h-5 text-[#38BDF8]" />
              <h2 className="text-base font-semibold text-[#E6EDF3]">ASL Connections</h2>
            </div>
            <p className="text-xs text-[#8B98A5] mt-1">
              Live view of all configured AllStarLink 3 nodes (public and Analog_Bridge private USRP nodes) and their currently linked peers.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0B0F14] border border-[#222B38] text-xs text-[#E6EDF3] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoRefresh}
                onChange={(e) => setAutoRefresh(e.target.checked)}
                className="accent-[#38BDF8]"
              />
              Auto-refresh (10s)
            </label>
            <button
              type="button"
              onClick={() => void fetchConnections(false)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A222D] hover:bg-[#222B38] border border-[#2D3848] text-xs font-medium text-[#E6EDF3] disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>

        {/* Metrics Strip */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-4 pt-4 border-t border-[#222B38]">
          <div className="bg-[#0B0F14] border border-[#1E2631] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] text-[#8B98A5] uppercase tracking-wide">Total ASL Nodes</div>
            <div className="text-xl font-semibold text-[#E6EDF3] tabular-nums mt-0.5">{nodes.length}</div>
          </div>
          <div className="bg-[#0B0F14] border border-[#1E2631] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] text-[#8B98A5] uppercase tracking-wide">Public / Private</div>
            <div className="text-xl font-semibold text-[#E6EDF3] tabular-nums mt-0.5">
              {publicCount} <span className="text-xs font-normal text-[#8B98A5]">/</span> {privateCount}
            </div>
          </div>
          <div className="bg-[#0B0F14] border border-[#1E2631] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] text-[#8B98A5] uppercase tracking-wide">Active Peer Links</div>
            <div className="text-xl font-semibold text-[#38BDF8] tabular-nums mt-0.5">{totalConnectedPeers}</div>
          </div>
          <div className="bg-[#0B0F14] border border-[#1E2631] rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] text-[#8B98A5] uppercase tracking-wide">Last Poll</div>
            <div className="text-xs font-mono text-[#E6EDF3] tabular-nums mt-1.5">
              {data?.polledAt ? new Date(data.polledAt).toLocaleTimeString() : '—'}
            </div>
          </div>
        </div>

        {!isLiveHost && (
          <div className="mt-3 text-xs text-[#8B98A5] bg-[#0B0F14] border border-[#222B38] rounded-lg px-3 py-2">
            Workbench preview mode — on your live Debian 13 ASL3 host, connected nodes are polled directly via Asterisk{' '}
            <code className="font-mono text-[#E6EDF3]">rpt lstats</code> / <code className="font-mono text-[#E6EDF3]">rpt stats</code>.
          </div>
        )}
        {errorMsg && (
          <div className="mt-3 text-xs text-[#F87171] bg-[#2A1519] border border-[#5B212A] rounded-lg px-3 py-2">
            {errorMsg}
          </div>
        )}
      </div>

      {/* Nodes List */}
      {nodes.length === 0 ? (
        <div className="bg-[#11161D] border border-[#222B38] rounded-xl p-8 text-center">
          <Server className="w-8 h-8 text-[#8B98A5] mx-auto mb-2.5 opacity-60" />
          <p className="text-sm font-medium text-[#E6EDF3]">No AllStarLink nodes configured yet</p>
          <p className="text-xs text-[#8B98A5] mt-1">
            Add a public ASL3 node under ASL Configuration or create an Analog_Bridge instance to provision a private USRP node (1001–1899).
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {nodes.map((node) => {
            const targetVal = targetInputs[node.nodeNumber] ?? '';
            const isDisconnectingAll = busyKey === `${node.nodeNumber}:disconnect-all:`;

            return (
              <div
                key={node.nodeNumber}
                className="bg-[#11161D] border border-[#222B38] rounded-xl overflow-hidden"
              >
                {/* Node Row Header */}
                <div className="px-5 py-3.5 border-b border-[#222B38] flex flex-wrap items-center justify-between gap-3 bg-[#151C25]">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex items-center gap-2">
                      <Radio className="w-4 h-4 text-[#38BDF8]" />
                      <span className="font-mono text-base font-semibold text-[#E6EDF3] tabular-nums">
                        Node {node.nodeNumber}
                      </span>
                    </div>
                    <span className="text-xs text-[#8B98A5]">{node.label}</span>
                    <span className="text-[11px] font-mono text-[#8B98A5] border-l border-[#222B38] pl-3">
                      {node.isPrivate ? 'Private (Local/USRP)' : 'Public (Registered)'}
                    </span>
                    <span className="text-[11px] font-mono text-[#8B98A5] border-l border-[#222B38] pl-3">
                      {node.rxChannel}
                    </span>
                    {node.bridgeName && (
                      <span className="text-[11px] text-[#38BDF8] border-l border-[#222B38] pl-3">
                        Bridge: {node.bridgeName}
                        {node.bridgeEnabled === false ? ' (Disabled)' : ''}
                      </span>
                    )}
                    {node.startupMacro && (
                      <span className="text-[11px] font-mono text-[#8B98A5] border-l border-[#222B38] pl-3">
                        startup_macro={node.startupMacro}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono text-[#8B98A5] tabular-nums">
                      {node.connectedNodes.length} connected
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleLinkAction(node.nodeNumber, 'disconnect-all')}
                      disabled={isDisconnectingAll}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#2A1519] hover:bg-[#3A1C22] border border-[#5B212A] text-[11px] font-medium text-[#FCA5A5] disabled:opacity-50"
                      title="Disconnect all connected nodes on this ASL node (*76)"
                    >
                      <Unlink className="w-3 h-3" />
                      Disconnect All
                    </button>
                  </div>
                </div>

                {/* Connected Nodes Table */}
                <div className="p-4">
                  {node.queryError ? (
                    <div className="text-xs text-[#F59E0B] bg-[#241D11] border border-[#4D3B18] rounded-lg px-3 py-2 mb-3">
                      Query warning: {node.queryError}
                    </div>
                  ) : null}

                  {node.connectedNodes.length === 0 ? (
                    <div className="text-xs text-[#8B98A5] py-3 px-3 bg-[#0B0F14] border border-[#1E2631] rounded-lg flex items-center justify-between">
                      <span>No remote or local nodes currently linked to Node {node.nodeNumber}.</span>
                      <span className="font-mono text-[11px] text-[#64748B]">Idle</span>
                    </div>
                  ) : (
                    <div className="overflow-x-auto border border-[#1E2631] rounded-lg">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="bg-[#0B0F14] text-[#8B98A5] border-b border-[#1E2631]">
                            <th className="py-2 px-3 font-medium">Connected Node</th>
                            <th className="py-2 px-3 font-medium">Network</th>
                            <th className="py-2 px-3 font-medium">Peer IP</th>
                            <th className="py-2 px-3 font-medium">Direction</th>
                            <th className="py-2 px-3 font-medium">Mode</th>
                            <th className="py-2 px-3 font-medium">Elapsed</th>
                            <th className="py-2 px-3 font-medium">State</th>
                            <th className="py-2 px-3 font-medium text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#1E2631]">
                          {node.connectedNodes.map((peer) => {
                            const isDisconnecting =
                              busyKey === `${node.nodeNumber}:disconnect:${peer.nodeNumber}`;
                            return (
                              <tr
                                key={`${node.nodeNumber}-${peer.nodeNumber}`}
                                className="hover:bg-[#151C25]/70"
                              >
                                <td className="py-2 px-3 font-mono font-semibold text-[#E6EDF3] tabular-nums">
                                  {peer.nodeNumber}
                                </td>
                                <td className="py-2 px-3 text-[#8B98A5]">{peer.linkType}</td>
                                <td className="py-2 px-3 font-mono text-[#8B98A5] tabular-nums">
                                  {peer.ipAddress || '—'}
                                </td>
                                <td className="py-2 px-3 font-mono text-[#E6EDF3]">
                                  {peer.direction}
                                </td>
                                <td className="py-2 px-3 text-[#E6EDF3]">{peer.mode}</td>
                                <td className="py-2 px-3 font-mono text-[#8B98A5] tabular-nums">
                                  {peer.elapsed || '—'}
                                </td>
                                <td className="py-2 px-3">
                                  {peer.isKeyed ? (
                                    <span className="inline-flex items-center gap-1 text-[#22C55E] font-medium">
                                      <Activity className="w-3 h-3" />
                                      Keyed
                                    </span>
                                  ) : (
                                    <span className="text-[#8B98A5]">Linked</span>
                                  )}
                                </td>
                                <td className="py-2 px-3 text-right">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleLinkAction(
                                        node.nodeNumber,
                                        'disconnect',
                                        peer.nodeNumber
                                      )
                                    }
                                    disabled={isDisconnecting}
                                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#1A222D] hover:bg-[#2A1519] border border-[#2D3848] hover:border-[#5B212A] text-[11px] text-[#E6EDF3] hover:text-[#FCA5A5] disabled:opacity-50"
                                  >
                                    <Link2Off className="w-3 h-3" />
                                    Disconnect
                                  </button>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Quick Connect Bar */}
                  <div className="mt-3 pt-3 border-t border-[#1E2631] flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-[#8B98A5]">Link Node {node.nodeNumber} to:</span>
                    <input
                      type="text"
                      value={targetVal}
                      onChange={(e) =>
                        setTargetInputs((prev) => ({
                          ...prev,
                          [node.nodeNumber]: e.target.value.replace(/\D/g, '').slice(0, 7),
                        }))
                      }
                      placeholder="Target node (e.g. 55553 or 1001)"
                      className="w-48 px-2.5 py-1.5 rounded-md bg-[#0B0F14] border border-[#222B38] text-xs font-mono text-[#E6EDF3] placeholder:text-[#64748B] focus:outline-none focus:border-[#38BDF8]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleLinkAction(node.nodeNumber, 'connect')}
                      disabled={!targetVal || busyKey !== null}
                      className="px-2.5 py-1.5 rounded-md bg-[#38BDF8] hover:bg-[#0EA5E9] text-[#0B0F14] text-xs font-semibold disabled:opacity-40"
                    >
                      Connect (*3)
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLinkAction(node.nodeNumber, 'permanent-connect')}
                      disabled={!targetVal || busyKey !== null}
                      className="px-2.5 py-1.5 rounded-md bg-[#1A222D] hover:bg-[#222B38] border border-[#2D3848] text-[#E6EDF3] text-xs font-medium disabled:opacity-40"
                    >
                      Perm Connect (*73)
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleLinkAction(node.nodeNumber, 'monitor')}
                      disabled={!targetVal || busyKey !== null}
                      className="px-2.5 py-1.5 rounded-md bg-[#1A222D] hover:bg-[#222B38] border border-[#2D3848] text-[#E6EDF3] text-xs font-medium disabled:opacity-40"
                    >
                      Monitor (*2)
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
