import { useCallback, useEffect, useState } from 'react';
import {
  ArrowUpCircle,
  Check,
  Copy,
  ExternalLink,
  GitBranch,
  RefreshCw,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/auth';

export interface GitHubCommitItem {
  sha: string;
  message: string;
  date: string | null;
  author: string;
  url: string;
}

export interface GitHubUpdateStatus {
  repoUrl: string;
  repoSlug: string;
  branch: string;
  checkedAt: string;
  isGitRepo: boolean;
  localCommit: string | null;
  localShortCommit: string | null;
  localCommitDate: string | null;
  localCommitMessage: string | null;
  localDirty: boolean;
  remoteCommit: string | null;
  remoteShortCommit: string | null;
  remoteCommitDate: string | null;
  remoteCommitMessage: string | null;
  remoteCommitAuthor: string | null;
  remoteCommitUrl: string;
  updateAvailable: boolean;
  behindBy: number;
  aheadBy: number;
  compareStatus: 'identical' | 'behind' | 'ahead' | 'diverged' | 'unknown';
  recentCommits: GitHubCommitItem[];
  canApplyInWebUi: boolean;
  applyBlockedReason: string | null;
  manualUpdateCommand: string;
}

export interface GitHubApplyResult {
  ok: boolean;
  updated: boolean;
  previousCommit: string | null;
  newCommit: string | null;
  restartedService: boolean;
  message: string;
  output?: string;
}

export function useGitHubUpdate(autoCheckTrigger?: number) {
  const [checking, setChecking] = useState(false);
  const [applying, setApplying] = useState(false);
  const [status, setStatus] = useState<GitHubUpdateStatus | null>(null);
  const [applyResult, setApplyResult] = useState<GitHubApplyResult | null>(null);
  const [error, setError] = useState<string | null>(null);

  const checkForUpdates = useCallback(async () => {
    setChecking(true);
    setError(null);
    setApplyResult(null);
    try {
      const res = await authFetch('/api/system/github-update');
      const payload = (await res.json().catch(() => ({}))) as Partial<GitHubUpdateStatus> & {
        error?: string;
      };
      if (!res.ok || !payload.repoUrl) {
        setError(payload.error ?? `GitHub update check failed (HTTP ${res.status}).`);
        return;
      }
      setStatus(payload as GitHubUpdateStatus);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to reach backend to check GitHub repository.'
      );
    } finally {
      setChecking(false);
    }
  }, []);

  const applyUpdate = useCallback(async () => {
    setApplying(true);
    setError(null);
    try {
      const res = await authFetch('/api/system/github-update/apply', {
        method: 'POST',
      });
      const payload = (await res.json().catch(() => ({}))) as Partial<GitHubApplyResult> & {
        error?: string;
      };
      if (!res.ok || !payload.ok) {
        setError(payload.error ?? `GitHub update failed (HTTP ${res.status}).`);
        return;
      }
      setApplyResult(payload as GitHubApplyResult);
      if (!payload.restartedService) {
        await checkForUpdates();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to apply GitHub update.'
      );
    } finally {
      setApplying(false);
    }
  }, [checkForUpdates]);

  const dismiss = useCallback(() => {
    setStatus(null);
    setApplyResult(null);
    setError(null);
  }, []);

  useEffect(() => {
    if (autoCheckTrigger && autoCheckTrigger > 0) {
      void checkForUpdates();
    }
  }, [autoCheckTrigger, checkForUpdates]);

  return {
    checking,
    applying,
    status,
    applyResult,
    error,
    checkForUpdates,
    applyUpdate,
    dismiss,
  };
}

interface GitHubUpdateButtonProps {
  checking: boolean;
  updateAvailable?: boolean;
  behindBy?: number;
  onClick: () => void;
  disabled?: boolean;
}

