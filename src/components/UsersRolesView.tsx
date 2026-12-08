import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  CloudLightning,
  Edit3,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react';
import type {
  CompositeNodeTarget,
  ConsoleUserRole,
  ConsoleUserStatus,
  ConsoleUserSummary,
} from '../types/dvswitch';
import { authFetch } from '../lib/auth';

interface UsersRolesViewProps {
  currentUsername: string | null;
  onNotice?: (message: string) => void;
}

export function UsersRolesView({ currentUsername, onNotice }: UsersRolesViewProps) {
  const [users, setUsers] = useState<ConsoleUserSummary[]>([]);
  const [availableNodes, setAvailableNodes] = useState<CompositeNodeTarget[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create / Edit modal state
  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [formRole, setFormRole] = useState<ConsoleUserRole>('announcement_manager');
  const [formStatus, setFormStatus] = useState<ConsoleUserStatus>('active');
  const [formAllowAllNodes, setFormAllowAllNodes] = useState(false);
  const [formAllowedNodes, setFormAllowedNodes] = useState<string[]>([]);
  const [formAllowWeatherAlerts, setFormAllowWeatherAlerts] = useState(false);
  const [formWeatherAllowAllNodes, setFormWeatherAllowAllNodes] = useState(false);
  const [formWeatherAllowedNodes, setFormWeatherAllowedNodes] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Quick Reset Password modal
  const [resetTargetUser, setResetTargetUser] = useState<string | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [showResetPw, setShowResetPw] = useState(false);
  const [resetSaving, setResetSaving] = useState(false);

  // Delete confirmation
  const [confirmDeleteUser, setConfirmDeleteUser] = useState<string | null>(null);
  const [deletingUser, setDeletingUser] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/users', { cache: 'no-store' });
      const data = (await res.json().catch(() => ({}))) as {
        users?: ConsoleUserSummary[];
        availableNodes?: CompositeNodeTarget[];
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      setUsers(Array.isArray(data.users) ? data.users : []);
      setAvailableNodes(Array.isArray(data.availableNodes) ? data.availableNodes : []);
    } catch (err) {
      setError((err as Error).message || 'Unable to load console users.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  const nodesBySite = useMemo(() => {
    const groups = new Map<
      string,
      { siteId: string; siteName: string; isLocal: boolean; online: boolean; nodes: CompositeNodeTarget[] }
    >();
    for (const node of availableNodes) {
      let group = groups.get(node.siteId);
      if (!group) {
        group = {
          siteId: node.siteId,
          siteName: node.siteName,
          isLocal: node.isLocal,
          online: node.online,
          nodes: [],
        };
        groups.set(node.siteId, group);
      }
      group.nodes.push(node);
    }
    return Array.from(groups.values());
  }, [availableNodes]);

  const nodeLookup = useMemo(() => {
    const map = new Map<string, CompositeNodeTarget>();
    for (const n of availableNodes) map.set(n.key, n);
    return map;
  }, [availableNodes]);

  const formatNodeLabel = (key: string): string => {
    const found = nodeLookup.get(key);
    if (found) {
      return `${found.nodeNumber} (${found.slug}) — [${found.siteName}]`;
    }
    return key;
  };

  const localAslNodes = useMemo(
    () => availableNodes.filter((n) => n.isLocal),
    [availableNodes]
  );

  const openCreateModal = () => {
    setModalMode('create');
    setFormUsername('');
    setFormPassword('');
    setShowPassword(false);
    setFormRole('announcement_manager');
    setFormStatus('active');
    setFormAllowAllNodes(false);
    setFormAllowedNodes([]);
    setFormAllowWeatherAlerts(false);
    setFormWeatherAllowAllNodes(false);
    setFormWeatherAllowedNodes([]);
    setFormError(null);
  };

  const openEditModal = (user: ConsoleUserSummary) => {
    setModalMode('edit');
    setFormUsername(user.username);
    setFormPassword('');
    setShowPassword(false);
    setFormRole(user.role);
    setFormStatus(user.status);
    setFormAllowAllNodes(Boolean(user.allowAllNodes));
    setFormAllowedNodes([...user.allowedNodes]);
    setFormAllowWeatherAlerts(Boolean(user.allowWeatherAlerts));
    setFormWeatherAllowAllNodes(Boolean(user.weatherAllowAllNodes));
    setFormWeatherAllowedNodes([...(user.weatherAllowedNodes ?? [])]);
    setFormError(null);
  };

  const toggleNodeKey = (key: string) => {
    setFormAllowedNodes((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const toggleWeatherNodeNumber = (nodeNumber: string) => {
    setFormWeatherAllowedNodes((prev) =>
      prev.includes(nodeNumber)
        ? prev.filter((n) => n !== nodeNumber)
        : [...prev, nodeNumber]
    );
  };

  const copyLocalAnnouncementNodesToWeather = () => {
    if (formAllowAllNodes) {
      setFormWeatherAllowAllNodes(true);
      setFormWeatherAllowedNodes([]);
      return;
    }
    const localNums = formAllowedNodes
      .filter((k) => k.startsWith('local:'))
      .map((k) => k.slice('local:'.length));
    setFormWeatherAllowAllNodes(false);
    setFormWeatherAllowedNodes(Array.from(new Set(localNums)));
  };

  const toggleSiteNodes = (siteNodes: CompositeNodeTarget[]) => {
    const keys = siteNodes.map((n) => n.key);
    const allChecked = keys.every((k) => formAllowedNodes.includes(k));
    if (allChecked) {
      setFormAllowedNodes((prev) => prev.filter((k) => !keys.includes(k)));
    } else {
      setFormAllowedNodes((prev) => Array.from(new Set([...prev, ...keys])));
    }
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const cleanUser = formUsername.trim();
    if (!cleanUser) {
      setFormError('Username is required.');
      return;
    }
    if (modalMode === 'create' && formPassword.length < 8) {
      setFormError('Password must be at least 8 characters.');
      return;
    }
    if (modalMode === 'edit' && formPassword.length > 0 && formPassword.length < 8) {
      setFormError('New password must be at least 8 characters.');
      return;
    }

    setSaving(true);
    try {
      const endpoint =
        modalMode === 'create' ? '/api/users' : `/api/users/${encodeURIComponent(cleanUser)}`;
      const method = modalMode === 'create' ? 'POST' : 'PUT';
      const body: Record<string, unknown> = {
        role: formRole,
        status: formStatus,
        allowAllNodes: formRole === 'admin' ? true : formAllowAllNodes,
        allowedNodes: formRole === 'admin' || formAllowAllNodes ? [] : formAllowedNodes,
        allowWeatherAlerts: formRole === 'admin' ? true : formAllowWeatherAlerts,
        weatherAllowAllNodes:
          formRole === 'admin'
            ? true
            : formAllowWeatherAlerts
            ? formWeatherAllowAllNodes
            : false,
        weatherAllowedNodes:
          formRole === 'admin' || !formAllowWeatherAlerts || formWeatherAllowAllNodes
            ? []
            : formWeatherAllowedNodes,
      };
      if (modalMode === 'create') {
        body.username = cleanUser;
        body.password = formPassword;
      } else if (formPassword.length > 0) {
        body.password = formPassword;
      }

      const res = await authFetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFormError(data.error || 'Failed to save user account.');
        return;
      }

      setModalMode(null);
      onNotice?.(
        modalMode === 'create'
          ? `Created user "${cleanUser}" (${formRole === 'admin' ? 'Admin' : 'Announcement Manager'}).`
          : `Updated user "${cleanUser}".`
      );
      await loadUsers();
    } catch (err) {
      setFormError((err as Error).message || 'Network error while saving user.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleStatus = async (user: ConsoleUserSummary) => {
    const nextStatus: ConsoleUserStatus = user.status === 'active' ? 'disabled' : 'active';
    try {
      const res = await authFetch(`/api/users/${encodeURIComponent(user.username)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: nextStatus }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotice?.(data.error || 'Unable to change user status.');
        return;
      }
      onNotice?.(
        `${nextStatus === 'active' ? 'Enabled' : 'Disabled'} user "${user.username}".`
      );
      await loadUsers();
    } catch {
      onNotice?.('Network error updating user status.');
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTargetUser) return;
    if (resetPasswordVal.length < 8) {
      setFormError('Password must be at least 8 characters.');
      return;
    }
    setResetSaving(true);
    setFormError(null);
    try {
      const res = await authFetch(`/api/users/${encodeURIComponent(resetTargetUser)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: resetPasswordVal }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setFormError(data.error || 'Unable to reset password.');
        return;
      }
      onNotice?.(`Reset password for "${resetTargetUser}" and revoked prior sessions.`);
      setResetTargetUser(null);
      setResetPasswordVal('');
      await loadUsers();
    } finally {
      setResetSaving(false);
    }
  };

  const handleDeleteUser = async (username: string) => {
    setDeletingUser(username);
    try {
      const res = await authFetch(`/api/users/${encodeURIComponent(username)}`, {
        method: 'DELETE',
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onNotice?.(data.error || 'Unable to delete user.');
        return;
      }
      onNotice?.(`Deleted user "${username}".`);
      setConfirmDeleteUser(null);
      await loadUsers();
    } finally {
      setDeletingUser(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#222B38] bg-[#11161D] px-5 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-md border border-[#38BDF8]/30 bg-[#0F2436] text-[#38BDF8]">
            <Users className="h-4.5 w-4.5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-[#EEF2F6]">
              Users &amp; Role-Based Access Control (RBAC)
            </h2>
            <p className="text-xs text-[#94A3B8]">
              Manage local DVSwitch Console accounts, assign Admin or Announcement Manager roles, and scope per-site ASL node permissions.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadUsers()}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1] cursor-pointer"
          >
            <UserPlus className="h-3.5 w-3.5" />
            <span>Add User</span>
          </button>
        </div>
      </div>

      {/* Role Summary Cards */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#EEF2F6]">
            <Shield className="h-4 w-4 text-[#38BDF8]" />
            <span>Admin Role</span>
          </div>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Full access to bridges, ASL node configuration, connections, logs, remote site pairing tokens, user management, and every Primary &amp; Satellite ASL node.
          </p>
        </div>
        <div className="rounded-md border border-[#222B38] bg-[#11161D] p-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#EEF2F6]">
            <ShieldAlert className="h-4 w-4 text-[#22C55E]" />
            <span>Announcement Manager Role</span>
          </div>
          <p className="mt-1 text-xs text-[#94A3B8]">
            Scoped to Announcement Manager and optionally Weather Alerts (SkywarnPlus-NG) configuration. Strictly restricted to assigned <span className="font-mono text-[#CBD5E1]">siteId:nodeNumber</span> and local ASL3 nodes; all other console APIs return 403 Forbidden.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-[#EF4444]/40 bg-[#2A1418] px-4 py-3 text-xs text-[#FCA5A5]">
          {error}
        </div>
      )}

      {/* Users Table */}
      <div className="overflow-hidden rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#222B38] bg-[#0E131A] text-[#94A3B8]">
                <th className="px-4 py-3 font-medium">Username</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Allowed ASL Nodes (Multi-Site)</th>
                <th className="px-4 py-3 font-medium">Updated</th>
                <th className="px-4 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2734]">
              {loading && users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#94A3B8]">
                    Loading console accounts…
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-[#94A3B8]">
                    No stored accounts found. Click <span className="text-[#EEF2F6]">Add User</span> to create one.
                  </td>
                </tr>
              ) : (
                users.map((user) => {
                  const isSelf =
                    currentUsername &&
                    user.username.toLowerCase() === currentUsername.toLowerCase();
                  return (
                    <tr key={user.username} className="hover:bg-[#151C26]">
                      <td className="px-4 py-3 font-mono font-semibold text-[#EEF2F6]">
                        {user.username}
                        {isSelf && (
                          <span className="ml-2 rounded border border-[#38BDF8]/40 bg-[#0F2436] px-1.5 py-0.5 text-[10px] font-normal text-[#38BDF8]">
                            you
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {user.role === 'admin' ? (
                          <span className="inline-flex items-center gap-1 rounded border border-[#38BDF8]/40 bg-[#0F2436] px-2 py-0.5 font-mono text-[11px] text-[#38BDF8]">
                            Admin
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded border border-[#22C55E]/40 bg-[#0D2118] px-2 py-0.5 font-mono text-[11px] text-[#86EFAC]">
                            Announcement Manager
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {user.status === 'active' ? (
                          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#22C55E]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#22C55E]" />
                            Active
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-[#EF4444]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[#EF4444]" />
                            Disabled
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 space-y-1.5">
                        {user.role === 'admin' || user.allowAllNodes ? (
                          <span className="font-mono text-[11px] text-[#CBD5E1]">
                            All Primary &amp; Satellite Nodes
                          </span>
                        ) : user.allowedNodes.length === 0 ? (
                          <span className="text-[11px] text-[#F59E0B]">
                            No announcement nodes assigned
                          </span>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            {user.allowedNodes.map((key) => (
                              <span
                                key={key}
                                className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[10px] text-[#CBD5E1]"
                              >
                                {formatNodeLabel(key)}
                              </span>
                            ))}
                          </div>
                        )}
                        {user.role !== 'admin' && user.allowWeatherAlerts && (
                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-[#38BDF8]">
                            <CloudLightning className="h-3 w-3 shrink-0" />
                            <span>
                              Weather Alerts:{' '}
                              {user.weatherAllowAllNodes
                                ? 'All Local ASL3 Nodes'
                                : user.weatherAllowedNodes && user.weatherAllowedNodes.length > 0
                                ? `ASL3 ${user.weatherAllowedNodes.join(', ')}`
                                : 'No ASL3 nodes assigned (preview only)'}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-[#64748B] whitespace-nowrap">
                        {new Date(user.updatedAt).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(user)}
                            title="Edit user & node permissions"
                            className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                          >
                            <Edit3 className="h-3 w-3" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResetTargetUser(user.username);
                              setResetPasswordVal('');
                              setShowResetPw(false);
                              setFormError(null);
                            }}
                            title="Reset password"
                            className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
                          >
                            <KeyRound className="h-3 w-3" />
                            <span>Reset PW</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleToggleStatus(user)}
                            title={user.status === 'active' ? 'Disable account' : 'Enable account'}
                            className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1 text-[11px] text-[#CBD5E1] hover:border-[#F59E0B] hover:text-[#FDE68A] cursor-pointer"
                          >
                            {user.status === 'active' ? (
                              <>
                                <UserX className="h-3 w-3" />
                                <span>Disable</span>
                              </>
                            ) : (
                              <>
                                <UserCheck className="h-3 w-3" />
                                <span>Enable</span>
                              </>
                            )}
                          </button>
                          {!isSelf && (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteUser(user.username)}
                              title="Delete account"
                              className="inline-flex items-center rounded border border-[#222B38] bg-[#0B0F14] p-1 text-[#94A3B8] hover:border-[#EF4444] hover:text-[#FCA5A5] cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create / Edit User Modal */}
      {modalMode && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-[#2A3544] bg-[#11161D] shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#222B38] px-5 py-4">
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-[#38BDF8]" />
                <h3 className="text-sm font-semibold text-[#EEF2F6]">
                  {modalMode === 'create'
                    ? 'Create Console User'
                    : `Edit User — ${formUsername}`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => !saving && setModalMode(null)}
                className="rounded p-1 text-[#94A3B8] hover:bg-[#1A222E] hover:text-[#EEF2F6] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveUser(e)} className="space-y-4 p-5">
              {formError && (
                <div className="rounded-md border border-[#EF4444]/40 bg-[#2A1418] px-3.5 py-2.5 text-xs text-[#FCA5A5]">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="block text-xs text-[#94A3B8]">Username</label>
                  <input
                    type="text"
                    value={formUsername}
                    disabled={modalMode === 'edit'}
                    onChange={(e) => setFormUsername(e.target.value)}
                    placeholder="e.g. netcontrol1"
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] disabled:opacity-60 focus:border-[#38BDF8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">
                    {modalMode === 'create' ? 'Password (min 8 chars)' : 'New Password (leave blank to keep)'}
                  </label>
                  <div className="relative mt-1">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      value={formPassword}
                      onChange={(e) => setFormPassword(e.target.value)}
                      placeholder={modalMode === 'create' ? 'Minimum 8 characters' : 'Unchanged'}
                      className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 pr-9 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#CBD5E1] cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div>
                  <label className="block text-xs text-[#94A3B8]">Role</label>
                  <select
                    value={formRole}
                    onChange={(e) => setFormRole(e.target.value as ConsoleUserRole)}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="announcement_manager">Announcement Manager</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-[#94A3B8]">Status</label>
                  <select
                    value={formStatus}
                    onChange={(e) => setFormStatus(e.target.value as ConsoleUserStatus)}
                    className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                  >
                    <option value="active">Active</option>
                    <option value="disabled">Disabled</option>
                  </select>
                </div>
              </div>

              {/* Allowed ASL Nodes section (shown when role is Announcement Manager) */}
              {formRole === 'announcement_manager' && (
                <div className="rounded-md border border-[#222B38] bg-[#0B0F14] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2734] pb-2.5">
                    <div>
                      <div className="text-xs font-semibold text-[#EEF2F6]">
                        Allowed ASL Nodes (Multi-Site Permissions)
                      </div>
                      <div className="text-[11px] text-[#94A3B8]">
                        Select the exact <span className="font-mono">siteId:nodeNumber</span> targets this operator can view, broadcast to, and schedule.
                      </div>
                    </div>
                    <label className="inline-flex items-center gap-2 rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={formAllowAllNodes}
                        onChange={(e) => setFormAllowAllNodes(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[#0284C7]"
                      />
                      <span>All Nodes</span>
                    </label>
                  </div>

                  {formAllowAllNodes ? (
                    <div className="rounded border border-[#22C55E]/30 bg-[#0D2118] px-3 py-2 text-xs text-[#86EFAC]">
                      This user is permitted to broadcast and schedule on all current and future Primary &amp; Satellite ASL nodes (including custom local node entry).
                    </div>
                  ) : (
                    <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
                      {nodesBySite.map((site) => {
                        const allSiteSelected = site.nodes.every((n) =>
                          formAllowedNodes.includes(n.key)
                        );
                        return (
                          <div
                            key={site.siteId}
                            className="rounded border border-[#1E2734] bg-[#11161D] p-3 space-y-2"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span
                                  className={`h-2 w-2 rounded-full ${
                                    site.online ? 'bg-[#22C55E]' : 'bg-[#64748B]'
                                  }`}
                                />
                                <span className="text-xs font-semibold text-[#EEF2F6]">
                                  {site.siteName}
                                </span>
                                <span className="font-mono text-[10px] text-[#64748B]">
                                  ({site.isLocal ? 'Primary Local' : site.siteId})
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => toggleSiteNodes(site.nodes)}
                                className="text-[11px] font-medium text-[#38BDF8] hover:underline cursor-pointer"
                              >
                                {allSiteSelected ? 'Clear Site' : 'Select Site'}
                              </button>
                            </div>
                            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                              {site.nodes.map((node) => {
                                const checked = formAllowedNodes.includes(node.key);
                                return (
                                  <button
                                    key={node.key}
                                    type="button"
                                    onClick={() => toggleNodeKey(node.key)}
                                    className={`flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                                      checked
                                        ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                                        : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:border-[#334155]'
                                    }`}
                                  >
                                    <div className="min-w-0">
                                      <div className="font-mono text-xs font-semibold truncate">
                                        {node.nodeNumber} ({node.slug})
                                      </div>
                                      <div className="font-mono text-[10px] text-[#64748B] truncate">
                                        {node.key} · [{node.siteName}]
                                      </div>
                                    </div>
                                    <span
                                      className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                        checked
                                          ? 'border-[#38BDF8] bg-[#38BDF8] text-[#0B0F14]'
                                          : 'border-[#334155] bg-[#0B0F14]'
                                      }`}
                                    >
                                      {checked && <Check className="h-3 w-3 stroke-[3]" />}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {/* Weather Alerts (SkywarnPlus-NG) Access & Strict ASL3 Node Restrictions */}
              {formRole === 'announcement_manager' && (
                <div className="rounded-md border border-[#222B38] bg-[#0B0F14] p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#EEF2F6]">
                        <CloudLightning className="h-3.5 w-3.5 text-[#38BDF8]" />
                        <span>Weather Alerts (SkywarnPlus-NG) Configuration Access</span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-[#94A3B8]">
                        Allow this operator to configure NWS zones, alert filters, test injections, and weather broadcasts, with strict per-node ASL3 restrictions.
                      </div>
                    </div>
                    <label className="inline-flex items-center gap-2 rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1.5 text-xs text-[#EEF2F6] cursor-pointer shrink-0">
                      <input
                        type="checkbox"
                        checked={formAllowWeatherAlerts}
                        onChange={(e) => {
                          const enabled = e.target.checked;
                          setFormAllowWeatherAlerts(enabled);
                          if (
                            enabled &&
                            !formWeatherAllowAllNodes &&
                            formWeatherAllowedNodes.length === 0
                          ) {
                            const localFromAnn = formAllowedNodes
                              .filter((k) => k.startsWith('local:'))
                              .map((k) => k.slice('local:'.length));
                            if (localFromAnn.length > 0) {
                              setFormWeatherAllowedNodes(Array.from(new Set(localFromAnn)));
                            }
                          }
                        }}
                        className="h-3.5 w-3.5 accent-[#0284C7]"
                      />
                      <span>Allow Weather Alerts</span>
                    </label>
                  </div>

                  {formAllowWeatherAlerts && (
                    <div className="border-t border-[#1E2734] pt-3 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="text-[11px] text-[#CBD5E1]">
                          Strict Local ASL3 Node Scope for Weather Alerts
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={copyLocalAnnouncementNodesToWeather}
                            className="text-[11px] font-medium text-[#38BDF8] hover:underline cursor-pointer"
                          >
                            Copy Local Nodes Above
                          </button>
                          <label className="inline-flex items-center gap-2 rounded border border-[#222B38] bg-[#11161D] px-2.5 py-1 text-[11px] text-[#EEF2F6] cursor-pointer">
                            <input
                              type="checkbox"
                              checked={formWeatherAllowAllNodes}
                              onChange={(e) => setFormWeatherAllowAllNodes(e.target.checked)}
                              className="h-3.5 w-3.5 accent-[#0284C7]"
                            />
                            <span>All Local ASL3 Nodes</span>
                          </label>
                        </div>
                      </div>

                      {formWeatherAllowAllNodes ? (
                        <div className="rounded border border-[#22C55E]/30 bg-[#0D2118] px-3 py-2 text-[11px] text-[#86EFAC]">
                          This user can target and broadcast Weather Alerts on all local ASL3 nodes configured on this host.
                        </div>
                      ) : localAslNodes.length === 0 ? (
                        <div className="rounded border border-[#222B38] bg-[#11161D] px-3 py-2 text-[11px] text-[#94A3B8]">
                          No local ASL3 nodes found on this host yet.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                          {localAslNodes.map((node) => {
                            const checked = formWeatherAllowedNodes.includes(node.nodeNumber);
                            return (
                              <button
                                key={`wx-${node.nodeNumber}`}
                                type="button"
                                onClick={() => toggleWeatherNodeNumber(node.nodeNumber)}
                                className={`flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-left transition-colors cursor-pointer ${
                                  checked
                                    ? 'border-[#38BDF8] bg-[#0F2436] text-[#EEF2F6]'
                                    : 'border-[#222B38] bg-[#11161D] text-[#94A3B8] hover:border-[#334155]'
                                }`}
                              >
                                <div className="min-w-0">
                                  <div className="font-mono text-xs font-semibold truncate">
                                    ASL3 Node {node.nodeNumber}
                                  </div>
                                  <div className="font-mono text-[10px] text-[#64748B] truncate">
                                    {node.slug} · {node.siteName}
                                  </div>
                                </div>
                                <span
                                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                                    checked
                                      ? 'border-[#38BDF8] bg-[#38BDF8] text-[#0B0F14]'
                                      : 'border-[#334155] bg-[#0B0F14]'
                                  }`}
                                >
                                  {checked && <Check className="h-3 w-3 stroke-[3]" />}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-[#222B38] pt-3">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setModalMode(null)}
                  className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#334155] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#0284C7] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>
                    {saving
                      ? 'Saving…'
                      : modalMode === 'create'
                      ? 'Create User'
                      : 'Save Changes'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Reset Password Modal */}
      {resetTargetUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={(e) => void handleResetPassword(e)}
            className="w-full max-w-md rounded-lg border border-[#2A3544] bg-[#11161D] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-[#222B38] pb-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#EEF2F6]">
                <KeyRound className="h-4 w-4 text-[#38BDF8]" />
                <span>Reset Password — {resetTargetUser}</span>
              </div>
              <button
                type="button"
                onClick={() => setResetTargetUser(null)}
                className="text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {formError && (
              <div className="rounded border border-[#EF4444]/40 bg-[#2A1418] px-3 py-2 text-xs text-[#FCA5A5]">
                {formError}
              </div>
            )}
            <div>
              <label className="block text-xs text-[#94A3B8]">New Password (minimum 8 characters)</label>
              <div className="relative mt-1">
                <input
                  type={showResetPw ? 'text' : 'password'}
                  value={resetPasswordVal}
                  onChange={(e) => setResetPasswordVal(e.target.value)}
                  required
                  className="w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 pr-9 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowResetPw((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#CBD5E1] cursor-pointer"
                >
                  {showResetPw ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                </button>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setResetTargetUser(null)}
                className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#CBD5E1] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={resetSaving}
                className="rounded-md bg-[#0284C7] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#0369A1] disabled:opacity-50 cursor-pointer"
              >
                {resetSaving ? 'Updating…' : 'Update Password'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteUser && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-sm rounded-lg border border-[#2A3544] bg-[#11161D] p-5 space-y-4 shadow-2xl">
            <h3 className="text-sm font-semibold text-[#EEF2F6]">
              Delete user &ldquo;{confirmDeleteUser}&rdquo;?
            </h3>
            <p className="text-xs text-[#94A3B8]">
              This immediately removes the account and revokes any active console sessions.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteUser(null)}
                className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-1.5 text-xs text-[#CBD5E1] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingUser === confirmDeleteUser}
                onClick={() => void handleDeleteUser(confirmDeleteUser)}
                className="rounded-md bg-[#DC2626] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#B91C1C] disabled:opacity-50 cursor-pointer"
              >
                {deletingUser === confirmDeleteUser ? 'Deleting…' : 'Delete Account'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
