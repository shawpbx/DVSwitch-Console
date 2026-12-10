import type { StationIdentity, StationTimezoneMode } from '../types/dvswitch';

export function isValidIanaTimezone(tz: unknown): tz is string {
  if (typeof tz !== 'string') return false;
  const trimmed = tz.trim();
  if (!trimmed || trimmed.length > 64 || !/^[A-Za-z0-9_/+.-]+$/.test(trimmed)) {
    return false;
  }
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: trimmed }).format(new Date(0));
    return true;
  } catch {
    return false;
  }
}

export function getRuntimeFallbackTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (isValidIanaTimezone(tz)) return tz;
  } catch {
    // ignore
  }
  return 'UTC';
}

const US_STATE_TIMEZONES: Record<string, string> = {
  ME: 'America/New_York',
  NH: 'America/New_York',
  VT: 'America/New_York',
  MA: 'America/New_York',
  RI: 'America/New_York',
  CT: 'America/New_York',
  NY: 'America/New_York',
  NJ: 'America/New_York',
  PA: 'America/New_York',
  DE: 'America/New_York',
  MD: 'America/New_York',
  DC: 'America/New_York',
  VA: 'America/New_York',
  WV: 'America/New_York',
  NC: 'America/New_York',
  SC: 'America/New_York',
  GA: 'America/New_York',
  OH: 'America/New_York',
  PR: 'America/Puerto_Rico',
  VI: 'America/Puerto_Rico',
  AL: 'America/Chicago',
  AR: 'America/Chicago',
  IL: 'America/Chicago',
  IA: 'America/Chicago',
  LA: 'America/Chicago',
  MN: 'America/Chicago',
  MS: 'America/Chicago',
  MO: 'America/Chicago',
  OK: 'America/Chicago',
  WI: 'America/Chicago',
  CO: 'America/Denver',
  MT: 'America/Denver',
  NM: 'America/Denver',
  UT: 'America/Denver',
  WY: 'America/Denver',
  AZ: 'America/Phoenix',
  CA: 'America/Los_Angeles',
  WA: 'America/Los_Angeles',
  AK: 'America/Anchorage',
  HI: 'Pacific/Honolulu',
};

const CA_PROVINCE_TIMEZONES: Record<string, string> = {
  BC: 'America/Vancouver',
  YT: 'America/Whitehorse',
  AB: 'America/Edmonton',
  NT: 'America/Yellowknife',
  SK: 'America/Regina',
  MB: 'America/Winnipeg',
  ON: 'America/Toronto',
  QC: 'America/Toronto',
  NB: 'America/Moncton',
  NS: 'America/Halifax',
  PE: 'America/Halifax',
  NL: 'America/St_Johns',
};

const COUNTRY_DEFAULT_TIMEZONES: Record<string, string> = {
  GB: 'Europe/London',
  UK: 'Europe/London',
  IE: 'Europe/Dublin',
  DE: 'Europe/Berlin',
  FR: 'Europe/Paris',
  IT: 'Europe/Rome',
  ES: 'Europe/Madrid',
  NL: 'Europe/Amsterdam',
  SE: 'Europe/Stockholm',
  CH: 'Europe/Zurich',
  JP: 'Asia/Tokyo',
  NZ: 'Pacific/Auckland',
};

