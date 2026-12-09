import fs from 'node:fs';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  AslScheduleAfterAction,
  AslScheduleConnectMode,
  AslScheduledConnection,
} from '../types/dvswitch.ts';

const execFileAsync = promisify(execFile);

export const ASL_SCHED_TAG_PREFIX = '# DVSWITCH_ASL_SCHED_';
export const LIVE_ASL_SCHED_SCRIPT_PATH = '/etc/asterisk/local/asl_scheduled_link.sh';

export function sanitizeAslScheduleId(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 48);
  return cleaned || `sched-${Date.now()}`;
}

export function sanitizeDaysOfWeek(raw: unknown): number[] {
  if (!Array.isArray(raw)) return [5];
  const unique = new Set<number>();
  for (const item of raw) {
    const n = Number(item);
    if (Number.isInteger(n) && n >= 0 && n <= 6) {
      unique.add(n);
    }
  }
  const sorted = Array.from(unique).sort((a, b) => a - b);
  return sorted.length > 0 ? sorted : [5];
}

export function computeShiftedScheduleTime(
  daysOfWeek: number[],
  hour: number,
  minute: number,
  durationMinutes: number
): { daysOfWeek: number[]; hour: number; minute: number; dayOffset: number } {
  const safeHour = Math.max(0, Math.min(23, Math.floor(hour)));
  const safeMin = Math.max(0, Math.min(59, Math.floor(minute)));
  const safeDuration = Math.max(0, Math.min(1440, Math.floor(durationMinutes)));
  const totalMinutes = safeHour * 60 + safeMin + safeDuration;
  const dayOffset = Math.floor(totalMinutes / 1440);
  const remMinutes = totalMinutes % 1440;
  const endHour = Math.floor(remMinutes / 60);
  const endMinute = remMinutes % 60;
  const shiftedDays = Array.from(
    new Set(daysOfWeek.map((d) => (d + dayOffset) % 7))
  ).sort((a, b) => a - b);
  return {
    daysOfWeek: shiftedDays,
    hour: endHour,
    minute: endMinute,
    dayOffset,
  };
}

function formatDowField(days: number[]): string {
  const unique = Array.from(new Set(days)).sort((a, b) => a - b);
  if (unique.length === 0 || unique.length === 7) return '*';
  return unique.join(',');
}

export function buildAslScheduleCronLines(
  schedule: AslScheduledConnection,
  scriptPath = LIVE_ASL_SCHED_SCRIPT_PATH
): string[] {
  const safeId = sanitizeAslScheduleId(schedule.id);
  const localNode = schedule.localNode.replace(/\D/g, '').slice(0, 7);
  const targetNode = schedule.targetNode.replace(/\D/g, '').slice(0, 7);
  if (!localNode || !targetNode) return [];

  const mode: AslScheduleConnectMode =
    schedule.connectMode === 'permanent-connect' ||
    schedule.connectMode === 'monitor' ||
    schedule.connectMode === 'permanent-monitor'
      ? schedule.connectMode
      : 'connect';
  const afterAction: AslScheduleAfterAction =
    schedule.afterDurationAction === 'disconnect' || schedule.afterDurationAction === 'none'
      ? schedule.afterDurationAction
      : 'enable_lat';
  const duration = Math.max(0, Math.min(1440, Math.floor(schedule.durationMinutes || 0)));
  const hour = Math.max(0, Math.min(23, Math.floor(schedule.hour || 0)));
  const minute = Math.max(0, Math.min(59, Math.floor(schedule.minute || 0)));
  const days = sanitizeDaysOfWeek(schedule.daysOfWeek);
  const prefix = schedule.enabled ? '' : '# DISABLED ';
  const tag = `${ASL_SCHED_TAG_PREFIX}${safeId}`;

  const lines: string[] = [];
  const startDow = formatDowField(days);
  const connectPhase =
    duration === 0 && afterAction === 'enable_lat' ? 'connect_and_lat' : 'connect';

  lines.push(
    `${prefix}${minute} ${hour} * * ${startDow} ${scriptPath} ${connectPhase} ${safeId} ${localNode} ${targetNode} ${mode} ${afterAction} ${tag}`
  );

  if (duration > 0 && afterAction !== 'none') {
    const shifted = computeShiftedScheduleTime(days, hour, minute, duration);
    const endDow = formatDowField(shifted.daysOfWeek);
    lines.push(
      `${prefix}${shifted.minute} ${shifted.hour} * * ${endDow} ${scriptPath} finish ${safeId} ${localNode} ${targetNode} ${mode} ${afterAction} ${tag}`
    );
  }

  return lines;
}

