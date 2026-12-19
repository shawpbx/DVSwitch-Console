import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BadgeCheck,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Radio,
  RotateCcw,
  Save,
  Search,
  Server,
} from 'lucide-react';
import type {
  CallsignLookupResult,
  StationIdentity,
  StationTimezoneMode,
  ZipLookupResult,
} from '../types/dvswitch';
import { authFetch } from '../lib/auth';
import { formatConsoleTitle } from '../lib/consoleTitle';
import { resolveWebPyucRepeaterId } from '../lib/generators';
import { formatClockParts, resolveEffectiveTimezone } from '../lib/timezone';

interface StationIdViewProps {
  station: StationIdentity;
  hostSystemTimezone?: string;
  dvswitchInstalled?: boolean;
  onSaveStation: (station: StationIdentity) => Promise<void>;
  onboardingMode?: boolean;
  nextStepInstaller?: boolean;
}

const POSTAL_COUNTRIES: { code: string; label: string }[] = [
  { code: 'us', label: 'US' },
  { code: 'ca', label: 'CA' },
  { code: 'gb', label: 'UK' },
  { code: 'au', label: 'AU' },
  { code: 'de', label: 'DE' },
  { code: 'fr', label: 'FR' },
  { code: 'jp', label: 'JP' },
  { code: 'mx', label: 'MX' },
  { code: 'nz', label: 'NZ' },
  { code: 'it', label: 'IT' },
  { code: 'es', label: 'ES' },
  { code: 'nl', label: 'NL' },
  { code: 'se', label: 'SE' },
  { code: 'ch', label: 'CH' },
];