export function inferOfflineTimezoneFromLocation(opts: {
  lat?: number;
  lon?: number;
  country?: string;
  state?: string;
}): string {
  const country = (opts.country ?? '').trim().toUpperCase();
  const state = (opts.state ?? '').trim().toUpperCase();
  const lon = typeof opts.lon === 'number' && Number.isFinite(opts.lon) ? opts.lon : undefined;

  if (country === 'US' || (!country && state && (US_STATE_TIMEZONES[state] || ['FL', 'TN', 'KY', 'IN', 'MI', 'TX', 'KS', 'NE', 'SD', 'ND', 'ID', 'OR', 'NV'].includes(state)))) {
    if (state && US_STATE_TIMEZONES[state]) {
      return US_STATE_TIMEZONES[state];
    }
    if (state && lon !== undefined) {
      if (state === 'FL') return lon < -85.2 ? 'America/Chicago' : 'America/New_York';
      if (state === 'TN') return lon < -85.3 ? 'America/Chicago' : 'America/New_York';
      if (state === 'KY') return lon < -85.8 ? 'America/Chicago' : 'America/New_York';
      if (state === 'IN') return lon < -86.8 ? 'America/Chicago' : 'America/Indiana/Indianapolis';
      if (state === 'MI') return lon < -87.5 ? 'America/Chicago' : 'America/Detroit';
      if (state === 'TX') return lon < -104.5 ? 'America/Denver' : 'America/Chicago';
      if (state === 'KS' || state === 'NE' || state === 'SD' || state === 'ND') {
        return lon < -101.0 ? 'America/Denver' : 'America/Chicago';
      }
      if (state === 'ID') return lon < -116.0 ? 'America/Los_Angeles' : 'America/Boise';
      if (state === 'OR') return lon > -118.0 ? 'America/Boise' : 'America/Los_Angeles';
      if (state === 'NV') return lon > -114.2 ? 'America/Denver' : 'America/Los_Angeles';
    }
    if (lon !== undefined) {
      if (lon < -150) return 'Pacific/Honolulu';
      if (lon < -128) return 'America/Anchorage';
      if (lon < -114.5) return 'America/Los_Angeles';
      if (lon < -102) return 'America/Denver';
      if (lon < -86) return 'America/Chicago';
      return 'America/New_York';
    }
  }

  if (country === 'CA' && state && CA_PROVINCE_TIMEZONES[state]) {
    return CA_PROVINCE_TIMEZONES[state];
  }

  if (country === 'AU' && lon !== undefined) {
    if (lon < 129) return 'Australia/Perth';
    if (lon < 141) return 'Australia/Adelaide';
    return 'Australia/Sydney';
  }

  if (country === 'MX' && lon !== undefined) {
    if (lon < -112) return 'America/Tijuana';
    if (lon < -105) return 'America/Mazatlan';
    return 'America/Mexico_City';
  }

  if (country && COUNTRY_DEFAULT_TIMEZONES[country]) {
    return COUNTRY_DEFAULT_TIMEZONES[country];
  }

  if (lon !== undefined) {
    const offsetHours = Math.max(-12, Math.min(14, Math.round(lon / 15)));
    if (offsetHours === 0) return 'UTC';
    // POSIX Etc/GMT signs are inverted: UTC-8 is Etc/GMT+8
    const etcSign = offsetHours > 0 ? '-' : '+';
    const candidate = `Etc/GMT${etcSign}${Math.abs(offsetHours)}`;
    if (isValidIanaTimezone(candidate)) return candidate;
  }

  return getRuntimeFallbackTimezone();
}

export function resolveEffectiveTimezone(
  station?: Pick<StationIdentity, 'timezoneMode' | 'timezone'> | null,
  hostSystemTimezone?: string | null
): { timeZone: string; mode: StationTimezoneMode; sourceLabel: string } {
  const hostTz = isValidIanaTimezone(hostSystemTimezone)
    ? hostSystemTimezone
    : getRuntimeFallbackTimezone();
  const mode: StationTimezoneMode =
    station?.timezoneMode === 'host-system' ? 'host-system' : 'auto-zip';

  if (mode === 'host-system') {
    return {
      timeZone: hostTz,
      mode: 'host-system',
      sourceLabel: 'Host System Time',
    };
  }

  if (isValidIanaTimezone(station?.timezone)) {
    return {
      timeZone: station.timezone,
      mode: 'auto-zip',
      sourceLabel: 'Auto from ZIP / Postal Code',
    };
  }

  return {
    timeZone: hostTz,
    mode: 'auto-zip',
    sourceLabel: 'Host System Fallback',
  };
}

export function formatClockParts(
  date: Date,
  timeZone: string
): { dateText: string; timeText: string; tzShort: string } {
  const safeTz = isValidIanaTimezone(timeZone) ? timeZone : 'UTC';
  try {
    const dateText = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      weekday: 'short',
      month: 'short',
      day: '2-digit',
      year: 'numeric',
    }).format(date);

    const timeParts = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
      timeZoneName: 'short',
    }).formatToParts(date);

    const tzShort =
      timeParts.find((p) => p.type === 'timeZoneName')?.value ?? safeTz;
    const timeText = timeParts
      .filter((p) => p.type !== 'timeZoneName')
      .map((p) => p.value)
      .join('')
      .trim();

    return { dateText, timeText, tzShort };
  } catch {
    return {
      dateText: date.toDateString(),
      timeText: date.toTimeString().slice(0, 8),
      tzShort: safeTz,
    };
  }
}

export function getHourMinuteInTimezone(
  date: Date,
  timeZone?: string | null
): { hour: number; minute: number } {
  const safeTz = isValidIanaTimezone(timeZone) ? timeZone : undefined;
  if (!safeTz) {
    return { hour: date.getHours(), minute: date.getMinutes() };
  }
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: safeTz,
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(date);
    const hourVal = Number.parseInt(parts.find((p) => p.type === 'hour')?.value ?? '', 10);
    const minVal = Number.parseInt(parts.find((p) => p.type === 'minute')?.value ?? '', 10);
    if (Number.isFinite(hourVal) && Number.isFinite(minVal)) {
      return { hour: hourVal % 24, minute: minVal };
    }
  } catch {
    // fall through
  }
  return { hour: date.getHours(), minute: date.getMinutes() };
}