export function buildAslScheduledLinkScript(): string {
  return `#!/usr/bin/env bash
# Managed by DVSwitch Console — AllStarLink 3 Scheduled Node Connection & Link Activity Timer Runner
# Usage: asl_scheduled_link.sh <connect|connect_and_lat|finish> <schedule_id> <local_node> <target_node> <connect|permanent-connect|monitor|permanent-monitor> <enable_lat|disconnect|none>

set -u
export PATH="/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"

PHASE="\${1:-}"
SCHED_ID="\${2:-}"
LOCAL_NODE="\${3:-}"
TARGET_NODE="\${4:-}"
CONNECT_MODE="\${5:-connect}"
AFTER_ACTION="\${6:-enable_lat}"

LOG_FILE="/var/log/dvswitch-asl-scheduler.log"
if ! touch "\${LOG_FILE}" 2>/dev/null; then
  LOG_FILE="/tmp/dvswitch-asl-scheduler.log"
fi

log_msg() {
  printf '%s [%s] %s\\n' "$(date '+%Y-%m-%d %H:%M:%S')" "\${SCHED_ID}" "$1" >> "\${LOG_FILE}" 2>/dev/null || true
}

if [[ ! "\${LOCAL_NODE}" =~ ^[0-9]{1,7}$ ]] || [[ ! "\${TARGET_NODE}" =~ ^[0-9]{1,7}$ ]]; then
  log_msg "ERROR: Invalid node arguments (local='\${LOCAL_NODE}', target='\${TARGET_NODE}')"
  exit 1
fi

ASTERISK_BIN="$(command -v asterisk 2>/dev/null || true)"
if [[ -z "\${ASTERISK_BIN}" ]]; then
  for cand in /usr/sbin/asterisk /sbin/asterisk /usr/bin/asterisk; do
    if [[ -x "\${cand}" ]]; then
      ASTERISK_BIN="\${cand}"
      break
    fi
  done
fi

if [[ -z "\${ASTERISK_BIN}" ]]; then
  log_msg "ERROR: asterisk binary not found in PATH"
  exit 1
fi

run_ast() {
  local cmd="$1"
  if [[ "$(id -u)" -eq 0 ]]; then
    "\${ASTERISK_BIN}" -rx "\${cmd}" 2>&1
  elif command -v sudo >/dev/null 2>&1; then
    sudo -n "\${ASTERISK_BIN}" -rx "\${cmd}" 2>&1
  else
    "\${ASTERISK_BIN}" -rx "\${cmd}" 2>&1
  fi
}

ILINK_CODE="3"
case "\${CONNECT_MODE}" in
  permanent-connect) ILINK_CODE="13" ;;
  permanent-monitor) ILINK_CODE="12" ;;
  monitor) ILINK_CODE="2" ;;
  *) ILINK_CODE="3" ;;
esac

case "\${PHASE}" in
  connect)
    if [[ "\${AFTER_ACTION}" == "enable_lat" ]]; then
      log_msg "Disabling Link Activity Timer (cop 46) on node \${LOCAL_NODE} for scheduled window"
      run_ast "rpt cmd \${LOCAL_NODE} cop 46 0" >/dev/null || true
      sleep 1
    fi
    log_msg "Connecting node \${LOCAL_NODE} -> \${TARGET_NODE} via rpt cmd \${LOCAL_NODE} ilink \${ILINK_CODE} \${TARGET_NODE}"
    OUT="$(run_ast "rpt cmd \${LOCAL_NODE} ilink \${ILINK_CODE} \${TARGET_NODE}")"
    RC=$?
    log_msg "Connect result (rc=\${RC}): \${OUT}"
    exit \${RC}
    ;;

  connect_and_lat)
    log_msg "Connecting node \${LOCAL_NODE} -> \${TARGET_NODE} via rpt cmd \${LOCAL_NODE} ilink \${ILINK_CODE} \${TARGET_NODE}"
    run_ast "rpt cmd \${LOCAL_NODE} ilink \${ILINK_CODE} \${TARGET_NODE}" >/dev/null || true
    sleep 1
    log_msg "Enabling Link Activity Timer (cop 45) on node \${LOCAL_NODE}"
    OUT="$(run_ast "rpt cmd \${LOCAL_NODE} cop 45 0")"
    RC=$?
    log_msg "Enable LAT result (rc=\${RC}): \${OUT}"
    exit \${RC}
    ;;

  finish)
    if [[ "\${AFTER_ACTION}" == "enable_lat" ]]; then
      log_msg "Scheduled duration elapsed — enabling Link Activity Timer (cop 45) on node \${LOCAL_NODE}"
      OUT="$(run_ast "rpt cmd \${LOCAL_NODE} cop 45 0")"
      RC=$?
      log_msg "Enable LAT result (rc=\${RC}): \${OUT}"
      exit \${RC}
    elif [[ "\${AFTER_ACTION}" == "disconnect" ]]; then
      log_msg "Scheduled duration elapsed — disconnecting node \${LOCAL_NODE} from \${TARGET_NODE} (ilink 1)"
      OUT="$(run_ast "rpt cmd \${LOCAL_NODE} ilink 1 \${TARGET_NODE}")"
      RC=$?
      sleep 1
      # Ensure permanent links (ilink 13 / ilink 12) are also dropped if still linked
      if run_ast "rpt lstats \${LOCAL_NODE}" | grep -qE "(^|[[:space:]]|[^0-9])\${TARGET_NODE}([[:space:]]|$)" || run_ast "rpt xnode \${LOCAL_NODE}" | grep -qE "(^|,|[A-Za-z])\${TARGET_NODE}(,|[[:space:]]|$)"; then
        log_msg "Peer \${TARGET_NODE} still linked after ilink 1 — issuing permanent disconnect (ilink 11)"
        run_ast "rpt cmd \${LOCAL_NODE} ilink 11 \${TARGET_NODE}" >/dev/null || true
      fi
      log_msg "Disconnect result (rc=\${RC}): \${OUT}"
      exit \${RC}
    else
      log_msg "Finish phase no-op (afterAction=\${AFTER_ACTION})"
      exit 0
    fi
    ;;

  *)
    log_msg "ERROR: Unknown phase '\${PHASE}'"
    exit 1
    ;;
esac
`;
}

