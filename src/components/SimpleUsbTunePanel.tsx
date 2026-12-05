import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Mic,
  Radio,
  RefreshCw,
  Save,
  Sliders,
  Square,
  Volume2,
  Zap,
} from 'lucide-react';
import type {
  SimpleUsbNodeSettings,
  SimpleUsbSignalState,
  SimpleUsbTuneActionResponse,
  SimpleUsbTuneMeterResponse,
  SimpleUsbTuneParamKey,
  SimpleUsbTuneRxLevel,
  SimpleUsbTuneSignals,
  SimpleUsbTuneStatusResponse,
} from '../types/dvswitch';
import { authFetch } from '../lib/auth';

interface SimpleUsbTunePanelProps {
  nodeNumber: string;
  currentSettings: SimpleUsbNodeSettings;
  onSyncSettings: (patch: Partial<SimpleUsbNodeSettings>) => void;
}

const DEFAULT_SIGNALS: SimpleUsbTuneSignals = {
  cosInput: 'UNKNOWN',
  cosComposite: 'UNKNOWN',
  ctcssInput: 'UNKNOWN',
  ptt: 'UNKNOWN',
};

const DEFAULT_RX_LEVEL: SimpleUsbTuneRxLevel = {
  raw: 0,
  deviationKhz: 0,
  percent: 0,
  zone: 'idle',
};

const METER_SEGMENTS = 40;

function segmentColor(index: number, active: boolean): string {
  const ratio = (index + 1) / METER_SEGMENTS;
  const khz = ratio * 8;
  if (!active) return 'bg-[#18212E]';
  if (khz >= 5.6) return 'bg-[#EF4444]';
  if (khz >= 4.4) return 'bg-[#F59E0B]';
  if (khz >= 2.0) return 'bg-[#22C55E]';
  return 'bg-[#38BDF8]';
}

function zoneText(zone: SimpleUsbTuneRxLevel['zone']): { label: string; color: string } {
  switch (zone) {
    case 'clip':
      return { label: 'CLIPPING', color: 'text-[#F87171]' };
    case 'hot':
      return { label: 'HIGH', color: 'text-[#FBBF24]' };
    case 'nominal':
      return { label: 'NOMINAL (3–5 kHz)', color: 'text-[#4ADE80]' };
    case 'low':
      return { label: 'LOW', color: 'text-[#38BDF8]' };
    default:
      return { label: 'IDLE', color: 'text-[#64748B]' };
  }
}

function signalMeta(
  state: SimpleUsbSignalState,
  keyedLabel = 'KEYED',
  clearLabel = 'CLEAR',
  accent: 'sky' | 'green' | 'amber' | 'red' = 'sky'
): { text: string; textClass: string; borderClass: string } {
  if (state === 'KEYED') {
    const map = {
      sky: { textClass: 'text-[#38BDF8]', borderClass: 'border-[#38BDF8]/50 bg-[#0C1D2E]' },
      green: { textClass: 'text-[#4ADE80]', borderClass: 'border-[#22C55E]/50 bg-[#0D2115]' },
      amber: { textClass: 'text-[#FBBF24]', borderClass: 'border-[#F59E0B]/50 bg-[#231B0B]' },
      red: { textClass: 'text-[#F87171]', borderClass: 'border-[#EF4444]/60 bg-[#2A1014]' },
    }[accent];
    return { text: keyedLabel, ...map };
  }
  if (state === 'CLEAR') {
    return {
      text: clearLabel,
      textClass: 'text-[#94A3B8]',
      borderClass: 'border-[#1E2734] bg-[#0B0F14]',
    };
  }
  return {
    text: 'N/A',
    textClass: 'text-[#64748B]',
    borderClass: 'border-[#1E2734] bg-[#0B0F14]',
  };
}

