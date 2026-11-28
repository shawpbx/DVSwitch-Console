import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Search,
  Sliders,
  Volume2,
  VolumeX,
  ArrowRight,
} from 'lucide-react';
import type {
  AudioStreamTelemetry,
  BridgeConfig,
  HeardEntry,
} from '../types/dvswitch';
import { AudioScopeCanvas } from './AudioScopeCanvas';

interface AudioMonitorViewProps {
  bridges: BridgeConfig[];
  streams: AudioStreamTelemetry[];
  heard: HeardEntry[];
  selectedBridgeId: string;
  onSelectBridge: (id: string) => void;
  onUpdateBridge: (id: string, patch: Partial<BridgeConfig>) => Promise<void>;
  onTuneBridge: (id: string, talkgroup: string, talkgroupLabel?: string) => Promise<void>;
}

const PRESET_TALKGROUPS: Record<string, { tg: string; label: string }[]> = {
  DMR: [
    { tg: '3100', label: 'USA Nationwide' },
    { tg: '91', label: 'Worldwide' },
    { tg: '31665', label: 'TGIF Main' },
    { tg: '9990', label: 'Parrot Echo Test' },
  ],
  YSF: [
    { tg: '21080', label: 'US-AmericaLink' },
    { tg: '89604', label: 'US-AlabamaLink' },
    { tg: '46624', label: 'EU-CQ-UK' },
  ],
  P25: [
    { tg: '10200', label: 'P25 Worldwide' },
    { tg: '10201', label: 'North America' },
    { tg: '10', label: 'Parrot Test' },
  ],
  DSTAR: [
    { tg: 'REF001C', label: 'REF001 C Worldwide' },
    { tg: 'REF030C', label: 'REF030 C USA' },
    { tg: 'XRF002A', label: 'XRF002 A' },
  ],
  NXDN: [
    { tg: '65000', label: 'NXDN Worldwide' },
    { tg: '10', label: 'NXDN Parrot' },
  ],
};

function formatTime(iso: string): string {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
  } catch {
    return iso;
  }
}