export async function syncAslSchedulesToCrontab(options: {
  schedules: AslScheduledConnection[];
  isLiveMode: boolean;
  workbenchDir: string;
  onLog?: (level: 'INFO' | 'WARN' | 'ERROR', message: string) => void;
}): Promise<{ scriptPath: string; cronLines: string[]; syncedToHostCrontab: boolean; warning?: string }> {
  const { schedules, isLiveMode, workbenchDir, onLog } = options;
  const scriptPath = isLiveMode
    ? LIVE_ASL_SCHED_SCRIPT_PATH
    : path.join(workbenchDir, 'asl_scheduled_link.sh');

  const cronLines = schedules.flatMap((sched) => buildAslScheduleCronLines(sched, scriptPath));
  const scriptContent = buildAslScheduledLinkScript();

  try {
    fs.mkdirSync(path.dirname(scriptPath), { recursive: true, mode: 0o755 });
    fs.writeFileSync(scriptPath, scriptContent, { encoding: 'utf8', mode: 0o755 });
    try {
      fs.chmodSync(scriptPath, 0o755);
    } catch {
      // ignore chmod failures on restricted filesystems
    }
  } catch (err) {
    const msg = `Failed to write ${scriptPath}: ${(err as Error).message}`;
    onLog?.('WARN', msg);
    return { scriptPath, cronLines, syncedToHostCrontab: false, warning: msg };
  }

  if (!isLiveMode) {
    try {
      fs.writeFileSync(
        path.join(workbenchDir, 'dvswitch-asl-schedules.cron'),
        cronLines.join('\n') + (cronLines.length > 0 ? '\n' : ''),
        'utf8'
      );
    } catch {
      // non-fatal preview file
    }
    return { scriptPath, cronLines, syncedToHostCrontab: false };
  }

  // Live Debian crontab sync — preserves all existing entries (including # DVSWITCH_ANN_* and user entries)
  try {
    let existing = '';
    try {
      const { stdout } = await execFileAsync('crontab', ['-l'], { timeout: 5000 });
      existing = stdout;
    } catch {
      existing = '';
    }

    const preserved = existing
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '' && !line.includes(ASL_SCHED_TAG_PREFIX));

    const nextLines = [...preserved, ...cronLines];
    const nextContent = nextLines.length > 0 ? `${nextLines.join('\n')}\n` : '';

    await new Promise<void>((resolve, reject) => {
      const child = spawn('crontab', ['-'], { shell: false, stdio: ['pipe', 'ignore', 'pipe'] });
      let settled = false;
      let errOut = '';
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        reject(new Error('crontab update timed out after 10s'));
      }, 10_000);

      child.stderr?.on('data', (d: Buffer) => {
        errOut += d.toString('utf8');
      });
      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(errOut.trim() || `crontab exited ${code}`));
      });
      child.stdin?.write(nextContent);
      child.stdin?.end();
    });

    onLog?.(
      'INFO',
      `Synced ${schedules.length} ASL scheduled connection(s) (${cronLines.length} crontab line(s)) and updated ${scriptPath}.`
    );
    return { scriptPath, cronLines, syncedToHostCrontab: true };
  } catch (err) {
    const msg = `Crontab sync failed: ${(err as Error).message}`;
    onLog?.('WARN', msg);
    return { scriptPath, cronLines, syncedToHostCrontab: false, warning: msg };
  }
}