export function SimpleUsbTunePanel({
  nodeNumber,
  currentSettings,
  onSyncSettings,
}: SimpleUsbTunePanelProps) {
  const cleanNode = nodeNumber.replace(/\D/g, '').trim() || '1999';

  const [expanded, setExpanded] = useState(true);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [status, setStatus] = useState<SimpleUsbTuneStatusResponse | null>(null);
  const [liveSettings, setLiveSettings] = useState<SimpleUsbNodeSettings>(currentSettings);
  const [signals, setSignals] = useState<SimpleUsbTuneSignals>(DEFAULT_SIGNALS);
  const [rxLevel, setRxLevel] = useState<SimpleUsbTuneRxLevel>(DEFAULT_RX_LEVEL);
  const [peakHoldKhz, setPeakHoldKhz] = useState(0);
  const [monitoring, setMonitoring] = useState(false);
  const [lastMeterRaw, setLastMeterRaw] = useState('');
  const [echoMode, setEchoMode] = useState(false);
  const [flashActive, setFlashActive] = useState(false);
  const [pttKeyed, setPttKeyed] = useState(false);
  const [txSafetySec, setTxSafetySec] = useState(0);
  const [busyParam, setBusyParam] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [rawCliOutput, setRawCliOutput] = useState('');
  const [showRawCli, setShowRawCli] = useState(false);

  // Local draft values so RX, TX A, and rxboost can be adjusted and applied live to memory
  const [rxSlider, setRxSlider] = useState(currentSettings.rxmixerset);
  const [txASlider, setTxASlider] = useState(currentSettings.txmixaset);
  const [txBSlider, setTxBSlider] = useState(currentSettings.txmixbset);
  const [rxBoostDraft, setRxBoostDraft] = useState(Boolean(currentSettings.rxboost));
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const pollInFlightRef = useRef(false);
  const txActiveRef = useRef(false);
  const activeDeviceRef = useRef<string>(cleanNode);

  useEffect(() => {
    txActiveRef.current = flashActive || pttKeyed;
  }, [flashActive, pttKeyed]);

  useEffect(() => {
    activeDeviceRef.current = cleanNode;
  }, [cleanNode]);

  // Keep local slider baseline synced when user switches nodes or updates static fields before live load
  useEffect(() => {
    setLiveSettings(currentSettings);
    setRxSlider(currentSettings.rxmixerset);
    setTxASlider(currentSettings.txmixaset);
    setTxBSlider(currentSettings.txmixbset);
    setRxBoostDraft(Boolean(currentSettings.rxboost));
  }, [
    cleanNode,
    currentSettings.rxmixerset,
    currentSettings.txmixaset,
    currentSettings.txmixbset,
    currentSettings.carrierfrom,
    currentSettings.ctcssfrom,
    currentSettings.txmixa,
    currentSettings.txmixb,
    currentSettings.rxboost,
    currentSettings.preemphasis,
    currentSettings.deemphasis,
    currentSettings.plfilter,
    currentSettings.invertptt,
    currentSettings.duplex,
    currentSettings.rxaudiodelay,
    currentSettings.rxondelay,
  ]);

  const fetchStatus = useCallback(
    async (targetDevice?: string) => {
      const dev = (targetDevice || cleanNode).trim();
      setLoadingStatus(true);
      try {
        const res = await authFetch(
          `/api/allstar/simpleusb-tune/status?node=${encodeURIComponent(dev)}`,
          { cache: 'no-store' }
        );
        const data = (await res.json()) as SimpleUsbTuneStatusResponse & { error?: string };
        if (!res.ok) {
          setFeedback({ ok: false, text: data.error || 'Failed to query SimpleUSB tune status.' });
          return;
        }
        setStatus(data);
        setSignals(data.signals ?? DEFAULT_SIGNALS);
        setEchoMode(Boolean(data.echoMode));
        setFlashActive(Boolean(data.flashActive));
        setPttKeyed(Boolean(data.pttKeyed));
        setTxSafetySec(data.txSafetyRemainingSec ?? 0);
        setRawCliOutput(data.rawOutput || '');
        if (data.settings) {
          setLiveSettings(data.settings);
          setRxSlider(data.settings.rxmixerset);
          setTxASlider(data.settings.txmixaset);
          setTxBSlider(data.settings.txmixbset);
          setRxBoostDraft(Boolean(data.settings.rxboost));
        }
      } catch (err) {
        setFeedback({ ok: false, text: (err as Error).message });
      } finally {
        setLoadingStatus(false);
      }
    },
    [cleanNode]
  );

  const stopMeterBackend = useCallback(() => {
    void authFetch('/api/allstar/simpleusb-tune/meter/stop', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    }).catch(() => undefined);
  }, []);

  // Load status when panel mounts or selected node changes (keep live meter OFF until started)
  useEffect(() => {
    setMonitoring(false);
    setPeakHoldKhz(0);
    setRxLevel(DEFAULT_RX_LEVEL);
    setLastMeterRaw('');
    setFeedback(null);
    void fetchStatus(cleanNode);
  }, [cleanNode, fetchStatus]);

  // Safety unkey & stop live meter PTY on unmount or node change
  useEffect(() => {
    return () => {
      stopMeterBackend();
      if (txActiveRef.current) {
        void authFetch('/api/allstar/simpleusb-tune/action', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ node: activeDeviceRef.current, action: 'unkey' }),
        }).catch(() => undefined);
      }
    };
  }, [cleanNode, stopMeterBackend]);

  // Live 250ms polling loop for RX meter & COS/CTCSS/PTT signals
  useEffect(() => {
    if (!monitoring || !status?.available) return;
    let cancelled = false;

    const tick = async () => {
      if (cancelled || pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      try {
        const res = await authFetch(
          `/api/allstar/simpleusb-tune/meter?node=${encodeURIComponent(cleanNode)}`,
          { cache: 'no-store' }
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as SimpleUsbTuneMeterResponse;
        if (cancelled) return;
        if (!data.available) {
          setMonitoring(false);
          if (data.message) {
            setFeedback({ ok: false, text: data.message });
          }
          return;
        }
        setRxLevel(data.rxLevel);
        setPeakHoldKhz((prev) =>
          data.rxLevel.deviationKhz >= prev
            ? data.rxLevel.deviationKhz
            : Math.max(0, Number((prev - 0.18).toFixed(2)))
        );
        setSignals(data.signals);
        setFlashActive(Boolean(data.flashActive));
        setPttKeyed(Boolean(data.pttKeyed));
        setTxSafetySec(data.txSafetyRemainingSec ?? 0);
        if (data.rawMeterLine) {
          setLastMeterRaw(data.rawMeterLine);
        }
      } catch {
        // Ignore transient poll errors
      } finally {
        pollInFlightRef.current = false;
      }
    };

    void tick();
    const timer = window.setInterval(() => {
      void tick();
    }, 250);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [monitoring, status?.available, cleanNode]);

  // Countdown tick for safety TX timer even when live monitor is paused
  useEffect(() => {
    if ((!flashActive && !pttKeyed) || txSafetySec <= 0) return;
    const id = window.setInterval(() => {
      setTxSafetySec((prev) => {
        if (prev <= 1) {
          setFlashActive(false);
          setPttKeyed(false);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [flashActive, pttKeyed, txSafetySec]);

  const applyParam = async (
    param: SimpleUsbTuneParamKey,
    value: number | boolean | string
  ): Promise<boolean> => {
    setBusyParam(param);
    try {
      const res = await authFetch('/api/allstar/simpleusb-tune/set', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ node: cleanNode, param, value }),
      });
      const data = (await res.json()) as SimpleUsbTuneActionResponse;
      if (data.rawOutput) setRawCliOutput(data.rawOutput);
      if (!res.ok || !data.ok) {
        setFeedback({
          ok: false,
          text: data.error || data.message || `Failed to update ${param}.`,
        });
        return false;
      }
      if (data.settings) {
        setLiveSettings(data.settings);
        if (param === 'rxmixerset') setRxSlider(data.settings.rxmixerset);
        if (param === 'txmixaset') setTxASlider(data.settings.txmixaset);
        if (param === 'txmixbset') setTxBSlider(data.settings.txmixbset);
        if (param === 'rxboost') setRxBoostDraft(Boolean(data.settings.rxboost));
      }
      setHasUnsavedChanges(true);
      setFeedback({ ok: true, text: data.message });
      return true;
    } catch (err) {
      setFeedback({ ok: false, text: (err as Error).message });
      return false;
    } finally {
      setBusyParam(null);
    }
  };

  const runAction = async (
    action: 'flash-start' | 'flash-stop' | 'key' | 'unkey' | 'echo-toggle' | 'save' | 'reload'
  ) => {
    setBusyAction(action);
    try {
      const res = await authFetch('/api/allstar/simpleusb-tune/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ node: cleanNode, action }),
      });
      const data = (await res.json()) as SimpleUsbTuneActionResponse;
      if (data.rawOutput) setRawCliOutput(data.rawOutput);
      if (!res.ok || !data.ok) {
        setFeedback({
          ok: false,
          text: data.error || data.message || `Action "${action}" failed.`,
        });
        return;
      }
      if (data.settings) {
        setLiveSettings(data.settings);
        setRxSlider(data.settings.rxmixerset);
        setTxASlider(data.settings.txmixaset);
        setTxBSlider(data.settings.txmixbset);
        setRxBoostDraft(Boolean(data.settings.rxboost));
        if (action === 'save' || action === 'reload') {
          setHasUnsavedChanges(false);
          onSyncSettings({
            rxmixerset: data.settings.rxmixerset,
            txmixaset: data.settings.txmixaset,
            txmixbset: data.settings.txmixbset,
            rxboost: data.settings.rxboost,
            preemphasis: data.settings.preemphasis,
            deemphasis: data.settings.deemphasis,
            plfilter: data.settings.plfilter,
            invertptt: data.settings.invertptt,
            carrierfrom: data.settings.carrierfrom,
            ctcssfrom: data.settings.ctcssfrom,
            rxondelay: data.settings.rxondelay,
            rxaudiodelay: data.settings.rxaudiodelay,
            duplex: data.settings.duplex,
            txmixa: data.settings.txmixa,
            txmixb: data.settings.txmixb,
          });
        }
      }
      if (data.signals) setSignals(data.signals);
      if (typeof data.echoMode === 'boolean') setEchoMode(data.echoMode);
      if (typeof data.flashActive === 'boolean') setFlashActive(data.flashActive);
      if (typeof data.pttKeyed === 'boolean') setPttKeyed(data.pttKeyed);
      if (typeof data.txSafetyRemainingSec === 'number') setTxSafetySec(data.txSafetyRemainingSec);
      setFeedback({ ok: true, text: data.message });
    } catch (err) {
      setFeedback({ ok: false, text: (err as Error).message });
    } finally {
      setBusyAction(null);
    }
  };

  const handleWriteAndSync = async () => {
    if (rxSlider !== liveSettings.rxmixerset) {
      const ok = await applyParam('rxmixerset', rxSlider);
      if (!ok) return;
    }
    if (txASlider !== liveSettings.txmixaset) {
      const ok = await applyParam('txmixaset', txASlider);
      if (!ok) return;
    }
    if (rxBoostDraft !== Boolean(liveSettings.rxboost)) {
      const ok = await applyParam('rxboost', rxBoostDraft);
      if (!ok) return;
    }
    await runAction('save');
  };

  const nudgeLevel = (
    param: 'rxmixerset' | 'txmixaset' | 'txmixbset',
    currentVal: number,
    delta: number
  ) => {
    const nextVal = Math.max(0, Math.min(999, currentVal + delta));
    if (param === 'rxmixerset') {
      setRxSlider(nextVal);
      return;
    }
    if (param === 'txmixaset') {
      setTxASlider(nextVal);
      return;
    }
    if (param === 'txmixbset') setTxBSlider(nextVal);
    void applyParam(param, nextVal);
  };

  const isLiveReady = Boolean(status?.available);
  const hasPendingDrafts =
    rxSlider !== liveSettings.rxmixerset ||
    txASlider !== liveSettings.txmixaset ||
    rxBoostDraft !== Boolean(liveSettings.rxboost);
  const needsWriteSync = hasUnsavedChanges || hasPendingDrafts;
  const filledSegments = Math.round((rxLevel.percent / 100) * METER_SEGMENTS);
  const peakSegment = Math.min(
    METER_SEGMENTS - 1,
    Math.max(0, Math.round((peakHoldKhz / 8) * METER_SEGMENTS) - 1)
  );
  const rxZone = zoneText(rxLevel.zone);

  const cosInUi = signalMeta(signals.cosInput, 'KEYED', 'CLEAR', 'amber');
  const cosCompUi = signalMeta(signals.cosComposite, 'KEYED', 'CLEAR', 'green');
  const ctcssUi = signalMeta(signals.ctcssInput, 'KEYED', 'CLEAR', 'sky');
  const pttUi = signalMeta(
    pttKeyed || flashActive ? 'KEYED' : signals.ptt,
    'TX KEYED',
    'RX IDLE',
    'red'
  );

  return (
    <div className="rounded-md border border-[#222B38] bg-[#11161D] overflow-hidden">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 border-b border-[#1E2734]">
        <div className="flex items-center gap-2.5 min-w-0">
          <Sliders className="h-4 w-4 shrink-0 text-[#38BDF8]" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <h4 className="text-xs font-semibold text-[#EEF2F6]">
                Graphical SimpleUSB Tune Menu
              </h4>
              <span className="font-mono text-[11px] text-[#94A3B8] tabular-nums">
                Node {cleanNode}
                {status?.activeDevice ? ` · Device [${status.activeDevice}]` : ''}
                {status
                  ? status.available
                    ? ' · chan_simpleusb.so ready'
                    : status.mode === 'workbench'
                    ? ' · Workbench Preview'
                    : status.asteriskRunning
                    ? ' · chan_simpleusb.so not loaded'
                    : ' · Asterisk offline'
                  : ' · Connecting...'}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-[#94A3B8]">
              Live <span className="font-mono text-[#CBD5E1]">simpleusb-tune-menu</span> interface over Asterisk CLI: RX deviation meter, COS/CTCSS/PTT monitor, gain sliders, Flash/Echo test, and config sync.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={loadingStatus}
            onClick={() => void fetchStatus(cleanNode)}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#222B38] bg-[#181F29] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:border-[#38BDF8] hover:text-[#EEF2F6] disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loadingStatus ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          {isLiveReady && (
            <>
              <button
                type="button"
                onClick={() => {
                  setMonitoring((prev) => {
                    const next = !prev;
                    if (!next) {
                      stopMeterBackend();
                      setRxLevel(DEFAULT_RX_LEVEL);
                      setPeakHoldKhz(0);
                    }
                    return next;
                  });
                }}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  monitoring
                    ? 'border-[#22C55E]/60 bg-[#0D2115] text-[#86EFAC]'
                    : 'border-[#222B38] bg-[#181F29] text-[#38BDF8] hover:border-[#38BDF8]'
                }`}
              >
                <Activity className="h-3.5 w-3.5" />
                <span>{monitoring ? 'Stop Live Meter' : 'Start Live Meter'}</span>
              </button>

              <button
                type="button"
                disabled={busyAction !== null || busyParam !== null}
                onClick={() => void handleWriteAndSync()}
                title="Write all live in-memory tuning changes to /etc/asterisk/simpleusb.conf"
                className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium text-white disabled:opacity-45 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  needsWriteSync
                    ? 'bg-[#D97706] hover:bg-[#B45309]'
                    : 'bg-[#0284C7] hover:bg-[#0369A1]'
                }`}
              >
                {busyAction === 'save' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Save className="h-3.5 w-3.5" />
                )}
                <span>
                  {needsWriteSync ? 'Write & Sync Tuning (Unsaved)' : 'Write & Sync Tuning'}
                </span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-label={expanded ? 'Collapse SimpleUSB Tune Menu' : 'Expand SimpleUSB Tune Menu'}
            className="inline-flex items-center justify-center rounded-md border border-[#222B38] bg-[#181F29] p-1.5 text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
          >
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {expanded && (
        <div className="p-4 space-y-5">
          {/* Unavailable / Diagnostic Banner */}
          {!isLiveReady && (
            <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-4 py-3.5 space-y-2">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="h-4 w-4 shrink-0 text-[#F59E0B] mt-0.5" />
                <div className="min-w-0 space-y-1">
                  <div className="text-xs font-medium text-[#EEF2F6]">
                    {loadingStatus
                      ? 'Checking Asterisk chan_simpleusb.so status...'
                      : status?.mode === 'workbench'
                      ? 'Live SimpleUSB Tune Menu available on your Debian 13 ASL3 host'
                      : 'Live SimpleUSB Tune Menu is currently offline'}
                  </div>
                  <p className="text-xs text-[#94A3B8]">
                    {status?.message ||
                      'Connecting to Asterisk CLI to inspect chan_simpleusb.so devices and parameters.'}
                  </p>
                  <div className="pt-1 font-mono text-[11px] text-[#64748B] flex flex-wrap gap-x-4 gap-y-1">
                    <span>Asterisk: {status?.asteriskRunning ? 'Running' : 'Unavailable'}</span>
                    <span>chan_simpleusb.so: {status?.moduleLoaded ? 'Loaded' : 'Not loaded'}</span>
                    <span>Target stanza: [{cleanNode}]</span>
                  </div>
                </div>
              </div>
              {status?.rawOutput && (
                <pre className="mt-2 max-h-28 overflow-auto rounded border border-[#1E2734] bg-[#11161D] p-2.5 font-mono text-[10px] text-[#94A3B8]">
                  {status.rawOutput}
                </pre>
              )}
            </div>
          )}

          {/* Live Tuning Instrument Workspace */}
          {isLiveReady && (
            <>
              {/* 1. Focal Anchor: Live RX Voice Level Bar Meter (Option 2) */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Volume2 className="h-3.5 w-3.5 text-[#38BDF8]" />
                    <span className="text-xs font-semibold text-[#EEF2F6]">
                      RX Voice Level Meter
                    </span>
                    <span className="font-mono text-[11px] text-[#64748B]">
                      (Menu Option 2 · Target 3.0 kHz nominal, 5.0 kHz peak)
                    </span>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
                    <span className="text-[#EEF2F6]">
                      {rxLevel.deviationKhz.toFixed(2)} kHz
                    </span>
                    <span className="text-[#64748B]">
                      Peak {peakHoldKhz.toFixed(2)} kHz
                    </span>
                    <span className={`font-semibold ${rxZone.color}`}>
                      {monitoring ? rxZone.label : 'METER OFF'}
                    </span>
                  </div>
                </div>

                {/* Segmented Bar Graph */}
                <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] p-3 space-y-2">
                  <div className="flex items-stretch gap-[2px] h-7">
                    {Array.from({ length: METER_SEGMENTS }).map((_, idx) => {
                      const active = monitoring && idx < filledSegments;
                      const isPeak = monitoring && peakHoldKhz > 0.2 && idx === peakSegment;
                      return (
                        <div
                          key={idx}
                          className={`flex-1 rounded-[2px] transition-colors duration-75 ${
                            isPeak
                              ? 'bg-[#EEF2F6]'
                              : segmentColor(idx, active)
                          }`}
                        />
                      );
                    })}
                  </div>
                  <div className="flex items-center justify-between font-mono text-[10px] text-[#64748B] tabular-nums">
                    <span>0 kHz</span>
                    <span>1.5 kHz</span>
                    <span className="text-[#4ADE80] font-semibold">3.0 kHz Target</span>
                    <span className="text-[#FBBF24]">5.0 kHz Peak</span>
                    <span className="text-[#F87171]">8.0 kHz Clip</span>
                  </div>
                </div>
              </div>

              {/* 2. Real-Time COS / CTCSS / PTT Signal Strip (Option V) */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#EEF2F6]">
                    Hardware Signal State (COS / CTCSS / PTT)
                  </span>
                  <span className="font-mono text-[11px] text-[#64748B]">
                    Menu Option V · {monitoring ? 'Updating live (4 Hz)' : 'Click Start Live Meter for continuous updates'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {[
                    { title: 'COS Input', ui: cosInUi },
                    { title: 'COS Composite', ui: cosCompUi },
                    { title: 'CTCSS Input', ui: ctcssUi },
                    { title: 'PTT Output', ui: pttUi },
                  ].map((item) => (
                    <div
                      key={item.title}
                      className={`rounded-md border px-3 py-2 flex items-center justify-between gap-2 transition-colors ${item.ui.borderClass}`}
                    >
                      <span className="text-[11px] text-[#94A3B8]">{item.title}</span>
                      <span className={`font-mono text-xs font-semibold tabular-nums ${item.ui.textClass}`}>
                        {item.ui.text}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* 3. Live Audio Level Sliders (Options 2, 3, 4) */}
              <div className="pt-4 border-t border-[#1E2734] space-y-4">
                <div className="text-xs font-semibold text-[#EEF2F6]">
                  Live Audio Mixer Levels (0–999)
                </div>

                {(
                  [
                    {
                      key: 'rxmixerset' as const,
                      label: 'RX Voice Level (rxmixerset)',
                      hint: 'Option 2 — Receive audio from radio into Asterisk',
                      val: rxSlider,
                      setVal: setRxSlider,
                    },
                    {
                      key: 'txmixaset' as const,
                      label: 'TX Voice Level A (txmixaset)',
                      hint: 'Option 3 — Left / Channel A transmit audio (standard CM108 / SHARI)',
                      val: txASlider,
                      setVal: setTxASlider,
                    },
                    {
                      key: 'txmixbset' as const,
                      label: 'TX Voice Level B (txmixbset)',
                      hint: 'Option 4 — Right / Channel B transmit audio (aux / secondary)',
                      val: txBSlider,
                      setVal: setTxBSlider,
                    },
                  ] as const
                ).map((slider) => {
                  const hasSaveButton = slider.key === 'rxmixerset' || slider.key === 'txmixaset';
                  const isDirty =
                    (slider.key === 'rxmixerset' && rxSlider !== liveSettings.rxmixerset) ||
                    (slider.key === 'txmixaset' && txASlider !== liveSettings.txmixaset);
                  const cliPreview =
                    slider.key === 'rxmixerset'
                      ? `asterisk -rx "susb tune rxvoice ${slider.val}"`
                      : `asterisk -rx "susb tune txvoicea ${slider.val}"`;
                  return (
                    <div key={slider.key} className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-xs font-medium text-[#EEF2F6]">{slider.label}</span>
                          <span className="ml-2 text-[11px] text-[#64748B]">{slider.hint}</span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busyParam === slider.key}
                            onClick={() => nudgeLevel(slider.key, slider.val, -10)}
                            className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                          >
                            -10
                          </button>
                          <button
                            type="button"
                            disabled={busyParam === slider.key}
                            onClick={() => nudgeLevel(slider.key, slider.val, -1)}
                            className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                          >
                            -1
                          </button>
                          <input
                            type="number"
                            min={0}
                            max={999}
                            value={slider.val}
                            onChange={(e) =>
                              slider.setVal(Math.max(0, Math.min(999, Number(e.target.value) || 0)))
                            }
                            onBlur={hasSaveButton ? undefined : () => void applyParam(slider.key, slider.val)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void applyParam(slider.key, slider.val);
                              }
                            }}
                            className="w-16 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 text-right font-mono text-xs text-[#38BDF8] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={busyParam === slider.key}
                            onClick={() => nudgeLevel(slider.key, slider.val, 1)}
                            className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                          >
                            +1
                          </button>
                          <button
                            type="button"
                            disabled={busyParam === slider.key}
                            onClick={() => nudgeLevel(slider.key, slider.val, 10)}
                            className="rounded border border-[#222B38] bg-[#0B0F14] px-2 py-0.5 font-mono text-[11px] text-[#CBD5E1] hover:border-[#38BDF8] cursor-pointer"
                          >
                            +10
                          </button>
                          {hasSaveButton && (isDirty || busyParam === slider.key) && (
                            <button
                              type="button"
                              disabled={busyParam === slider.key}
                              onClick={() => void applyParam(slider.key, slider.val)}
                              title={`Run: ${cliPreview} (live in memory)`}
                              className="inline-flex items-center gap-1 rounded border border-[#38BDF8]/60 bg-[#0C2538] px-2 py-0.5 text-[11px] font-medium text-[#7DD3FC] hover:bg-[#10324B] cursor-pointer disabled:opacity-60"
                            >
                              {busyParam === slider.key ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Save className="h-3 w-3" />
                              )}
                              <span>{busyParam === slider.key ? 'Applying...' : 'Apply'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={999}
                        value={slider.val}
                        onChange={(e) => slider.setVal(Number(e.target.value))}
                        onMouseUp={hasSaveButton ? undefined : () => void applyParam(slider.key, slider.val)}
                        onTouchEnd={hasSaveButton ? undefined : () => void applyParam(slider.key, slider.val)}
                        onKeyUp={hasSaveButton ? undefined : () => void applyParam(slider.key, slider.val)}
                        className="w-full accent-[#38BDF8] cursor-pointer"
                      />
                    </div>
                  );
                })}
              </div>

              {/* 4. Live TX & Loopback Tests (Options E, F, T) */}
              <div className="pt-4 border-t border-[#1E2734] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-semibold text-[#EEF2F6]">
                    Transmitter &amp; Audio Loopback Tests
                  </div>
                  <div className="text-[11px] text-[#94A3B8]">
                    Flash pulses PTT &amp; tone automatically; TX Test Tone includes a 15-second auto-off safety timer.
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runAction('flash-start')}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                      busyAction === 'flash-start'
                        ? 'border-[#F59E0B] bg-[#231B0B] text-[#FBBF24]'
                        : 'border-[#222B38] bg-[#181F29] text-[#FBBF24] hover:border-[#F59E0B]'
                    }`}
                  >
                    {busyAction === 'flash-start' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Zap className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {busyAction === 'flash-start'
                        ? 'Flashing PTT & Tone...'
                        : 'Flash PTT & Test Tone (F)'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runAction(pttKeyed ? 'unkey' : 'key')}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                      pttKeyed
                        ? 'border-[#EF4444] bg-[#7F1D1D] text-white'
                        : 'border-[#222B38] bg-[#181F29] text-[#CBD5E1] hover:border-[#EF4444] hover:text-[#FCA5A5]'
                    }`}
                  >
                    {pttKeyed ? <Square className="h-3.5 w-3.5" /> : <Radio className="h-3.5 w-3.5" />}
                    <span>
                      {pttKeyed ? `Stop TX Test Tone (${txSafetySec}s)` : 'TX Test Tone / Key PTT'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void runAction('echo-toggle')}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 ${
                      echoMode
                        ? 'border-[#38BDF8] bg-[#0C2538] text-[#38BDF8]'
                        : 'border-[#222B38] bg-[#181F29] text-[#CBD5E1] hover:border-[#38BDF8]'
                    }`}
                  >
                    <Mic className="h-3.5 w-3.5" />
                    <span>{echoMode ? 'Echo Test: ON (E)' : 'Echo Test: OFF (E)'}</span>
                  </button>
                </div>
              </div>

              {/* 5. Live Logic, Routing & Filter Parameters */}
              <div className="pt-4 border-t border-[#1E2734] space-y-3.5">
                <div className="text-xs font-semibold text-[#EEF2F6]">
                  Live Logic, Routing &amp; Audio Filter Controls
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                  <div>
                    <label className="block text-[11px] font-mono text-[#94A3B8]">carrierfrom</label>
                    <select
                      value={liveSettings.carrierfrom}
                      disabled={busyParam === 'carrierfrom'}
                      onChange={(e) => void applyParam('carrierfrom', e.target.value)}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="usbinvert">usbinvert</option>
                      <option value="usb">usb</option>
                      <option value="no">no</option>
                      <option value="vox">vox</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-mono text-[#94A3B8]">ctcssfrom</label>
                    <select
                      value={liveSettings.ctcssfrom}
                      disabled={busyParam === 'ctcssfrom'}
                      onChange={(e) => void applyParam('ctcssfrom', e.target.value)}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="no">no</option>
                      <option value="usb">usb</option>
                      <option value="usbinvert">usbinvert</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-mono text-[#94A3B8]">txmixa</label>
                    <select
                      value={liveSettings.txmixa}
                      disabled={busyParam === 'txmixa'}
                      onChange={(e) => void applyParam('txmixa', e.target.value)}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="voice">voice</option>
                      <option value="no">no</option>
                      <option value="tone">tone</option>
                      <option value="composite">composite</option>
                      <option value="auxvoice">auxvoice</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-mono text-[#94A3B8]">txmixb</label>
                    <select
                      value={liveSettings.txmixb}
                      disabled={busyParam === 'txmixb'}
                      onChange={(e) => void applyParam('txmixb', e.target.value)}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="no">no</option>
                      <option value="voice">voice</option>
                      <option value="tone">tone</option>
                      <option value="composite">composite</option>
                      <option value="auxvoice">auxvoice</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-mono text-[#94A3B8]">
                      rxaudiodelay (0–24)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={24}
                      value={liveSettings.rxaudiodelay}
                      onChange={(e) => {
                        const v = Math.max(0, Math.min(24, Number(e.target.value) || 0));
                        setLiveSettings((prev) => ({ ...prev, rxaudiodelay: v }));
                      }}
                      onBlur={() => void applyParam('rxaudiodelay', liveSettings.rxaudiodelay)}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] font-mono text-[#94A3B8]">
                      rxondelay (0–250)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={250}
                      value={liveSettings.rxondelay ?? 0}
                      onChange={(e) => {
                        const v = Math.max(0, Math.min(250, Number(e.target.value) || 0));
                        setLiveSettings((prev) => ({ ...prev, rxondelay: v }));
                      }}
                      onBlur={() => void applyParam('rxondelay', liveSettings.rxondelay ?? 0)}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 font-mono text-xs text-[#EEF2F6] tabular-nums focus:border-[#38BDF8] focus:outline-none"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs text-[#CBD5E1]">
                  {(
                    [
                      { key: 'rxboost' as const, label: 'rxboost (+20 dB)' },
                      { key: 'preemphasis' as const, label: 'preemphasis' },
                      { key: 'deemphasis' as const, label: 'deemphasis' },
                      { key: 'plfilter' as const, label: 'plfilter' },
                      { key: 'invertptt' as const, label: 'invertptt' },
                      { key: 'duplex' as const, label: 'duplex' },
                    ] as const
                  ).map((flag) => {
                    const isRxBoost = flag.key === 'rxboost';
                    const checked = isRxBoost ? rxBoostDraft : Boolean(liveSettings[flag.key]);
                    const rxBoostDirty = isRxBoost && rxBoostDraft !== Boolean(liveSettings.rxboost);
                    return (
                      <div key={flag.key} className="inline-flex items-center gap-2">
                        <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={busyParam === flag.key}
                            onChange={(e) => {
                              if (isRxBoost) {
                                setRxBoostDraft(e.target.checked);
                              } else {
                                void applyParam(flag.key, e.target.checked);
                              }
                            }}
                            className="h-3.5 w-3.5 accent-[#0284C7]"
                          />
                          <span className="font-mono text-[11px]">{flag.label}</span>
                        </label>
                        {isRxBoost && (rxBoostDirty || busyParam === 'rxboost') && (
                          <button
                            type="button"
                            disabled={busyParam === 'rxboost'}
                            onClick={() => void applyParam('rxboost', rxBoostDraft)}
                            title={`Run: asterisk -rx "susb tune rxboost ${rxBoostDraft ? 1 : 0}" (live in memory)`}
                            className="inline-flex items-center gap-1 rounded border border-[#38BDF8]/60 bg-[#0C2538] px-2 py-0.5 text-[11px] font-medium text-[#7DD3FC] hover:bg-[#10324B] cursor-pointer disabled:opacity-60"
                          >
                            {busyParam === 'rxboost' ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Save className="h-3 w-3" />
                            )}
                            <span>{busyParam === 'rxboost' ? 'Applying...' : 'Apply'}</span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {/* Command Feedback & Optional Raw CLI Output */}
          {(feedback || rawCliOutput || lastMeterRaw) && (
            <div className="pt-3 border-t border-[#1E2734] space-y-2">
              {feedback ? (
                <div
                  className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs ${
                    feedback.ok
                      ? 'border-[#22C55E]/40 bg-[#0D2115] text-[#86EFAC]'
                      : 'border-[#DC2626]/50 bg-[#261114] text-[#FCA5A5]'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {feedback.ok ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#22C55E]" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#EF4444]" />
                    )}
                    <span className="font-mono truncate">{feedback.text}</span>
                  </div>
                  {(rawCliOutput || lastMeterRaw) && (
                    <div className="flex items-center gap-3 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowRawCli((prev) => !prev)}
                        className="font-mono text-[11px] text-[#94A3B8] hover:text-[#EEF2F6] whitespace-nowrap cursor-pointer"
                      >
                        {showRawCli ? 'Hide CLI output' : 'Show CLI output'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRawCliOutput('');
                          setLastMeterRaw('');
                          setShowRawCli(false);
                        }}
                        className="font-mono text-[11px] text-[#94A3B8] hover:text-[#FCA5A5] whitespace-nowrap cursor-pointer"
                      >
                        Clear CLI
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#64748B]">
                  <span className="truncate">
                    {lastMeterRaw ? `Meter: ${lastMeterRaw}` : 'Asterisk chan_simpleusb CLI ready'}
                  </span>
                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => setShowRawCli((prev) => !prev)}
                      className="text-[#94A3B8] hover:text-[#EEF2F6] whitespace-nowrap cursor-pointer"
                    >
                      {showRawCli ? 'Hide CLI output' : 'Show CLI output'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRawCliOutput('');
                        setLastMeterRaw('');
                        setShowRawCli(false);
                      }}
                      className="text-[#94A3B8] hover:text-[#FCA5A5] whitespace-nowrap cursor-pointer"
                    >
                      Clear CLI
                    </button>
                  </div>
                </div>
              )}

              {showRawCli && (rawCliOutput || lastMeterRaw) && (
                <pre className="max-h-40 overflow-auto rounded-md border border-[#1E2734] bg-[#0B0F14] p-2.5 font-mono text-[10px] leading-relaxed text-[#94A3B8]">
                  {[lastMeterRaw ? `Last meter frame: ${lastMeterRaw}` : '', rawCliOutput]
                    .filter(Boolean)
                    .join('\n\n')}
                </pre>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