export function GitHubUpdateButton({
  checking,
  updateAvailable,
  behindBy,
  onClick,
  disabled,
}: GitHubUpdateButtonProps) {
  return (
    <button
      type="button"
      disabled={checking || disabled}
      onClick={onClick}
      title="Check https://github.com/shawpbx/DVSwitch-Console for console updates"
      className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
        updateAvailable
          ? 'border-[#F59E0B]/60 bg-[#231A0B] text-[#FDE68A] hover:border-[#F59E0B]'
          : 'border-[#222B38] bg-[#181F29] text-[#EEF2F6] hover:border-[#38BDF8]'
      }`}
    >
      {checking ? (
        <RefreshCw className="h-3.5 w-3.5 text-[#38BDF8] animate-spin" />
      ) : (
        <GitBranch className="h-3.5 w-3.5 text-[#38BDF8]" />
      )}
      <span>
        {checking
          ? 'Checking GitHub...'
          : updateAvailable
          ? `GitHub Update${behindBy && behindBy > 0 ? ` (${behindBy})` : ' Available'}`
          : 'Check GitHub Updates'}
      </span>
    </button>
  );
}

interface GitHubUpdateBannerProps {
  status: GitHubUpdateStatus | null;
  applyResult: GitHubApplyResult | null;
  error: string | null;
  applying: boolean;
  onApply: () => void;
  onDismiss: () => void;
  borderBottomOnly?: boolean;
}

function formatCommitDate(iso: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export function GitHubUpdateBanner({
  status,
  applyResult,
  error,
  applying,
  onApply,
  onDismiss,
  borderBottomOnly = false,
}: GitHubUpdateBannerProps) {
  const [copiedCmd, setCopiedCmd] = useState(false);

  if (!status && !applyResult && !error) return null;

  const wrapperClass = borderBottomOnly
    ? 'border-b border-[#222B38] px-5 py-3.5'
    : 'rounded-md border border-[#222B38] p-4';

  const handleCopyCmd = async (cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  return (
    <div className="space-y-2">
      {error && (
        <div
          role="alert"
          className={`flex items-center justify-between gap-3 bg-[#261114] text-xs text-[#FCA5A5] ${
            borderBottomOnly
              ? 'border-b border-[#DC2626]/40 px-5 py-2.5'
              : 'rounded-md border border-[#DC2626]/40 px-4 py-3'
          }`}
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss GitHub error"
            className="text-[#FCA5A5] hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {applyResult && (
        <div
          className={`flex items-start justify-between gap-3 bg-[#0D2118] text-xs text-[#BBF7D0] ${
            borderBottomOnly
              ? 'border-b border-[#16A34A]/40 px-5 py-3'
              : 'rounded-md border border-[#16A34A]/40 px-4 py-3'
          }`}
        >
          <div className="space-y-1">
            <div className="font-semibold text-[#DCFCE7]">{applyResult.message}</div>
            {applyResult.restartedService && (
              <div className="font-mono text-[11px] text-[#86EFAC]">
                Reload this browser tab in a few seconds after dvswitch-webgui.service finishes restarting.
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss update status"
            className="text-[#86EFAC] hover:text-white cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {status && (
        <div
          className={`${wrapperClass} ${
            status.updateAvailable
              ? 'bg-[#1D160A] border-[#F59E0B]/40'
              : 'bg-[#0D1A16] border-[#16A34A]/35'
          } text-xs space-y-3`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`font-semibold ${
                    status.updateAvailable ? 'text-[#FDE68A]' : 'text-[#DCFCE7]'
                  }`}
                >
                  {status.updateAvailable
                    ? status.behindBy > 0
                      ? `GitHub Update Available · ${status.behindBy} commit${
                          status.behindBy === 1 ? '' : 's'
                        } behind ${status.repoSlug}@${status.branch}`
                      : `Newer Commit Found on ${status.repoSlug}@${status.branch}`
                    : `Up to Date with ${status.repoSlug}@${status.branch}`}
                </span>
                <a
                  href={status.repoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] text-[#38BDF8] hover:underline"
                >
                  <span>github.com/{status.repoSlug}</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-[#CBD5E1]">
                <span>
                  Local:{' '}
                  <span className="text-[#EEF2F6]">
                    {status.localShortCommit ?? 'Not a git checkout'}
                  </span>
                  {status.localDirty && (
                    <span className="ml-1.5 text-[#F59E0B]">(uncommitted changes)</span>
                  )}
                </span>
                <span>
                  Latest GitHub:{' '}
                  <a
                    href={status.remoteCommitUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#38BDF8] hover:underline"
                  >
                    {status.remoteShortCommit ?? 'unknown'}
                  </a>
                  {status.remoteCommitDate && (
                    <span className="text-[#94A3B8]">
                      {' '}
                      · {formatCommitDate(status.remoteCommitDate)}
                    </span>
                  )}
                </span>
              </div>

              {status.remoteCommitMessage && (
                <div className="text-[11px] text-[#94A3B8] truncate">
                  Latest commit: <span className="text-[#CBD5E1]">{status.remoteCommitMessage}</span>
                  {status.remoteCommitAuthor ? ` (${status.remoteCommitAuthor})` : ''}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {status.updateAvailable && status.canApplyInWebUi && (
                <button
                  type="button"
                  disabled={applying}
                  onClick={onApply}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/60 bg-[#2A1E0C] px-3 py-1.5 text-xs font-medium text-[#FEF3C7] hover:border-[#F59E0B] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                >
                  {applying ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#FCD34D]" />
                  ) : (
                    <ArrowUpCircle className="h-3.5 w-3.5 text-[#FCD34D]" />
                  )}
                  <span>{applying ? 'Updating & Building...' : 'Pull & Restart Console'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={onDismiss}
                aria-label="Dismiss GitHub update status"
                className="text-[#94A3B8] hover:text-[#EEF2F6] cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {status.recentCommits.length > 0 && (
            <div className="rounded border border-[#222B38] bg-[#0B0F14]/80 px-3 py-2 space-y-1">
              <div className="font-mono text-[10px] uppercase tracking-wider text-[#64748B]">
                {status.updateAvailable && status.behindBy > 0
                  ? 'Incoming Commits'
                  : 'Recent Repository Commits'}
              </div>
              <ul className="space-y-1">
                {status.recentCommits.slice(0, 5).map((commit) => (
                  <li
                    key={`${commit.sha}-${commit.message}`}
                    className="flex items-center justify-between gap-3 font-mono text-[11px]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <a
                        href={commit.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#38BDF8] hover:underline shrink-0"
                      >
                        {commit.sha}
                      </a>
                      <span className="text-[#CBD5E1] truncate">{commit.message}</span>
                    </div>
                    <span className="text-[#64748B] shrink-0">
                      {formatCommitDate(commit.date)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {status.updateAvailable && !status.canApplyInWebUi && (
            <div className="space-y-1.5">
              {status.applyBlockedReason && (
                <div className="text-[11px] text-[#FCD34D]">{status.applyBlockedReason}</div>
              )}
              <div className="flex items-center justify-between gap-2 rounded border border-[#222B38] bg-[#0B0F14] px-3 py-2">
                <code className="overflow-x-auto font-mono text-[11px] text-[#CBD5E1] whitespace-nowrap">
                  {status.manualUpdateCommand}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyCmd(status.manualUpdateCommand)}
                  className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#11161D] px-2 py-1 font-mono text-[10px] text-[#CBD5E1] hover:border-[#38BDF8] shrink-0 cursor-pointer"
                >
                  {copiedCmd ? (
                    <>
                      <Check className="h-3 w-3 text-[#22C55E]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