export function AudioMonitorView({
  bridges,
  streams,
  heard,
  selectedBridgeId,
  onSelectBridge,
  onUpdateBridge,
  onTuneBridge,
}: AudioMonitorViewProps) {
  const activeBridge = bridges.find((b) => b.id === selectedBridgeId) ?? bridges[0];
  const activeTelemetry = streams.find((s) => s.bridgeId === activeBridge?.id);

  const [tuneInput, setTuneInput] = useState(activeBridge?.talkgroup ?? '');
  const [searchQuery, setSearchQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<string>('ALL');
  const [monitorAudioOn, setMonitorAudioOn] = useState(false);
  const [monitorVolume, setMonitorVolume] = useState(1.0);
  const [monitorStatus, setMonitorStatus] = useState<'off' | 'connecting' | 'listening' | 'receiving' | 'error'>('off');
  const [monitorError, setMonitorError] = useState<string | null>(null);

  // Local slider states for smooth 0-latency feedback before committing to server
  const [localRxGain, setLocalRxGain] = useState(activeBridge?.rxAudioGain ?? 0);
  const [localTxGain, setLocalTxGain] = useState(activeBridge?.txAudioGain ?? 0);

  useEffect(() => {
    if (activeBridge) {
      setTuneInput(activeBridge.talkgroup);
      setLocalRxGain(activeBridge.rxAudioGain);
      setLocalTxGain(activeBridge.txAudioGain);
    }
  }, [activeBridge?.id, activeBridge?.talkgroup, activeBridge?.rxAudioGain, activeBridge?.txAudioGain]);

  // Live 8kHz Int16LE PCM USRP audio stream player (Web Audio API)
  const audioCtxRef = useRef<AudioContext | null>(null);
  const gainNodeRef = useRef<GainNode | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const receivingTimerRef = useRef<number | null>(null);

  const ensureAudioContext = () => {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
      const ctx = new AudioCtx();
      const gain = ctx.createGain();
      gain.gain.value = monitorVolume;
      gain.connect(ctx.destination);
      audioCtxRef.current = ctx;
      gainNodeRef.current = gain;
      nextPlayTimeRef.current = ctx.currentTime + 0.05;
    }
    if (audioCtxRef.current.state === 'suspended') {
      audioCtxRef.current.resume().catch(() => {});
    }
    return audioCtxRef.current;
  };

  const handleToggleMonitorAudio = () => {
    if (monitorAudioOn) {
      setMonitorAudioOn(false);
      setMonitorStatus('off');
      setMonitorError(null);
      return;
    }
    // Create & resume AudioContext synchronously inside click handler to satisfy browser autoplay policy
    const ctx = ensureAudioContext();
    if (!ctx) {
      setMonitorStatus('error');
      setMonitorError('Web Audio API is not supported in this browser.');
      return;
    }
    setMonitorError(null);
    setMonitorAudioOn(true);
  };

  useEffect(() => {
    if (gainNodeRef.current && audioCtxRef.current) {
      gainNodeRef.current.gain.setTargetAtTime(
        monitorVolume,
        audioCtxRef.current.currentTime,
        0.02
      );
    }
  }, [monitorVolume]);

  useEffect(() => {
    if (!monitorAudioOn || !activeBridge?.id) {
      if (receivingTimerRef.current !== null) {
        window.clearTimeout(receivingTimerRef.current);
        receivingTimerRef.current = null;
      }
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
        audioCtxRef.current = null;
      }
      gainNodeRef.current = null;
      setMonitorStatus('off');
      return;
    }

    const controller = new AbortController();
    let cancelled = false;

    const startLivePcmStream = async () => {
      setMonitorStatus('connecting');
      setMonitorError(null);
      const ctx = ensureAudioContext();
      if (!ctx || !gainNodeRef.current) {
        setMonitorStatus('error');
        setMonitorError('Unable to initialize browser AudioContext.');
        return;
      }

      try {
        const res = await fetch(
          `/api/bridges/${encodeURIComponent(activeBridge.id)}/audio-stream`,
          { signal: controller.signal }
        );
        if (!res.ok) {
          const payload = await res.json().catch(() => ({}));
          if (!cancelled) {
            setMonitorStatus('error');
            setMonitorError(
              payload.error || `Audio stream unavailable (HTTP ${res.status})`
            );
            setMonitorAudioOn(false);
          }
          return;
        }
        if (!res.body) {
          if (!cancelled) {
            setMonitorStatus('error');
            setMonitorError('Browser does not support streaming audio response bodies.');
            setMonitorAudioOn(false);
          }
          return;
        }

        if (!cancelled) {
          setMonitorStatus('listening');
        }

        const reader = res.body.getReader();
        let carryByte: number | null = null;
        nextPlayTimeRef.current = ctx.currentTime + 0.05;

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value || value.byteLength === 0) continue;

          // Ensure 16-bit PCM byte alignment across arbitrary network chunks
          let bytes: Uint8Array;
          if (carryByte !== null) {
            bytes = new Uint8Array(value.byteLength + 1);
            bytes[0] = carryByte;
            bytes.set(value, 1);
            carryByte = null;
          } else {
            bytes = value;
          }

          let usableLen = bytes.byteLength;
          if (usableLen % 2 === 1) {
            carryByte = bytes[usableLen - 1];
            usableLen -= 1;
          }
          const sampleCount = usableLen / 2;
          if (sampleCount === 0) continue;

          const audioBuffer = ctx.createBuffer(1, sampleCount, 8000);
          const channel = audioBuffer.getChannelData(0);
          const view = new DataView(bytes.buffer, bytes.byteOffset, usableLen);
          for (let i = 0; i < sampleCount; i++) {
            channel[i] = view.getInt16(i * 2, true) / 32768;
          }

          if (ctx.state === 'suspended') {
            await ctx.resume().catch(() => {});
          }

          const now = ctx.currentTime;
          // Keep jitter buffer tight (40ms–260ms) so live speech stays low-latency
          if (nextPlayTimeRef.current < now + 0.015 || nextPlayTimeRef.current > now + 0.35) {
            nextPlayTimeRef.current = now + 0.04;
          }

          const source = ctx.createBufferSource();
          source.buffer = audioBuffer;
          source.connect(gainNodeRef.current);
          source.start(nextPlayTimeRef.current);
          nextPlayTimeRef.current += audioBuffer.duration;

          setMonitorStatus('receiving');
          if (receivingTimerRef.current !== null) {
            window.clearTimeout(receivingTimerRef.current);
          }
          receivingTimerRef.current = window.setTimeout(() => {
            if (!cancelled) setMonitorStatus('listening');
          }, 500);
        }
      } catch (err) {
        if (!cancelled && (err as Error).name !== 'AbortError') {
          setMonitorStatus('error');
          setMonitorError((err as Error).message || 'Audio monitor stream disconnected.');
          setMonitorAudioOn(false);
        }
      }
    };

    void startLivePcmStream();

    return () => {
      cancelled = true;
      controller.abort();
      if (receivingTimerRef.current !== null) {
        window.clearTimeout(receivingTimerRef.current);
        receivingTimerRef.current = null;
      }
    };
  }, [monitorAudioOn, activeBridge?.id]);

  const filteredHeard = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return heard.filter((entry) => {
      if (modeFilter !== 'ALL' && entry.mode !== modeFilter) return false;
      if (!q) return true;
      return (
        entry.callsign.toLowerCase().includes(q) ||
        entry.dmrId.includes(q) ||
        entry.talkgroup.toLowerCase().includes(q) ||
        entry.operator.toLowerCase().includes(q)
      );
    });
  }, [heard, searchQuery, modeFilter]);

  if (!activeBridge) {
    return (
      <div className="rounded-md border border-[#222B38] bg-[#11161D] p-8 text-center">
        <h2 className="text-base font-semibold text-[#EEF2F6]">No Bridges Configured</h2>
        <p className="mt-2 text-sm text-[#94A3B8]">
          Add a digital voice bridge in Bridge Config to monitor audio stream status and vocoder telemetry.
        </p>
      </div>
    );
  }

  const streamState = activeTelemetry?.state ?? 'idle';
  const stateLabel =
    streamState === 'tx'
      ? 'TX Keyed'
      : streamState === 'rx'
      ? 'RX Active'
      : streamState === 'transcoding'
      ? 'Cross-Mode Active'
      : activeBridge.enabled
      ? 'Standby'
      : 'Disabled';

  const stateTextClass =
    streamState === 'tx'
      ? 'text-[#F59E0B]'
      : streamState === 'rx'
      ? 'text-[#22C55E]'
      : streamState === 'transcoding'
      ? 'text-[#38BDF8]'
      : 'text-[#94A3B8]';

  const presets = PRESET_TALKGROUPS[activeBridge.mode] ?? PRESET_TALKGROUPS.DMR;

  const handleTuneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tuneInput.trim()) return;
    await onTuneBridge(activeBridge.id, tuneInput.trim());
  };

  return (
    <div className="space-y-6">
      {/* Bridge Selector Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#222B38] pb-4">
        <div className="flex flex-wrap items-center gap-1.5 rounded-md bg-[#11161D] p-1 border border-[#222B38]">
          {bridges.map((bridge) => {
            const st = streams.find((s) => s.bridgeId === bridge.id);
            const isSelected = bridge.id === activeBridge.id;
            const liveBusy = st && st.state !== 'idle';
            return (
              <button
                key={bridge.id}
                type="button"
                onClick={() => onSelectBridge(bridge.id)}
                className={`flex items-center gap-2 rounded px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isSelected
                    ? 'bg-[#1D2736] text-[#EEF2F6]'
                    : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                }`}
              >
                <span className="font-mono text-[11px] text-[#38BDF8]">{bridge.mode}</span>
                <span>{bridge.name}</span>
                {liveBusy && (
                  <span
                    className={`font-mono text-[11px] ${
                      st.state === 'tx' ? 'text-[#F59E0B]' : 'text-[#22C55E]'
                    }`}
                  >
                    · {st.state.toUpperCase()}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {monitorAudioOn && (
            <div className="flex items-center gap-2 rounded-md border border-[#222B38] bg-[#11161D] px-2.5 py-1.5">
              <span className="font-mono text-[11px] text-[#94A3B8]">
                {monitorStatus === 'receiving' ? (
                  <span className="text-[#22C55E]">Live PCM</span>
                ) : monitorStatus === 'connecting' ? (
                  'Connecting...'
                ) : (
                  `Listening UDP ${activeBridge.usrpRxPort}/${activeBridge.usrpTxPort}`
                )}
              </span>
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={monitorVolume}
                onChange={(e) => setMonitorVolume(Number(e.target.value))}
                aria-label="Monitor Audio Volume"
                className="console-slider w-20"
              />
              <span className="font-mono text-[11px] text-[#CBD5E1] tabular-nums w-9 text-right">
                {Math.round(monitorVolume * 100)}%
              </span>
            </div>
          )}
          <button
            type="button"
            onClick={handleToggleMonitorAudio}
            className={`inline-flex items-center gap-2 rounded-md border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              monitorAudioOn
                ? 'border-[#38BDF8] bg-[#0C2438] text-[#EEF2F6]'
                : 'border-[#222B38] bg-[#11161D] text-[#CBD5E1] hover:border-[#334155]'
            }`}
          >
            {monitorAudioOn ? <Volume2 className="h-3.5 w-3.5 text-[#38BDF8]" /> : <VolumeX className="h-3.5 w-3.5 text-[#94A3B8]" />}
            <span>{monitorAudioOn ? 'Audio Monitor On' : 'Monitor Audio'}</span>
          </button>
        </div>
      </div>

      {monitorError && (
        <div
          role="alert"
          className="rounded-md border border-[#F59E0B]/40 bg-[#1F170A] px-4 py-2.5 text-xs text-[#FCD34D]"
        >
          {monitorError}
        </div>
      )}

      {/* Focal Anchor: Real-Time Audio Telemetry & Oscilloscope */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-8 rounded-md border border-[#222B38] bg-[#11161D] p-5 flex flex-col justify-between">
          <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-[#EEF2F6]">
                {activeBridge.name}
              </h2>
              <p className="mt-0.5 text-xs text-[#94A3B8] font-mono tabular-nums">
                {activeBridge.mode} · {activeBridge.endpointType} · {activeTelemetry?.codecPipeline ?? 'AMBE+2 ↔ PCM 8kHz'}
              </p>
            </div>
            <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
              {activeTelemetry?.clipping && (
                <span className="font-semibold text-[#EF4444]">CLIPPING</span>
              )}
              <span className={`font-semibold ${stateTextClass}`}>{stateLabel}</span>
              <span className="text-[#475569]">/</span>
              <span className="text-[#CBD5E1]">
                {activeTelemetry?.activeTalkgroup ?? activeBridge.talkgroupLabel}
              </span>
            </div>
          </div>

          <AudioScopeCanvas telemetry={activeTelemetry} />

          {/* Live Numeric Telemetry Strip */}
          <div className="mt-4 grid grid-cols-2 gap-4 border-t border-[#1E2734] pt-4 sm:grid-cols-5">
            <div>
              <div className="text-xs text-[#94A3B8]">Vocoder Latency</div>
              <div className="mt-1 font-mono text-sm font-medium text-[#EEF2F6] tabular-nums">
                {(activeTelemetry?.vocoderLatencyMs ?? 0).toFixed(1)} ms
              </div>
            </div>
            <div>
              <div className="text-xs text-[#94A3B8]">Network Jitter</div>
              <div className="mt-1 font-mono text-sm font-medium text-[#EEF2F6] tabular-nums">
                {(activeTelemetry?.jitterMs ?? 0).toFixed(1)} ms
              </div>
            </div>
            <div>
              <div className="text-xs text-[#94A3B8]">Packet Loss</div>
              <div className="mt-1 font-mono text-sm font-medium text-[#EEF2F6] tabular-nums">
                {(activeTelemetry?.packetLossPct ?? 0).toFixed(2)}%
              </div>
            </div>
            <div>
              <div className="text-xs text-[#94A3B8]">Frame BER</div>
              <div className="mt-1 font-mono text-sm font-medium text-[#EEF2F6] tabular-nums">
                {(activeTelemetry?.berPct ?? 0).toFixed(2)}%
              </div>
            </div>
            <div>
              <div className="text-xs text-[#94A3B8]">Codec Bitrate</div>
              <div className="mt-1 font-mono text-sm font-medium text-[#EEF2F6] tabular-nums">
                {(activeTelemetry?.bitrateKbps ?? 0).toFixed(1)} kbps
              </div>
            </div>
          </div>
        </div>

        {/* Active Stream & Talkgroup Control Column */}
        <div className="lg:col-span-4 rounded-md border border-[#222B38] bg-[#11161D] p-5 flex flex-col justify-between gap-5">
          <div>
            <div className="text-xs font-medium text-[#94A3B8]">Active Transmission</div>
            {activeTelemetry?.activeCallsign ? (
              <div className="mt-2">
                <div className="flex items-baseline justify-between">
                  <span className="font-mono text-2xl font-semibold tracking-tight text-[#EEF2F6]">
                    {activeTelemetry.activeCallsign}
                  </span>
                  <span className="font-mono text-xs text-[#94A3B8] tabular-nums">
                    {activeTelemetry.streamDurationSec.toFixed(1)}s
                  </span>
                </div>
                <div className="mt-1 text-xs text-[#94A3B8] font-mono tabular-nums">
                  ID {activeTelemetry.activeDmrId} · {activeTelemetry.activeOperator} · TS{activeTelemetry.activeSlot}
                </div>
              </div>
            ) : (
              <div className="mt-2">
                <div className="font-mono text-xl font-medium text-[#64748B]">Standby</div>
                <div className="mt-1 text-xs text-[#64748B]">
                  Listening on {activeBridge.talkgroupLabel} (TS{activeBridge.timeslot})
                </div>
              </div>
            )}
          </div>

          {/* Talkgroup / Reflector Tune Control */}
          <div className="border-t border-[#1E2734] pt-4">
            <label htmlFor="tg-tune" className="block text-xs font-medium text-[#94A3B8]">
              Tune Talkgroup / Reflector
            </label>
            <form onSubmit={handleTuneSubmit} className="mt-2 flex gap-2">
              <input
                id="tg-tune"
                type="text"
                value={tuneInput}
                onChange={(e) => setTuneInput(e.target.value)}
                placeholder="e.g. 3100"
                className="min-w-0 flex-1 rounded-md border border-[#222B38] bg-[#0B0F14] px-3 py-2 font-mono text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-md border border-[#222B38] bg-[#181F29] px-3.5 py-2 text-xs font-medium text-[#EEF2F6] hover:border-[#38BDF8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Tune
              </button>
            </form>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {presets.map((preset) => (
                <button
                  key={preset.tg}
                  type="button"
                  onClick={() => onTuneBridge(activeBridge.id, preset.tg, preset.label)}
                  className={`rounded border px-2 py-1 font-mono text-[11px] transition-colors cursor-pointer ${
                    activeBridge.talkgroup === preset.tg
                      ? 'border-[#38BDF8] bg-[#0C2438] text-[#EEF2F6]'
                      : 'border-[#222B38] bg-[#0B0F14] text-[#94A3B8] hover:text-[#EEF2F6]'
                  }`}
                >
                  {preset.tg} · {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Calibrated Audio Gain Staging */}
          <div className="border-t border-[#1E2734] pt-4 space-y-3.5">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#94A3B8]">
                <Sliders className="h-3.5 w-3.5" />
                Audio Gain Staging
              </span>
              <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={activeBridge.agcEnabled}
                  onChange={(e) => onUpdateBridge(activeBridge.id, { agcEnabled: e.target.checked })}
                  className="h-3.5 w-3.5 accent-[#0284C7]"
                />
                <span>AGC Limiter</span>
              </label>
            </div>

            <div>
              <div className="flex justify-between text-xs font-mono tabular-nums">
                <span className="text-[#94A3B8]">TLV RX Gain</span>
                <span className="text-[#EEF2F6]">
                  {localRxGain >= 0 ? `+${localRxGain.toFixed(1)}` : localRxGain.toFixed(1)} dB
                </span>
              </div>
              <input
                type="range"
                min={-12}
                max={12}
                step={0.5}
                value={localRxGain}
                onChange={(e) => setLocalRxGain(Number(e.target.value))}
                onMouseUp={() => onUpdateBridge(activeBridge.id, { rxAudioGain: localRxGain })}
                onTouchEnd={() => onUpdateBridge(activeBridge.id, { rxAudioGain: localRxGain })}
                onKeyUp={() => onUpdateBridge(activeBridge.id, { rxAudioGain: localRxGain })}
                className="console-slider mt-1.5 w-full"
                aria-label="TLV Receive Audio Gain in decibels"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs font-mono tabular-nums">
                <span className="text-[#94A3B8]">USRP TX Gain</span>
                <span className="text-[#EEF2F6]">
                  {localTxGain >= 0 ? `+${localTxGain.toFixed(1)}` : localTxGain.toFixed(1)} dB
                </span>
              </div>
              <input
                type="range"
                min={-12}
                max={12}
                step={0.5}
                value={localTxGain}
                onChange={(e) => setLocalTxGain(Number(e.target.value))}
                onMouseUp={() => onUpdateBridge(activeBridge.id, { txAudioGain: localTxGain })}
                onTouchEnd={() => onUpdateBridge(activeBridge.id, { txAudioGain: localTxGain })}
                onKeyUp={() => onUpdateBridge(activeBridge.id, { txAudioGain: localTxGain })}
                className="console-slider mt-1.5 w-full"
                aria-label="USRP Transmit Audio Gain in decibels"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Signal Path Pipeline Strip */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-5">
        <div className="mb-3 flex items-baseline justify-between">
          <h3 className="text-sm font-semibold text-[#EEF2F6]">Digital Voice Signal Path</h3>
          <span className="font-mono text-xs text-[#94A3B8] tabular-nums">
            Jitter Buffer {activeBridge.jitterBufferMs} ms · Min TX {activeBridge.minTxTimeMs} ms
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-9 items-center">
          <div className="md:col-span-2 border-t border-[#222B38] pt-2.5 md:border-t-0 md:pt-0">
            <div className="text-xs text-[#94A3B8]">1. Network Master</div>
            <div className="mt-1 font-mono text-xs text-[#EEF2F6] truncate" title={activeBridge.masterAddress}>
              {activeBridge.masterAddress}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#64748B] tabular-nums">
              UDP {activeBridge.masterPort} · CC{activeBridge.colorCode}
            </div>
          </div>

          <div className="hidden md:flex justify-center text-[#475569]">
            <ArrowRight className="h-4 w-4" />
          </div>

          <div className="md:col-span-2 border-t border-[#222B38] pt-2.5 md:border-t-0 md:pt-0">
            <div className="text-xs text-[#94A3B8]">2. MMDVM_Bridge TLV</div>
            <div className="mt-1 font-mono text-xs text-[#EEF2F6] tabular-nums">
              RX {activeBridge.tlvRxPort} / TX {activeBridge.tlvTxPort}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">
              127.0.0.1 · Mode {activeBridge.ambeMode}
            </div>
          </div>

          <div className="hidden md:flex justify-center text-[#475569]">
            <ArrowRight className="h-4 w-4" />
          </div>

          <div className="md:col-span-1 border-t border-[#222B38] pt-2.5 md:border-t-0 md:pt-0">
            <div className="text-xs text-[#94A3B8]">3. Vocoder</div>
            <div className="mt-1 font-mono text-xs text-[#EEF2F6]">
              {activeBridge.vocoderEngine}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#64748B] tabular-nums">
              {activeBridge.vocoderEngine === 'ambe3000-usb'
                ? activeBridge.vocoderDevice
                : `UDP ${activeBridge.vocoderPort}`}
            </div>
          </div>

          <div className="hidden md:flex justify-center text-[#475569]">
            <ArrowRight className="h-4 w-4" />
          </div>

          <div className="md:col-span-2 border-t border-[#222B38] pt-2.5 md:border-t-0 md:pt-0">
            <div className="text-xs text-[#94A3B8]">4. Analog_Bridge USRP</div>
            <div className="mt-1 font-mono text-xs text-[#EEF2F6] tabular-nums">
              RX {activeBridge.usrpRxPort} / TX {activeBridge.usrpTxPort}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">
              {activeBridge.usrpHost} · {activeBridge.endpointType}
            </div>
          </div>
        </div>
      </section>

      {/* Last Heard / Stream Activity Table */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[#EEF2F6]">Last Heard Activity</h3>
            <p className="text-xs text-[#94A3B8]">
              Recent voice frames decoded across configured bridges
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-md border border-[#222B38] bg-[#0B0F14] p-0.5">
              {['ALL', 'DMR', 'YSF', 'P25', 'DSTAR', 'NXDN'].map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setModeFilter(mode)}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors cursor-pointer ${
                    modeFilter === mode
                      ? 'bg-[#1D2736] text-[#EEF2F6]'
                      : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                  }`}
                >
                  {mode === 'ALL' ? 'All Modes' : mode}
                </button>
              ))}
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter callsign or TG"
                className="w-48 rounded-md border border-[#222B38] bg-[#0B0F14] py-1.5 pl-8 pr-3 text-xs text-[#EEF2F6] placeholder-[#64748B] focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#1E2734] text-[#94A3B8]">
                <th className="px-5 py-2.5 font-medium">Time</th>
                <th className="px-4 py-2.5 font-medium">Callsign</th>
                <th className="px-4 py-2.5 font-medium">DMR ID</th>
                <th className="px-4 py-2.5 font-medium">Mode</th>
                <th className="px-4 py-2.5 font-medium">Target</th>
                <th className="px-4 py-2.5 font-medium text-right">Duration</th>
                <th className="px-4 py-2.5 font-medium text-right">Loss</th>
                <th className="px-5 py-2.5 font-medium text-right">BER</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1A222E]">
              {filteredHeard.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-5 py-8 text-center text-[#64748B]">
                    No transmissions match the current filter.
                  </td>
                </tr>
              ) : (
                filteredHeard.map((item) => (
                  <tr key={item.id} className="hover:bg-[#151C26] transition-colors">
                    <td className="px-5 py-2.5 font-mono text-[#94A3B8] tabular-nums whitespace-nowrap">
                      {formatTime(item.timestamp)}
                    </td>
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#EEF2F6] whitespace-nowrap">
                      {item.callsign}
                      <span className="ml-2 font-sans font-normal text-[#94A3B8]">
                        {item.operator}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#CBD5E1] tabular-nums">
                      {item.dmrId}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#38BDF8]">{item.mode}</td>
                    <td className="px-4 py-2.5 text-[#CBD5E1] whitespace-nowrap">
                      {item.talkgroup}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#CBD5E1] tabular-nums">
                      {item.durationSec.toFixed(1)}s
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-[#CBD5E1] tabular-nums">
                      {item.lossPct.toFixed(1)}%
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono text-[#CBD5E1] tabular-nums">
                      {item.berPct.toFixed(1)}%
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