export function StationIdView({
  station,
  hostSystemTimezone,
  dvswitchInstalled = false,
  onSaveStation,
  onboardingMode = false,
  nextStepInstaller = false,
}: StationIdViewProps) {
  const [draft, setDraft] = useState<StationIdentity>({
    ...station,
    clubName: station.clubName ?? '',
    nxdnId: station.nxdnId ?? '',
    ysfSuffix: station.ysfSuffix ?? (dvswitchInstalled ? 'RPT' : ''),
    zipCode: station.zipCode ?? '',
    timezoneMode: station.timezoneMode ?? 'auto-zip',
    timezone: station.timezone ?? '',
    brandmeisterPassword: station.brandmeisterPassword ?? '',
    brandmeisterSsid: station.brandmeisterSsid ?? '',
  });
  const [saving, setSaving] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [previewNow, setPreviewNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => {
      setPreviewNow(new Date());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  // RadioID Callsign -> DMR / NXDN lookup state
  const [lookingUpCallsign, setLookingUpCallsign] = useState(false);
  const [callsignLookup, setCallsignLookup] = useState<CallsignLookupResult | null>(null);
  const [callsignLookupStatus, setCallsignLookupStatus] = useState<{
    kind: 'info' | 'success' | 'error';
    text: string;
  } | null>(null);
  const lastLookedUpCallsignRef = useRef<string>('');

  // Zip Code -> Maidenhead Grid Square lookup state
  const [zipInput, setZipInput] = useState(station.zipCode ?? '');
  const [zipCountry, setZipCountry] = useState('us');
  const [lookingUpZip, setLookingUpZip] = useState(false);
  const [zipLookupStatus, setZipLookupStatus] = useState<{
    kind: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    setDraft({
      ...station,
      clubName: station.clubName ?? '',
      nxdnId: station.nxdnId ?? '',
      ysfSuffix: station.ysfSuffix ?? (dvswitchInstalled ? 'RPT' : ''),
      zipCode: station.zipCode ?? '',
      timezoneMode: station.timezoneMode ?? 'auto-zip',
      timezone: station.timezone ?? '',
      brandmeisterPassword: station.brandmeisterPassword ?? '',
      brandmeisterSsid: station.brandmeisterSsid ?? '',
    });
    setZipInput(station.zipCode ?? '');
  }, [station, dvswitchInstalled]);

  const isDirty = useMemo(
    () =>
      (draft.clubName ?? '') !== (station.clubName ?? '') ||
      draft.callsign !== station.callsign ||
      draft.dmrId !== station.dmrId ||
      (draft.nxdnId ?? '') !== (station.nxdnId ?? '') ||
      draft.repeaterSuffix !== station.repeaterSuffix ||
      (draft.ysfSuffix ?? '') !== (station.ysfSuffix ?? '') ||
      draft.gridSquare !== station.gridSquare ||
      draft.location !== station.location ||
      zipInput.trim() !== (station.zipCode ?? '').trim() ||
      (draft.timezoneMode ?? 'auto-zip') !== (station.timezoneMode ?? 'auto-zip') ||
      (draft.timezone ?? '') !== (station.timezone ?? '') ||
      (draft.brandmeisterPassword ?? '') !== (station.brandmeisterPassword ?? '') ||
      (draft.brandmeisterSsid ?? '') !== (station.brandmeisterSsid ?? '') ||
      draft.latitude !== station.latitude ||
      draft.longitude !== station.longitude,
    [draft, station, zipInput]
  );

  const previewConsoleTitle = formatConsoleTitle(draft.clubName);
  const resolvedTz = resolveEffectiveTimezone(draft, hostSystemTimezone);
  const activeClockPreview = formatClockParts(previewNow, resolvedTz.timeZone);
  const hostClockPreview = hostSystemTimezone
    ? formatClockParts(previewNow, hostSystemTimezone)
    : null;
  const zipClockPreview = draft.timezone
    ? formatClockParts(previewNow, draft.timezone)
    : null;
  const cleanCallsign = draft.callsign.trim().toUpperCase() || 'N0CALL';
  const cleanYsfSuffix = (draft.ysfSuffix ?? '').trim().toUpperCase();
  const computedYsfCallsign = cleanYsfSuffix
    ? `${cleanCallsign}-${cleanYsfSuffix}`
    : cleanCallsign;
  const computedRepeaterId = `${draft.dmrId || '1234567'}${(draft.repeaterSuffix || '01').padStart(2, '0')}`;
  const computedWebPyucBmId = resolveWebPyucRepeaterId({
    ...draft,
    dmrId: draft.dmrId || '1234567',
    repeaterSuffix: draft.repeaterSuffix || '01',
  });

  const runCallsignLookup = async (rawCallsign: string, force = false) => {
    const clean = rawCallsign.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!/^[A-Z0-9]{3,10}$/.test(clean)) {
      if (force) {
        setCallsignLookupStatus({
          kind: 'error',
          text: 'Enter a valid callsign (3–10 alphanumeric characters) before looking up RadioID.',
        });
      }
      return;
    }
    if (!force && lastLookedUpCallsignRef.current === clean) {
      return;
    }

    setLookingUpCallsign(true);
    setCallsignLookupStatus(null);
    lastLookedUpCallsignRef.current = clean;
    try {
      const res = await authFetch(`/api/lookup/callsign/${encodeURIComponent(clean)}`);
      const body = (await res.json().catch(() => ({}))) as CallsignLookupResult & {
        error?: string;
      };
      if (!res.ok) {
        setCallsignLookup(null);
        setCallsignLookupStatus({
          kind: 'error',
          text: body.error ?? 'RadioID lookup failed.',
        });
        return;
      }

      setCallsignLookup(body);
      if (!body.found) {
        setCallsignLookupStatus({
          kind: 'info',
          text: `No DMR or NXDN registration found on RadioID.net for ${clean}. Enter IDs manually if needed.`,
        });
        return;
      }

      setDraft((prev) => ({
        ...prev,
        dmrId: body.dmrId ?? prev.dmrId,
        nxdnId: body.nxdnId ?? prev.nxdnId ?? '',
        location: prev.location.trim() ? prev.location : body.location || prev.location,
      }));
      setSavedFeedback(false);
      setFormError(null);

      const foundBits: string[] = [];
      if (body.dmrId) {
        foundBits.push(
          body.dmrEntries.length > 1
            ? `DMR ${body.dmrId} (+${body.dmrEntries.length - 1} more)`
            : `DMR ${body.dmrId}`
        );
      }
      if (body.nxdnId) {
        foundBits.push(
          body.nxdnEntries.length > 1
            ? `NXDN ${body.nxdnId} (+${body.nxdnEntries.length - 1} more)`
            : `NXDN ${body.nxdnId}`
        );
      }
      setCallsignLookupStatus({
        kind: 'success',
        text: `RadioID.net matched ${clean}${body.name ? ` (${body.name})` : ''}: ${foundBits.join(' · ')}.`,
      });
    } catch {
      setCallsignLookupStatus({
        kind: 'error',
        text: 'Unable to reach RadioID.net lookup endpoint.',
      });
    } finally {
      setLookingUpCallsign(false);
    }
  };

  const runZipLookup = async () => {
    const cleanZip = zipInput.trim();
    if (!cleanZip) {
      setZipLookupStatus({
        kind: 'error',
        text: 'Enter a ZIP or postal code first.',
      });
      return;
    }

    setLookingUpZip(true);
    setZipLookupStatus(null);
    try {
      const res = await authFetch(
        `/api/lookup/zipcode?zip=${encodeURIComponent(cleanZip)}&country=${encodeURIComponent(zipCountry)}`
      );
      const body = (await res.json().catch(() => ({}))) as ZipLookupResult & {
        error?: string;
      };
      if (!res.ok) {
        setZipLookupStatus({
          kind: 'error',
          text: body.error ?? 'Could not resolve postal code to a Grid Square.',
        });
        return;
      }

      setDraft((prev) => ({
        ...prev,
        zipCode: body.zipCode,
        gridSquare: body.gridSquare,
        location: body.location || prev.location,
        latitude: body.latitude,
        longitude: body.longitude,
        timezone: body.timezone || prev.timezone,
      }));
      setSavedFeedback(false);
      setZipLookupStatus({
        kind: 'success',
        text: `Resolved ${body.zipCode} (${body.location}) → Grid ${body.gridSquare}${
          body.timezone ? ` · TZ ${body.timezone}` : ''
        } (${body.latitude.toFixed(4)}, ${body.longitude.toFixed(4)})`,
      });
    } catch {
      setZipLookupStatus({
        kind: 'error',
        text: 'Unable to reach postal code lookup service.',
      });
    } finally {
      setLookingUpZip(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!draft.callsign.trim()) {
      setFormError('Station Callsign is required.');
      return;
    }
    if (dvswitchInstalled) {
      const missing: string[] = [];
      if (!draft.dmrId.trim()) missing.push('DMR / CCS7 ID');
      if (!(draft.nxdnId ?? '').trim()) missing.push('NXDN ID');
      if (!draft.repeaterSuffix.trim()) missing.push('Node Suffix');
      if (!(draft.ysfSuffix ?? '').trim()) missing.push('YSF Suffix');
      if (missing.length > 0) {
        setFormError(
          `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} required when DVSwitch is installed.`
        );
        return;
      }
    }

    setSaving(true);
    try {
      await onSaveStation({
        ...draft,
        clubName: (draft.clubName ?? '').trim().slice(0, 48),
        callsign: draft.callsign.trim().toUpperCase(),
        dmrId: draft.dmrId.replace(/\D/g, ''),
        nxdnId: (draft.nxdnId ?? '').replace(/\D/g, ''),
        repeaterSuffix: draft.repeaterSuffix.replace(/\D/g, '').slice(0, 2),
        ysfSuffix: (draft.ysfSuffix ?? '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3),
        zipCode: zipInput.trim(),
        timezoneMode: (draft.timezoneMode ?? 'auto-zip') as StationTimezoneMode,
        timezone: (draft.timezone ?? '').trim(),
        brandmeisterPassword: (draft.brandmeisterPassword ?? '').trim(),
        brandmeisterSsid: (draft.brandmeisterSsid ?? '').replace(/\D/g, '').slice(0, 9),
        configured: true,
      });
      setSavedFeedback(true);
      window.setTimeout(() => setSavedFeedback(false), 2600);
    } finally {
      setSaving(false);
    }
  };

  const handleRevert = () => {
    setDraft({
      ...station,
      clubName: station.clubName ?? '',
      nxdnId: station.nxdnId ?? '',
      ysfSuffix: station.ysfSuffix ?? (dvswitchInstalled ? 'RPT' : ''),
      zipCode: station.zipCode ?? '',
      timezoneMode: station.timezoneMode ?? 'auto-zip',
      timezone: station.timezone ?? '',
      brandmeisterPassword: station.brandmeisterPassword ?? '',
      brandmeisterSsid: station.brandmeisterSsid ?? '',
    });
    setZipInput(station.zipCode ?? '');
    setSavedFeedback(false);
    setFormError(null);
  };

  const defaultInheritanceRows = [
    {
      module: 'MMDVM_Bridge (mmdvm_bridge-<slug>.ini & <slug>.ini)',
      fields: `Callsign=${cleanCallsign}, Id=${computedRepeaterId}, NXDN fallbackID=${draft.nxdnId || '—'}, Grid=${draft.gridSquare || '—'}`,
      overrideWhere: 'Optional per-instance overrides & DMR BrandMeister server/password in Analog_Bridge',
    },
    ...(dvswitchInstalled
      ? [
          {
            module: 'DVSwitch USRP Client (Web pyUC)',
            fields: `Callsign=${cleanCallsign}, BrandMeister Id=${computedWebPyucBmId}, gatewayDmrId=${draft.dmrId || '1234567'}`,
            overrideWhere: 'Uses Station Identity BrandMeister SSID; callsign/DMR ID overrideable in Web pyUC Settings',
          },
        ]
      : []),
    {
      module: 'YSFGateway (YSFGateway-<slug>.ini)',
      fields: `Callsign=${cleanCallsign}, Suffix=${cleanYsfSuffix || 'RPT'} (${computedYsfCallsign})`,
      overrideWhere: 'Editable per YSF instance in Analog_Bridge',
    },
    {
      module: 'Analog_Bridge (Analog_Bridge_<slug>.ini)',
      fields: `gatewayDmrId=${draft.dmrId || '1234567'}, repeaterID=${computedRepeaterId}`,
      overrideWhere: 'Editable per instance under [AMBE_AUDIO] in Analog_Bridge',
    },
    {
      module: 'ASL Configuration (ASL3 & EchoLink)',
      fields: `idrecording=|i${cleanCallsign}/R, EchoLink call=${cleanCallsign}-L, qth=${draft.location || '—'}`,
      overrideWhere: 'Editable per ASL node and EchoLink settings in ASL Configuration',
    },
    {
      module: 'Analog_Reflector (Analog_Reflector.json)',
      fields: `nodeName=${cleanCallsign}, dmrID=${draft.dmrId || '1234567'}`,
      overrideWhere: 'Editable directly in the Analog_Reflector tab',
    },
  ];

  return (
    <div className="space-y-6">
      {onboardingMode && (
        <div className="rounded-md border border-[#38BDF8]/40 bg-[#0F1B26] px-5 py-4 flex items-start gap-3">
          <Radio className="mt-0.5 h-5 w-5 shrink-0 text-[#38BDF8]" />
          <div>
            <h2 className="text-sm font-semibold text-[#EEF2F6]">
              {nextStepInstaller
                ? 'Step 1 of 2 — Configure Station ID'
                : 'Initial Setup — Configure Station ID'}
            </h2>
            <p className="mt-1 text-xs text-[#CBD5E1]">
              {nextStepInstaller
                ? 'Enter your amateur radio callsign below (and optionally look up your DMR/NXDN IDs and ZIP/Grid Square). After saving Station ID, you will pick which suites and modules (AllStarLink 3, DVSwitch, Reflectors, Weather Alerts, Announcements, PBX) to install.'
                : dvswitchInstalled
                ? 'Enter your amateur radio callsign below to automatically look up your DMR and NXDN IDs from RadioID.net, search your ZIP/postal code to populate your Maidenhead Grid Square, then save to open the console.'
                : 'Enter your amateur radio callsign below, search your ZIP/postal code to populate your Maidenhead Grid Square, then save to open the console. Digital IDs and suffixes are optional because DVSwitch is not installed.'}
            </p>
          </div>
        </div>
      )}

      {/* Station Identity Form Card */}
      <form
        onSubmit={handleSubmit}
        className="rounded-md border border-[#222B38] bg-[#11161D] p-5 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2734] pb-4">
          <div className="flex items-start gap-2.5">
            <BadgeCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#38BDF8]" />
            <div>
              <h2 className="text-sm font-semibold text-[#EEF2F6]">Station Identity</h2>
              <p className="mt-0.5 text-xs text-[#94A3B8]">
                Global default callsign, DMR/CCS7 ID, NXDN ID, node &amp; YSF suffixes, grid square, and location applied across DVSwitch, ASL3, EchoLink, and Analog_Reflector.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isDirty && !onboardingMode && (
              <span className="font-mono text-[11px] text-[#F59E0B] whitespace-nowrap">
                Unsaved edits
              </span>
            )}
            {savedFeedback && !isDirty && (
              <span className="font-mono text-[11px] text-[#22C55E] whitespace-nowrap">
                Saved
              </span>
            )}
            {!onboardingMode && (
              <button
                type="button"
                disabled={!isDirty || saving}
                onClick={handleRevert}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#334155] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Revert</span>
              </button>
            )}
            <button
              type="submit"
              disabled={saving || !draft.callsign.trim()}
              className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>
                {saving
                  ? 'Saving...'
                  : onboardingMode && nextStepInstaller
                  ? 'Save Station ID & Pick Packages'
                  : onboardingMode
                  ? 'Save Station ID & Open Console'
                  : 'Save Station ID'}
              </span>
            </button>
          </div>
        </div>

        {formError && (
          <div
            role="alert"
            className="flex items-center gap-2 rounded-md border border-[#DC2626]/50 bg-[#261114] px-3.5 py-2.5 text-xs text-[#FCA5A5]"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        {/* Console Identification: Club / Group Name */}
        <div className="rounded-md border border-[#1E2734] bg-[#0D1219] p-4">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-3 md:items-end">
            <div className="md:col-span-2">
              <label htmlFor="station-club-name" className="block text-xs text-[#94A3B8]">
                Club / Group Name{' '}
                <span className="text-[#64748B]">(Optional — Console &amp; Browser Tab Title)</span>
              </label>
              <input
                id="station-club-name"
                type="text"
                value={draft.clubName ?? ''}
                onChange={(e) => {
                  setSavedFeedback(false);
                  setDraft({ ...draft, clubName: e.target.value.slice(0, 48) });
                }}
                placeholder="e.g. GTARC"
                maxLength={48}
                className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
              <p className="mt-1 text-[11px] text-[#64748B]">
                Identifies this console in your browser tab, login screen, and navigation header. Leave blank for the default DVSwitch Console title.
              </p>
            </div>
            <div className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-2.5">
              <div className="text-[10px] uppercase tracking-wider text-[#64748B]">
                Browser Tab Preview
              </div>
              <div className="mt-1 truncate font-mono text-xs font-semibold text-[#38BDF8]">
                {previewConsoleTitle}
              </div>
            </div>
          </div>
        </div>

        {/* Row 1: Callsign (with RadioID Auto-Lookup) + Digital IDs & Suffixes */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <div className="sm:col-span-2">
            <label htmlFor="station-callsign" className="block text-xs text-[#94A3B8]">
              Callsign <span className="text-[#38BDF8]">*</span>
            </label>
            <div className="mt-1.5 flex gap-2">
              <input
                id="station-callsign"
                type="text"
                value={draft.callsign}
                onChange={(e) => {
                  setSavedFeedback(false);
                  setFormError(null);
                  setDraft({
                    ...draft,
                    callsign: e.target.value.toUpperCase().replace(/[^A-Z0-9/-]/g, '').slice(0, 12),
                  });
                }}
                onBlur={() => {
                  if (draft.callsign.trim().length >= 3) {
                    void runCallsignLookup(draft.callsign, false);
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && draft.callsign.trim().length >= 3) {
                    e.preventDefault();
                    void runCallsignLookup(draft.callsign, true);
                  }
                }}
                placeholder="W1AW"
                required
                className="min-w-0 flex-1 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
              <button
                type="button"
                disabled={lookingUpCallsign || draft.callsign.trim().length < 3}
                onClick={() => void runCallsignLookup(draft.callsign, true)}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-2 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                title="Auto-populate DMR ID and NXDN ID from RadioID.net"
              >
                {lookingUpCallsign ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#38BDF8]" />
                ) : (
                  <Search className="h-3.5 w-3.5 text-[#38BDF8]" />
                )}
                <span>{lookingUpCallsign ? 'Looking up...' : 'Lookup IDs'}</span>
              </button>
            </div>
            <p className="mt-1 text-[11px] text-[#64748B]">
              Auto-populates DMR &amp; NXDN IDs from RadioID.net when you tab out or click Lookup IDs.
            </p>
          </div>

          <div>
            <label htmlFor="station-dmr-id" className="block text-xs text-[#94A3B8]">
              DMR / CCS7 ID{' '}
              {dvswitchInstalled ? (
                <span className="text-[#38BDF8]">*</span>
              ) : (
                <span className="text-[#64748B]">(Optional)</span>
              )}
            </label>
            <input
              id="station-dmr-id"
              type="text"
              value={draft.dmrId}
              onChange={(e) => {
                setSavedFeedback(false);
                setFormError(null);
                setDraft({ ...draft, dmrId: e.target.value.replace(/\D/g, '').slice(0, 9) });
              }}
              placeholder={dvswitchInstalled ? '3100001' : 'Optional'}
              required={dvswitchInstalled}
              className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="station-nxdn-id" className="block text-xs text-[#94A3B8]">
              NXDN ID{' '}
              {dvswitchInstalled ? (
                <span className="text-[#38BDF8]">*</span>
              ) : (
                <span className="text-[#64748B]">(Optional)</span>
              )}
            </label>
            <input
              id="station-nxdn-id"
              type="text"
              value={draft.nxdnId ?? ''}
              onChange={(e) => {
                setSavedFeedback(false);
                setFormError(null);
                setDraft({ ...draft, nxdnId: e.target.value.replace(/\D/g, '').slice(0, 7) });
              }}
              placeholder={dvswitchInstalled ? '10001' : 'Optional'}
              required={dvswitchInstalled}
              className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="station-node-suffix" className="block text-xs text-[#94A3B8]">
              Node Suffix{' '}
              {dvswitchInstalled ? (
                <span className="text-[#38BDF8]">*</span>
              ) : (
                <span className="text-[#64748B]">(Optional)</span>
              )}
            </label>
            <input
              id="station-node-suffix"
              type="text"
              maxLength={2}
              value={draft.repeaterSuffix}
              onChange={(e) => {
                setSavedFeedback(false);
                setFormError(null);
                setDraft({
                  ...draft,
                  repeaterSuffix: e.target.value.replace(/\D/g, '').slice(0, 2),
                });
              }}
              placeholder={dvswitchInstalled ? '11' : 'Optional'}
              required={dvswitchInstalled}
              className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="station-ysf-suffix" className="block text-xs text-[#94A3B8]">
              YSF Suffix{' '}
              {dvswitchInstalled ? (
                <span className="text-[#38BDF8]">*</span>
              ) : (
                <span className="text-[#64748B]">(Optional)</span>
              )}
            </label>
            <input
              id="station-ysf-suffix"
              type="text"
              maxLength={3}
              value={draft.ysfSuffix ?? ''}
              onChange={(e) => {
                setSavedFeedback(false);
                setFormError(null);
                setDraft({
                  ...draft,
                  ysfSuffix: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3),
                });
              }}
              placeholder={dvswitchInstalled ? 'RPT' : 'Optional'}
              required={dvswitchInstalled}
              className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
        </div>

        {!dvswitchInstalled && (
          <p className="text-[11px] text-[#64748B]">
            DVSwitch is not installed on this host — DMR/CCS7 ID, NXDN ID, Node Suffix, and YSF Suffix are optional.
          </p>
        )}

        {/* DVSwitch Web pyUC BrandMeister SSID (only shown when DVSwitch is installed) */}
        {dvswitchInstalled && (
          <div className="rounded-md border border-[#1E2734] bg-[#0D1219] p-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3 md:items-end">
              <div className="md:col-span-2">
                <label htmlFor="station-bm-ssid" className="block text-xs text-[#94A3B8]">
                  BrandMeister SSID{' '}
                  <span className="text-[#64748B]">(DVSwitch USRP Client / Web pyUC)</span>
                </label>
                <input
                  id="station-bm-ssid"
                  type="text"
                  maxLength={9}
                  value={draft.brandmeisterSsid ?? ''}
                  onChange={(e) => {
                    setSavedFeedback(false);
                    setDraft({
                      ...draft,
                      brandmeisterSsid: e.target.value.replace(/\D/g, '').slice(0, 9),
                    });
                  }}
                  placeholder="e.g. 02 (2-digit ESSID) or 310000102 (full 9-digit ID)"
                  className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-[#64748B]">
                  Dedicated BrandMeister hotspot SSID used by DVSwitch USRP Client (Web pyUC) so it connects independently without colliding with your main DMR Node Suffix. Enter a 2-digit SSID (01–99) or full 9-digit BrandMeister ID; leave blank to fall back to Node Suffix.
                </p>
              </div>
              <div className="rounded-md border border-[#222B38] bg-[#0B0F14] px-3.5 py-2.5">
                <div className="text-[10px] uppercase tracking-wider text-[#64748B]">
                  Effective Web pyUC BrandMeister ID
                </div>
                <div className="mt-1 truncate font-mono text-xs font-semibold text-[#38BDF8] tabular-nums">
                  {computedWebPyucBmId}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* RadioID Lookup Feedback & Multi-ID Picker */}
        {(callsignLookupStatus ||
          (callsignLookup &&
            (callsignLookup.dmrEntries.length > 1 || callsignLookup.nxdnEntries.length > 1))) && (
          <div className="rounded-md border border-[#1E2734] bg-[#0D1219] px-4 py-3 space-y-2.5 text-xs">
            {callsignLookupStatus && (
              <div
                className={`flex items-center gap-2 ${
                  callsignLookupStatus.kind === 'success'
                    ? 'text-[#22C55E]'
                    : callsignLookupStatus.kind === 'error'
                    ? 'text-[#FCA5A5]'
                    : 'text-[#94A3B8]'
                }`}
              >
                {callsignLookupStatus.kind === 'success' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>{callsignLookupStatus.text}</span>
              </div>
            )}

            {callsignLookup && callsignLookup.dmrEntries.length > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] text-[#94A3B8]">Select DMR ID:</span>
                {callsignLookup.dmrEntries.map((entry) => {
                  const active = draft.dmrId === entry.id;
                  return (
                    <button
                      key={`dmr-${entry.id}`}
                      type="button"
                      onClick={() => {
                        setDraft((prev) => ({ ...prev, dmrId: entry.id }));
                        setSavedFeedback(false);
                      }}
                      className={`rounded border px-2 py-1 font-mono text-[11px] tabular-nums cursor-pointer ${
                        active
                          ? 'border-[#38BDF8] bg-[#142536] text-[#38BDF8]'
                          : 'border-[#222B38] bg-[#0B0F14] text-[#CBD5E1] hover:border-[#334155]'
                      }`}
                    >
                      {entry.id}
                    </button>
                  );
                })}
              </div>
            )}

            {callsignLookup && callsignLookup.nxdnEntries.length > 1 && (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] text-[#94A3B8]">Select NXDN ID:</span>
                {callsignLookup.nxdnEntries.map((entry) => {
                  const active = (draft.nxdnId ?? '') === entry.id;
                  return (
                    <button
                      key={`nxdn-${entry.id}`}
                      type="button"
                      onClick={() => {
                        setDraft((prev) => ({ ...prev, nxdnId: entry.id }));
                        setSavedFeedback(false);
                      }}
                      className={`rounded border px-2 py-1 font-mono text-[11px] tabular-nums cursor-pointer ${
                        active
                          ? 'border-[#38BDF8] bg-[#142536] text-[#38BDF8]'
                          : 'border-[#222B38] bg-[#0B0F14] text-[#CBD5E1] hover:border-[#334155]'
                      }`}
                    >
                      {entry.id}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Row 2: ZIP Code -> Grid Square Search + Grid Square + Location */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6 border-t border-[#1E2734] pt-4">
          <div className="sm:col-span-2">
            <label htmlFor="station-zip-search" className="block text-xs text-[#94A3B8]">
              ZIP / Postal Code → Grid Square Search
            </label>
            <div className="mt-1.5 flex gap-2">
              <select
                aria-label="Postal code country"
                value={zipCountry}
                onChange={(e) => setZipCountry(e.target.value)}
                className="w-[70px] shrink-0 rounded-md border border-[#222B38] bg-[#0B0F14] px-2 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              >
                {POSTAL_COUNTRIES.map((c) => (
                  <option key={c.code} value={c.code}>
                    {c.label}
                  </option>
                ))}
              </select>
              <input
                id="station-zip-search"
                type="text"
                value={zipInput}
                onChange={(e) => {
                  setZipInput(e.target.value.slice(0, 16));
                  setZipLookupStatus(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void runZipLookup();
                  }
                }}
                placeholder="06111"
                className="min-w-0 flex-1 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
              <button
                type="button"
                disabled={lookingUpZip || !zipInput.trim()}
                onClick={() => void runZipLookup()}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-2 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {lookingUpZip ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#38BDF8]" />
                ) : (
                  <MapPin className="h-3.5 w-3.5 text-[#38BDF8]" />
                )}
                <span>{lookingUpZip ? 'Searching...' : 'Find Grid'}</span>
              </button>
            </div>
            {zipLookupStatus && (
              <p
                className={`mt-1.5 text-[11px] font-mono ${
                  zipLookupStatus.kind === 'success' ? 'text-[#22C55E]' : 'text-[#FCA5A5]'
                }`}
              >
                {zipLookupStatus.text}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="station-grid-square" className="block text-xs text-[#94A3B8]">
              Grid Square
            </label>
            <input
              id="station-grid-square"
              type="text"
              value={draft.gridSquare}
              onChange={(e) => {
                setSavedFeedback(false);
                setDraft({ ...draft, gridSquare: e.target.value.slice(0, 10) });
              }}
              placeholder="FN31pr"
              className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
            />
          </div>

          <div className="sm:col-span-3">
            <label htmlFor="station-location" className="block text-xs text-[#94A3B8]">
              Location (QTH)
            </label>
            <input
              id="station-location"
              type="text"
              value={draft.location}
              onChange={(e) => {
                setSavedFeedback(false);
                setDraft({ ...draft, location: e.target.value.slice(0, 64) });
              }}
              placeholder="Newington, CT"
              className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
            />
          </div>
        </div>

        {/* Row 3: Application Timezone Configuration */}
        <div className="border-t border-[#1E2734] pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <span className="flex items-center gap-1.5 text-xs font-medium text-[#EEF2F6]">
                <Clock className="h-3.5 w-3.5 text-[#38BDF8]" />
                Application Timezone
              </span>
              <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                Controls the live header clock and Quiet Hours schedules. Automatically detected from your ZIP / Postal Code or synced to the host server clock.
              </p>
            </div>
            <div className="inline-flex items-center gap-2 rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-1.5 font-mono text-xs tabular-nums">
              <span className="text-[#94A3B8]">{activeClockPreview.dateText}</span>
              <span className="text-[#334155]">·</span>
              <span className="font-semibold text-[#EEF2F6]">{activeClockPreview.timeText}</span>
              <span className="text-[#38BDF8]">{activeClockPreview.tzShort}</span>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <button
              type="button"
              onClick={() => {
                setSavedFeedback(false);
                setDraft((prev) => ({ ...prev, timezoneMode: 'auto-zip' }));
              }}
              className={`flex items-start gap-3 rounded-md border p-3 text-left transition-colors cursor-pointer ${
                (draft.timezoneMode ?? 'auto-zip') === 'auto-zip'
                  ? 'border-[#38BDF8] bg-[#38BDF8]/10'
                  : 'border-[#222B38] bg-[#0B0F14] hover:border-[#334155]'
              }`}
            >
              <MapPin
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  (draft.timezoneMode ?? 'auto-zip') === 'auto-zip'
                    ? 'text-[#38BDF8]'
                    : 'text-[#64748B]'
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#EEF2F6]">
                    Automatic from ZIP / Postal Code
                  </span>
                  {(draft.timezoneMode ?? 'auto-zip') === 'auto-zip' && (
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-wide text-[#38BDF8]">
                      Active
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                  Detects the timezone from your ZIP / Postal Code and updates the host OS timezone via <code className="font-mono text-[#CBD5E1]">timedatectl set-timezone</code> on save.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[11px]">
                  <span className="text-[#CBD5E1]">
                    {draft.timezone || 'Will auto-detect on save'}
                  </span>
                  {zipClockPreview && (
                    <span className="text-[#38BDF8] tabular-nums">
                      ({zipClockPreview.timeText} {zipClockPreview.tzShort})
                    </span>
                  )}
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setSavedFeedback(false);
                setDraft((prev) => ({ ...prev, timezoneMode: 'host-system' }));
              }}
              className={`flex items-start gap-3 rounded-md border p-3 text-left transition-colors cursor-pointer ${
                draft.timezoneMode === 'host-system'
                  ? 'border-[#38BDF8] bg-[#38BDF8]/10'
                  : 'border-[#222B38] bg-[#0B0F14] hover:border-[#334155]'
              }`}
            >
              <Server
                className={`mt-0.5 h-4 w-4 shrink-0 ${
                  draft.timezoneMode === 'host-system' ? 'text-[#38BDF8]' : 'text-[#64748B]'
                }`}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#EEF2F6]">
                    Match Host System Time
                  </span>
                  {draft.timezoneMode === 'host-system' && (
                    <span className="font-mono text-[10px] font-semibold uppercase tracking-wide text-[#38BDF8]">
                      Active
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                  Follows the Linux host&apos;s configured OS timezone directly.
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-2 font-mono text-[11px]">
                  <span className="text-[#CBD5E1]">
                    {hostSystemTimezone || 'Host OS Default'}
                  </span>
                  {hostClockPreview && (
                    <span className="text-[#38BDF8] tabular-nums">
                      ({hostClockPreview.timeText} {hostClockPreview.tzShort})
                    </span>
                  )}
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Summary Strip */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 rounded-md border border-[#1E2734] bg-[#0B0F14] px-4 py-2.5 font-mono text-xs tabular-nums">
          <span className="text-[#94A3B8]">
            Console: <strong className="text-[#38BDF8]">{previewConsoleTitle}</strong>
          </span>
          <span className="text-[#94A3B8]">
            Station: <strong className="text-[#EEF2F6]">{cleanCallsign}</strong>
          </span>
          <span className="text-[#94A3B8]">
            Repeater ID: <strong className="text-[#38BDF8]">{computedRepeaterId}</strong>
          </span>
          {dvswitchInstalled && (
            <span className="text-[#94A3B8]">
              Web pyUC BM ID: <strong className="text-[#38BDF8]">{computedWebPyucBmId}</strong>
            </span>
          )}
          <span className="text-[#94A3B8]">
            YSF ID: <strong className="text-[#38BDF8]">{computedYsfCallsign}</strong>
          </span>
          <span className="text-[#94A3B8]">
            NXDN ID: <strong className="text-[#EEF2F6]">{draft.nxdnId || '—'}</strong>
          </span>
          <span className="text-[#94A3B8]">
            Grid: <strong className="text-[#EEF2F6]">{draft.gridSquare || '—'}</strong>
          </span>
          <span className="text-[#94A3B8]">
            QTH: <strong className="text-[#EEF2F6]">{draft.location || '—'}</strong>
          </span>
          <span className="text-[#94A3B8]">
            TZ: <strong className="text-[#38BDF8]">{resolvedTz.timeZone}</strong>
          </span>
        </div>
      </form>

      {/* Default Inheritance Reference */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
        <div className="border-b border-[#222B38] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-[#EEF2F6]">
            Default Propagation &amp; Per-Config Overrides
          </h3>
          <p className="mt-0.5 text-xs text-[#94A3B8]">
            Saving Station ID updates default values for any module that has not been customized. Custom values you configure in individual tabs are preserved.
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#1E2734] bg-[#0D1219] text-[#94A3B8]">
                <th className="px-5 py-2.5 font-medium">Configuration Module</th>
                <th className="px-5 py-2.5 font-medium">Default Values Applied</th>
                <th className="px-5 py-2.5 font-medium">Override Option</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A222E]">
              {defaultInheritanceRows.map((row) => (
                <tr key={row.module} className="hover:bg-[#141B25]">
                  <td className="px-5 py-3 font-medium text-[#EEF2F6] whitespace-nowrap">
                    {row.module}
                  </td>
                  <td className="px-5 py-3 font-mono text-[11px] text-[#38BDF8]">
                    {row.fields}
                  </td>
                  <td className="px-5 py-3 text-[#94A3B8]">{row.overrideWhere}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
