import { useEffect, useMemo, useState } from 'react';
import { BadgeCheck, RotateCcw, Save } from 'lucide-react';
import type { StationIdentity } from '../types/dvswitch';

interface StationIdViewProps {
  station: StationIdentity;
  onSaveStation: (station: StationIdentity) => Promise<void>;
}

export function StationIdView({ station, onSaveStation }: StationIdViewProps) {
  const [draft, setDraft] = useState<StationIdentity>(station);
  const [saving, setSaving] = useState(false);
  const [savedFeedback, setSavedFeedback] = useState(false);

  useEffect(() => {
    setDraft(station);
  }, [station]);

  const isDirty = useMemo(
    () =>
      draft.callsign !== station.callsign ||
      draft.dmrId !== station.dmrId ||
      draft.repeaterSuffix !== station.repeaterSuffix ||
      draft.gridSquare !== station.gridSquare ||
      draft.location !== station.location,
    [draft, station]
  );

  const computedRepeaterId = `${draft.dmrId || '1234567'}${(draft.repeaterSuffix || '01').padStart(2, '0')}`;
  const cleanCallsign = draft.callsign.trim().toUpperCase() || 'N0CALL';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveStation(draft);
      setSavedFeedback(true);
      window.setTimeout(() => setSavedFeedback(false), 2600);
    } finally {
      setSaving(false);
    }
  };

  const handleRevert = () => {
    setDraft(station);
    setSavedFeedback(false);
  };

  const defaultInheritanceRows = [
    {
      module: 'Bridge Config (mmdvm_bridge-<slug>.ini & <slug>.ini)',
      fields: `Callsign=${cleanCallsign}, Id=${computedRepeaterId}, Location=${draft.location || '—'}, Grid=${draft.gridSquare || '—'}`,
      overrideWhere: 'Optional per-bridge overrides in Bridge Parameters & YSF Callsign',
    },
    {
      module: 'Analog_Bridge.ini (Analog_Bridge_<slug>.ini)',
      fields: `gatewayDmrId=${draft.dmrId || '1234567'}, repeaterID=${computedRepeaterId}`,
      overrideWhere: 'Editable per instance under [AMBE_AUDIO] in Analog_Bridge.ini',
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
                Global default callsign, CCS7 DMR ID, node suffix, grid square, and location used across all DVSwitch, ASL3, EchoLink, and Analog_Reflector configurations (can still be overridden per config)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isDirty && (
              <span className="font-mono text-[11px] text-[#F59E0B] whitespace-nowrap">
                Unsaved edits
              </span>
            )}
            {savedFeedback && !isDirty && (
              <span className="font-mono text-[11px] text-[#22C55E] whitespace-nowrap">
                Saved
              </span>
            )}
            <button
              type="button"
              disabled={!isDirty || saving}
              onClick={handleRevert}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#334155] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Revert</span>
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-md bg-[#0284C7] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#0369A1] disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{saving ? 'Saving...' : 'Save Station ID'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <div>
            <label htmlFor="station-callsign" className="block text-xs text-[#94A3B8]">
              Callsign
            </label>
            <input
              id="station-callsign"
              type="text"
              value={draft.callsign}
              onChange={(e) => {
                setSavedFeedback(false);
                setDraft({ ...draft, callsign: e.target.value.toUpperCase().slice(0, 12) });
              }}
              placeholder="W1AW"
              className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="station-dmr-id" className="block text-xs text-[#94A3B8]">
              DMR / CCS7 ID
            </label>
            <input
              id="station-dmr-id"
              type="text"
              value={draft.dmrId}
              onChange={(e) => {
                setSavedFeedback(false);
                setDraft({ ...draft, dmrId: e.target.value.replace(/\D/g, '').slice(0, 9) });
              }}
              placeholder="3100001"
              className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="station-node-suffix" className="block text-xs text-[#94A3B8]">
              Node Suffix
            </label>
            <input
              id="station-node-suffix"
              type="text"
              maxLength={2}
              value={draft.repeaterSuffix}
              onChange={(e) => {
                setSavedFeedback(false);
                setDraft({
                  ...draft,
                  repeaterSuffix: e.target.value.replace(/\D/g, '').slice(0, 2),
                });
              }}
              placeholder="01"
              className="mt-1.5 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
            />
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

          <div className="sm:col-span-2">
            <label htmlFor="station-location" className="block text-xs text-[#94A3B8]">
              Location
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

        <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 rounded-md border border-[#1E2734] bg-[#0B0F14] px-4 py-2.5 font-mono text-xs tabular-nums">
          <span className="text-[#94A3B8]">
            Station: <strong className="text-[#EEF2F6]">{cleanCallsign}</strong>
          </span>
          <span className="text-[#94A3B8]">
            9-Digit Repeater ID: <strong className="text-[#38BDF8]">{computedRepeaterId}</strong>
          </span>
          <span className="text-[#94A3B8]">
            Grid: <strong className="text-[#EEF2F6]">{draft.gridSquare || '—'}</strong>
          </span>
          <span className="text-[#94A3B8]">
            QTH: <strong className="text-[#EEF2F6]">{draft.location || '—'}</strong>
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
