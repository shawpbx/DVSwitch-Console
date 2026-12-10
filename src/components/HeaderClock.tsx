import { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import type { StationIdentity } from '../types/dvswitch';
import { formatClockParts, resolveEffectiveTimezone } from '../lib/timezone';

interface HeaderClockProps {
  station?: Pick<StationIdentity, 'timezoneMode' | 'timezone' | 'zipCode'> | null;
  hostSystemTimezone?: string | null;
  onClick?: () => void;
}

export function HeaderClock({ station, hostSystemTimezone, onClick }: HeaderClockProps) {
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const { timeZone, mode, sourceLabel } = resolveEffectiveTimezone(station, hostSystemTimezone);
  const { dateText, timeText, tzShort } = formatClockParts(now, timeZone);

  const tooltip = [
    `Active Timezone: ${timeZone}`,
    mode === 'host-system'
      ? 'Source: Host System Time'
      : station?.zipCode?.trim()
      ? `Source: ${sourceLabel} (${station.zipCode.trim()})`
      : `Source: ${sourceLabel}`,
    onClick ? 'Click to configure timezone in Station ID' : null,
  ]
    .filter(Boolean)
    .join('\n');

  const content = (
    <>
      <Clock className="h-3.5 w-3.5 text-[#38BDF8] shrink-0" />
      <span className="hidden md:inline text-[11px] text-[#94A3B8] whitespace-nowrap">
        {dateText}
      </span>
      <span className="hidden md:inline text-[#334155]">·</span>
      <span className="font-mono text-xs font-medium text-[#EEF2F6] tabular-nums whitespace-nowrap">
        {timeText}
      </span>
      <span className="font-mono text-[10px] text-[#38BDF8] whitespace-nowrap">
        {tzShort}
      </span>
    </>
  );

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        title={tooltip}
        aria-label={`Current time ${timeText} ${tzShort} on ${dateText}. Click to configure timezone.`}
        className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-[#1E2734] bg-[#11161D] px-2.5 py-1 hover:border-[#38BDF8]/60 transition-colors cursor-pointer"
      >
        {content}
      </button>
    );
  }

  return (
    <div
      title={tooltip}
      className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-[#1E2734] bg-[#11161D] px-2.5 py-1"
    >
      {content}
    </div>
  );
}
