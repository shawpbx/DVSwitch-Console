import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  LayoutGrid,
  Maximize2,
  Search,
  Sliders,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AudioStreamTelemetry,
  BridgeConfig,
  HeardEntry,
} from '../types/dvswitch';
import { getBridgeInstanceSlug, isLocalAslBridge } from '../lib/generators';
import { authFetch } from '../lib/auth';
import { AudioScopeCanvas } from './AudioScopeCanvas';

interface AudioMonitorViewProps {
  bridges: BridgeConfig[];
  streams: AudioStreamTelemetry[];
  heard: HeardEntry[];
  selectedBridgeId: string;
  viewMode: 'all' | 'single';
  onSelectBridge: (id: string) => void;
  onChangeViewMode: (mode: 'all' | 'single') => void;
  onUpdateBridge: (id: string, patch: Partial<BridgeConfig>) => Promise<void>;
}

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

interface BridgeAudioMonitorPanelProps {
  bridge: BridgeConfig;
  telemetry?: AudioStreamTelemetry;
  compact?: boolean;
  onFocus?: () => void;
  onUpdateBridge: (id: string, patch: Partial<BridgeConfig>) => Promise<void>;
}

function BridgeAudioMonitorPanel({
  bridge,
  telemetry,
  compact = false,
  onFocus,
  onUpdateBridge,
}: BridgeAudioMonitorPanelProps) {
  const slug = getBridgeInstanceSlug(bridge);
  const [monitorAudioOn, setMonitorAudioOn] = useState(false);
  const [monitorVolume, setMonitorVolume] = useState(1.0);
  const [monitorStatus, setMonitorStatus] = useState<
    'off' | 'connecting' | 'listening' | 'receiving' | 'error'
  >('off');
  const [monitorError, setMonitorError] = useState<string | null>(null);
  const [rxVoiceFrames, setRxVoiceFrames] = useState(0);
  const [localRxGain, setLocalRxGain] = useState(bridge.rxAudioGain);
  const [localTxGain, setLocalTxGain] = useState(bridge.txAudioGain);

  useEffect(() => {
    setLocalRxGain(bridge.rxAudioGain);
    setLocalTxGain(bridge.txAudioGain);
  }, [bridge.id, bridge.rxAudioGain, bridge.txAudioGain]);

  // Live 8kHz Int16LE PCM USRP audio stream player (Web Audio API) per Analog_Bridge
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
      nextPlayTimeRef.current = ctx.currentTime + 0.06;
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
      setRxVoiceFrames(0);
      return;
    }
    const ctx = ensureAudioContext();
    if (!ctx) {
      setMonitorStatus('error');
      setMonitorError('Web Audio API is not supported in this browser.');
      return;
    }
    // Play a 1-sample silent buffer inside the click gesture to reliably unlock browser audio
    try {
      const unlockBuf = ctx.createBuffer(1, 1, ctx.sampleRate);
      const unlockSrc = ctx.createBufferSource();
      unlockSrc.buffer = unlockBuf;
      unlockSrc.connect(ctx.destination);
      unlockSrc.start(0);
    } catch {
      // Non-fatal
    }
    setMonitorError(null);
    setRxVoiceFrames(0);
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
    if (!monitorAudioOn || !bridge.id) {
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
        const res = await authFetch(
          `/api/bridges/${encodeURIComponent(bridge.id)}/audio-stream`,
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
        let pendingChunks: Float32Array[] = [];
        let pendingSamples = 0;
        let flushTimer: number | null = null;
        nextPlayTimeRef.current = ctx.currentTime + 0.05;

        const schedulePcmSamples = (merged: Float32Array) => {
          if (cancelled || !gainNodeRef.current || merged.length === 0) return;
          if (ctx.state === 'suspended') {
            void ctx.resume().catch(() => {});
          }

          // Always resample 8kHz PCM to the browser's native AudioContext sampleRate for universal compatibility
          const ratio = ctx.sampleRate / 8000;
          const outLen = Math.max(1, Math.round(merged.length * ratio));
          const audioBuffer = ctx.createBuffer(1, outLen, ctx.sampleRate);
          const outCh = audioBuffer.getChannelData(0);
          if (Math.abs(ratio - 1) < 0.001) {
            outCh.set(merged);
          } else {
            for (let i = 0; i < outLen; i++) {
              const srcPos = i / ratio;
              const idx0 = Math.min(merged.length - 1, Math.floor(srcPos));
              const idx1 = Math.min(merged.length - 1, idx0 + 1);
              const frac = srcPos - idx0;
              outCh[i] = merged[idx0] * (1 - frac) + merged[idx1] * frac;
            }
          }

          const now = ctx.currentTime;
          if (nextPlayTimeRef.current < now + 0.005 || nextPlayTimeRef.current > now + 0.5) {
            nextPlayTimeRef.current = now + 0.05;
          }

          const source = ctx.createBufferSource();
          source.buffer = audioBuffer;
          source.connect(gainNodeRef.current);
          source.start(nextPlayTimeRef.current);
          nextPlayTimeRef.current += audioBuffer.duration;
        };

        const flushPending = () => {
          if (flushTimer !== null) {
            window.clearTimeout(flushTimer);
            flushTimer = null;
          }
          if (pendingSamples === 0) return;
          const merged = new Float32Array(pendingSamples);
          let offset = 0;
          for (const chunk of pendingChunks) {
            merged.set(chunk, offset);
            offset += chunk.length;
          }
          pendingChunks = [];
          pendingSamples = 0;
          schedulePcmSamples(merged);
        };

        while (!cancelled) {
          const { done, value } = await reader.read();
          if (done) {
            flushPending();
            if (!cancelled) {
              setMonitorStatus('error');
              setMonitorError(
                'Live USRP audio tap stream closed unexpectedly. Verify python3 is installed and dvswitch-webgui.service is running as root.'
              );
              setMonitorAudioOn(false);
            }
            break;
          }
          if (!value || value.byteLength === 0) continue;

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

          const samples = new Float32Array(sampleCount);
          const view = new DataView(bytes.buffer, bytes.byteOffset, usableLen);
          let sumSq = 0;
          for (let i = 0; i < sampleCount; i++) {
            const s = view.getInt16(i * 2, true) / 32768;
            samples[i] = s;
            sumSq += s * s;
          }
          const rms = Math.sqrt(sumSq / sampleCount);

          // Ignore completely silent initial sync frame without triggering playback glitching
          if (rms < 1e-6) {
            continue;
          }

          pendingChunks.push(samples);
          pendingSamples += sampleCount;

          // Play every >= 320 samples (40ms @ 8kHz), or flush after 45ms so tail syllables play cleanly
          if (pendingSamples >= 320) {
            flushPending();
          } else if (flushTimer === null) {
            flushTimer = window.setTimeout(() => {
              flushTimer = null;
              flushPending();
            }, 45);
          }

          setRxVoiceFrames((prev) => prev + 1);
          setMonitorStatus('receiving');
          if (receivingTimerRef.current !== null) {
            window.clearTimeout(receivingTimerRef.current);
          }
          receivingTimerRef.current = window.setTimeout(() => {
            if (!cancelled) setMonitorStatus('listening');
          }, 500);
        }
        if (flushTimer !== null) {
          window.clearTimeout(flushTimer);
          flushTimer = null;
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
  }, [monitorAudioOn, bridge.id]);

  const streamState = telemetry?.state ?? 'idle';
  const stateLabel =
    streamState === 'tx'
      ? 'TX Keyed'
      : streamState === 'rx'
      ? 'RX Active'
      : streamState === 'transcoding'
      ? 'Cross-Mode Active'
      : bridge.enabled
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

  const localAsl = isLocalAslBridge(bridge);

  if (compact) {
    return (
      <article className="rounded-md border border-[#222B38] bg-[#11161D] p-4 flex flex-col justify-between gap-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm font-semibold text-[#EEF2F6] truncate">
                Analog_Bridge-{slug}
              </span>
              <span className="font-mono text-[11px] text-[#38BDF8]">{bridge.mode}</span>
            </div>
            <p className="mt-0.5 font-mono text-[11px] text-[#94A3B8] tabular-nums truncate">
              {localAsl ? 'Local ASL3' : bridge.usrpHost} Node {bridge.aslNodeNumber || '1999'} · USRP {bridge.usrpTxPort}/{bridge.usrpRxPort}
            </p>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleToggleMonitorAudio}
              className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                monitorAudioOn
                  ? 'border-[#38BDF8] bg-[#0C2438] text-[#EEF2F6]'
                  : 'border-[#222B38] bg-[#0B0F14] text-[#CBD5E1] hover:border-[#38BDF8]'
              }`}
            >
              {monitorAudioOn ? (
                <Volume2 className="h-3.5 w-3.5 text-[#38BDF8]" />
              ) : (
                <VolumeX className="h-3.5 w-3.5 text-[#94A3B8]" />
              )}
              <span>{monitorAudioOn ? 'Listening' : 'Monitor Audio'}</span>
            </button>
            {onFocus && (
              <button
                type="button"
                onClick={onFocus}
                title={`Focus Audio Monitor for Analog_Bridge-${slug}`}
                className="inline-flex items-center gap-1 rounded border border-[#222B38] bg-[#0B0F14] px-2 py-1.5 text-[11px] text-[#94A3B8] hover:border-[#38BDF8] hover:text-[#EEF2F6] cursor-pointer"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span>Focus</span>
              </button>
            )}
          </div>
        </div>

        {monitorAudioOn && (
          <div className="flex items-center justify-between gap-2 rounded border border-[#1E2734] bg-[#0B0F14] px-3 py-1.5">
            <span className="font-mono text-[11px] text-[#94A3B8]">
              {monitorStatus === 'receiving' ? (
                <span className="text-[#22C55E]">Live PCM ({rxVoiceFrames})</span>
              ) : monitorStatus === 'connecting' ? (
                'Connecting...'
              ) : (
                `Tap UDP ${bridge.usrpRxPort}/${bridge.usrpTxPort}${rxVoiceFrames > 0 ? ` · ${rxVoiceFrames} pkts` : ''}`
              )}
            </span>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.05}
                value={monitorVolume}
                onChange={(e) => setMonitorVolume(Number(e.target.value))}
                aria-label={`Volume for Analog_Bridge-${slug}`}
                className="console-slider w-20"
              />
              <span className="font-mono text-[11px] text-[#CBD5E1] tabular-nums w-8 text-right">
                {Math.round(monitorVolume * 100)}%
              </span>
            </div>
          </div>
        )}

        {monitorError && (
          <div
            role="alert"
            className="rounded border border-[#F59E0B]/40 bg-[#1F170A] px-3 py-2 text-[11px] text-[#FCD34D]"
          >
            {monitorError}
          </div>
        )}

        {/* Active State & Callsign Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs tabular-nums">
          <div className="flex items-center gap-2">
            <span className={`font-semibold ${stateTextClass}`}>{stateLabel}</span>
            {telemetry?.activeCallsign ? (
              <span className="text-[#EEF2F6] font-semibold">
                {telemetry.activeCallsign}{' '}
                <span className="font-normal text-[#94A3B8]">
                  ({telemetry.streamDurationSec.toFixed(1)}s)
                </span>
              </span>
            ) : (
              <span className="text-[#64748B]">
                {bridge.talkgroupLabel || bridge.talkgroup}
              </span>
            )}
          </div>
          {telemetry?.clipping && (
            <span className="font-semibold text-[#EF4444]">CLIPPING</span>
          )}
        </div>

        <AudioScopeCanvas telemetry={telemetry} />

        {/* Compact Telemetry + Quick Gain */}
        <div className="grid grid-cols-4 gap-2 border-t border-[#1E2734] pt-3 font-mono text-[11px] tabular-nums">
          <div>
            <div className="text-[#64748B]">Latency</div>
            <div className="text-[#EEF2F6]">{(telemetry?.vocoderLatencyMs ?? 0).toFixed(1)} ms</div>
          </div>
          <div>
            <div className="text-[#64748B]">Jitter</div>
            <div className="text-[#EEF2F6]">{(telemetry?.jitterMs ?? 0).toFixed(1)} ms</div>
          </div>
          <div>
            <div className="text-[#64748B]">Loss</div>
            <div className="text-[#EEF2F6]">{(telemetry?.packetLossPct ?? 0).toFixed(1)}%</div>
          </div>
          <div>
            <div className="text-[#64748B]">BER</div>
            <div className="text-[#EEF2F6]">{(telemetry?.berPct ?? 0).toFixed(1)}%</div>
          </div>
        </div>

        {/* Inline Audio Gain Controls */}
        <div className="grid grid-cols-1 gap-3 border-t border-[#1E2734] pt-3 sm:grid-cols-2">
          <div>
            <div className="flex justify-between font-mono text-[11px] tabular-nums">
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
              onMouseUp={() => onUpdateBridge(bridge.id, { rxAudioGain: localRxGain })}
              onTouchEnd={() => onUpdateBridge(bridge.id, { rxAudioGain: localRxGain })}
              onKeyUp={() => onUpdateBridge(bridge.id, { rxAudioGain: localRxGain })}
              className="console-slider mt-1 w-full"
              aria-label={`TLV RX Gain for Analog_Bridge-${slug}`}
            />
          </div>
          <div>
            <div className="flex justify-between font-mono text-[11px] tabular-nums">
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
              onMouseUp={() => onUpdateBridge(bridge.id, { txAudioGain: localTxGain })}
              onTouchEnd={() => onUpdateBridge(bridge.id, { txAudioGain: localTxGain })}
              onKeyUp={() => onUpdateBridge(bridge.id, { txAudioGain: localTxGain })}
              className="console-slider mt-1 w-full"
              aria-label={`USRP TX Gain for Analog_Bridge-${slug}`}
            />
          </div>
        </div>
      </article>
    );
  }

  return (
    <div className="space-y-6">
      {/* Monitor Audio Header Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="font-mono text-base font-semibold text-[#EEF2F6]">
              Analog_Bridge-{slug}
            </h2>
            <span className="font-mono text-xs text-[#38BDF8]">{bridge.mode}</span>
          </div>
          <p className="mt-0.5 text-xs text-[#94A3B8] font-mono tabular-nums">
            {bridge.name} · {localAsl ? 'Local ASL3' : bridge.usrpHost} Node {bridge.aslNodeNumber || '1999'} · USRP {bridge.usrpTxPort}/{bridge.usrpRxPort}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {monitorAudioOn && (
            <div className="flex items-center gap-2 rounded-md border border-[#222B38] bg-[#11161D] px-2.5 py-1.5">
              <span className="font-mono text-[11px] text-[#94A3B8]">
                {monitorStatus === 'receiving' ? (
                  <span className="text-[#22C55E]">Live PCM ({rxVoiceFrames})</span>
                ) : monitorStatus === 'connecting' ? (
                  'Connecting...'
                ) : (
                  `Listening UDP ${bridge.usrpRxPort}/${bridge.usrpTxPort}${rxVoiceFrames > 0 ? ` · ${rxVoiceFrames} pkts` : ''}`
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
            {monitorAudioOn ? (
              <Volume2 className="h-3.5 w-3.5 text-[#38BDF8]" />
            ) : (
              <VolumeX className="h-3.5 w-3.5 text-[#94A3B8]" />
            )}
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
              <h3 className="text-sm font-semibold text-[#EEF2F6]">
                Real-Time USRP Audio Scope
              </h3>
              <p className="mt-0.5 text-xs text-[#94A3B8] font-mono tabular-nums">
                {bridge.mode} · {bridge.endpointType} · {telemetry?.codecPipeline ?? 'AMBE+2 ↔ PCM 8kHz'}
              </p>
            </div>
            <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
              {telemetry?.clipping && (
                <span className="font-semibold text-[#EF4444]">CLIPPING</span>
              )}
              <span className={`font-semibold ${stateTextClass}`}>{stateLabel}</span>
              <span className="text-[#475569]">/</span>
              <span className="text-[#CBD5E1]">
                {telemetry?.activeTalkgroup ?? bridge.talkgroupLabel}
              </span>
            </div>
          </div>

          <AudioScopeCanvas telemetry={telemetry} />

          {/* Live Numeric Telemetry Strip */}
          <div className="mt-4 grid grid-cols-2 gap-4 border-t border-[#1E2734] pt-4 sm:grid-cols-5">
            <div>
              <div className="text-xs text-[#94A3B8]">Vocoder Latency</div>
              <div className="mt-1 font-mono text-sm font-medium text-[#EEF2F6] tabular-nums">
                {(telemetry?.vocoderLatencyMs ?? 0).toFixed(1)} ms
              </div>
            </div>
            <div>
              <div className="text-xs text-[#94A3B8]">Network Jitter</div>
              <div className="mt-1 font-mono text-sm font-medium text-[#EEF2F6] tabular-nums">
                {(telemetry?.jitterMs ?? 0).toFixed(1)} ms
              </div>
            </div>
            <div>
              <div className="text-xs text-[#94A3B8]">Packet Loss</div>
              <div className="mt-1 font-mono text-sm font-medium text-[#EEF2F6] tabular-nums">
                {(telemetry?.packetLossPct ?? 0).toFixed(2)}%
              </div>
            </div>
            <div>
              <div className="text-xs text-[#94A3B8]">Frame BER</div>
              <div className="mt-1 font-mono text-sm font-medium text-[#EEF2F6] tabular-nums">
                {(telemetry?.berPct ?? 0).toFixed(2)}%
              </div>
            </div>
            <div>
              <div className="text-xs text-[#94A3B8]">Codec Bitrate</div>
              <div className="mt-1 font-mono text-sm font-medium text-[#EEF2F6] tabular-nums">
                {(telemetry?.bitrateKbps ?? 0).toFixed(1)} kbps
              </div>
            </div>
          </div>
        </div>

        {/* Active Stream & Audio Gain Column */}
        <div className="lg:col-span-4 rounded-md border border-[#222B38] bg-[#11161D] p-5 flex flex-col justify-between gap-5">
          <div>
            <div className="text-xs font-medium text-[#94A3B8]">Active Transmission</div>
            {telemetry?.activeCallsign ? (
              <div className="mt-2">
                <div className="flex items-baseline justify-between">
                  <span className="font-mono text-2xl font-semibold tracking-tight text-[#EEF2F6]">
                    {telemetry.activeCallsign}
                  </span>
                  <span className="font-mono text-xs text-[#94A3B8] tabular-nums">
                    {telemetry.streamDurationSec.toFixed(1)}s
                  </span>
                </div>
                <div className="mt-1 text-xs text-[#94A3B8] font-mono tabular-nums">
                  ID {telemetry.activeDmrId} · {telemetry.activeOperator} · TS{telemetry.activeSlot}
                </div>
              </div>
            ) : (
              <div className="mt-2">
                <div className="font-mono text-xl font-medium text-[#64748B]">Standby</div>
                <div className="mt-1 text-xs text-[#64748B]">
                  Listening on {bridge.talkgroupLabel} (TS{bridge.timeslot})
                </div>
              </div>
            )}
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
                  checked={bridge.agcEnabled}
                  onChange={(e) => onUpdateBridge(bridge.id, { agcEnabled: e.target.checked })}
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
                onMouseUp={() => onUpdateBridge(bridge.id, { rxAudioGain: localRxGain })}
                onTouchEnd={() => onUpdateBridge(bridge.id, { rxAudioGain: localRxGain })}
                onKeyUp={() => onUpdateBridge(bridge.id, { rxAudioGain: localRxGain })}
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
                onMouseUp={() => onUpdateBridge(bridge.id, { txAudioGain: localTxGain })}
                onTouchEnd={() => onUpdateBridge(bridge.id, { txAudioGain: localTxGain })}
                onKeyUp={() => onUpdateBridge(bridge.id, { txAudioGain: localTxGain })}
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
            Jitter Buffer {bridge.jitterBufferMs} ms · Min TX {bridge.minTxTimeMs} ms
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-9 items-center">
          <div className="md:col-span-2 border-t border-[#222B38] pt-2.5 md:border-t-0 md:pt-0">
            <div className="text-xs text-[#94A3B8]">1. Network Master / Gateway</div>
            <div className="mt-1 font-mono text-xs text-[#EEF2F6] truncate" title={bridge.masterAddress}>
              {bridge.masterAddress}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#64748B] tabular-nums">
              UDP {bridge.masterPort} · {bridge.talkgroupLabel || bridge.talkgroup}
            </div>
          </div>

          <div className="hidden md:flex justify-center text-[#475569]">
            <ArrowRight className="h-4 w-4" />
          </div>

          <div className="md:col-span-2 border-t border-[#222B38] pt-2.5 md:border-t-0 md:pt-0">
            <div className="text-xs text-[#94A3B8]">2. MMDVM_Bridge TLV</div>
            <div className="mt-1 font-mono text-xs text-[#EEF2F6] tabular-nums">
              RX {bridge.tlvRxPort} / TX {bridge.tlvTxPort}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">
              127.0.0.1 · Mode {bridge.ambeMode}
            </div>
          </div>

          <div className="hidden md:flex justify-center text-[#475569]">
            <ArrowRight className="h-4 w-4" />
          </div>

          <div className="md:col-span-1 border-t border-[#222B38] pt-2.5 md:border-t-0 md:pt-0">
            <div className="text-xs text-[#94A3B8]">3. Vocoder</div>
            <div className="mt-1 font-mono text-xs text-[#EEF2F6]">
              {bridge.vocoderEngine}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#64748B] tabular-nums">
              {bridge.vocoderEngine === 'ambe3000-usb'
                ? bridge.vocoderDevice
                : `UDP ${bridge.vocoderPort}`}
            </div>
          </div>

          <div className="hidden md:flex justify-center text-[#475569]">
            <ArrowRight className="h-4 w-4" />
          </div>

          <div className="md:col-span-2 border-t border-[#222B38] pt-2.5 md:border-t-0 md:pt-0">
            <div className="text-xs text-[#94A3B8]">4. Analog_Bridge USRP</div>
            <div className="mt-1 font-mono text-xs text-[#EEF2F6] tabular-nums">
              RX {bridge.usrpRxPort} / TX {bridge.usrpTxPort}
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#64748B]">
              {bridge.usrpHost} · {bridge.endpointType}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export function AudioMonitorView({
  bridges,
  streams,
  heard,
  selectedBridgeId,
  viewMode,
  onSelectBridge,
  onChangeViewMode,
  onUpdateBridge,
}: AudioMonitorViewProps) {
  const activeBridge = bridges.find((b) => b.id === selectedBridgeId) ?? bridges[0];
  const [searchQuery, setSearchQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<string>('ALL');

  const filteredHeard = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return heard
      .filter((entry) => {
        if (viewMode === 'single' && activeBridge && entry.bridgeId !== activeBridge.id) {
          return false;
        }
        if (modeFilter !== 'ALL' && entry.mode !== modeFilter) return false;
        if (!q) return true;
        return (
          entry.callsign.toLowerCase().includes(q) ||
          entry.dmrId.includes(q) ||
          entry.talkgroup.toLowerCase().includes(q) ||
          entry.operator.toLowerCase().includes(q)
        );
      })
      .slice(0, 10);
  }, [heard, searchQuery, modeFilter, viewMode, activeBridge]);

  if (bridges.length === 0 || !activeBridge) {
    return (
      <div className="rounded-md border border-[#222B38] bg-[#11161D] p-8 text-center">
        <h2 className="text-base font-semibold text-[#EEF2F6]">No Analog_Bridge Audio Monitors</h2>
        <p className="mt-2 text-sm text-[#94A3B8]">
          Add an Analog_Bridge instance to create a live USRP audio monitor and oscilloscope.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Multi-Monitor Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#222B38] pb-4">
        <div className="flex flex-wrap items-center gap-1.5 rounded-md bg-[#11161D] p-1 border border-[#222B38]">
          <button
            type="button"
            onClick={() => onChangeViewMode('all')}
            className={`inline-flex items-center gap-1.5 rounded px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'all'
                ? 'bg-[#1D2736] text-[#EEF2F6]'
                : 'text-[#94A3B8] hover:text-[#EEF2F6]'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5 text-[#38BDF8]" />
            <span>All Monitors ({bridges.length})</span>
          </button>

          {bridges.map((bridge) => {
            const st = streams.find((s) => s.bridgeId === bridge.id);
            const slug = getBridgeInstanceSlug(bridge);
            const isSelected = viewMode === 'single' && bridge.id === activeBridge.id;
            const liveBusy = st && st.state !== 'idle';
            return (
              <button
                key={bridge.id}
                type="button"
                onClick={() => {
                  onSelectBridge(bridge.id);
                  onChangeViewMode('single');
                }}
                className={`flex items-center gap-2 rounded px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isSelected
                    ? 'bg-[#1D2736] text-[#EEF2F6]'
                    : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                }`}
              >
                <span className="font-mono text-[11px] text-[#38BDF8]">{bridge.mode}</span>
                <span className="font-mono">Analog_Bridge-{slug}</span>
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

        <span className="font-mono text-xs text-[#94A3B8] tabular-nums">
          {bridges.length} Audio Monitor{bridges.length === 1 ? '' : 's'} Active
        </span>
      </div>

      {/* Render either one dedicated Audio Monitor card per Analog_Bridge or the Focused single monitor */}
      {viewMode === 'all' && bridges.length > 1 ? (
        <section className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          {bridges.map((bridge) => (
            <BridgeAudioMonitorPanel
              key={bridge.id}
              bridge={bridge}
              telemetry={streams.find((s) => s.bridgeId === bridge.id)}
              compact
              onFocus={() => {
                onSelectBridge(bridge.id);
                onChangeViewMode('single');
              }}
              onUpdateBridge={onUpdateBridge}
            />
          ))}
        </section>
      ) : (
        <BridgeAudioMonitorPanel
          key={activeBridge.id}
          bridge={activeBridge}
          telemetry={streams.find((s) => s.bridgeId === activeBridge.id)}
          onUpdateBridge={onUpdateBridge}
        />
      )}

      {/* Last Heard / Stream Activity Table */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[#EEF2F6]">
              Last Heard Activity
              {viewMode === 'single' ? ` · Analog_Bridge-${getBridgeInstanceSlug(activeBridge)}` : ''}
            </h3>
            <p className="text-xs text-[#94A3B8] font-mono">
              {viewMode === 'single'
                ? activeBridge.mode === 'STFU'
                  ? `journalctl -u stfu@${getBridgeInstanceSlug(activeBridge)}.service`
                  : `/opt/dvswitch/instances/${getBridgeInstanceSlug(activeBridge)}/logs/MMDVM_Bridge_${getBridgeInstanceSlug(activeBridge)}-*.log`
                : bridges.some((b) => b.mode === 'STFU')
                ? '/opt/dvswitch/instances/<slug>/logs/MMDVM_Bridge*.log · journalctl -u stfu@*'
                : '/opt/dvswitch/instances/<slug>/logs/MMDVM_Bridge*.log'}{' '}
              · Last 10 lines
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {viewMode === 'all' && (
              <div className="flex items-center gap-1 rounded-md border border-[#222B38] bg-[#0B0F14] p-0.5">
                {['ALL', 'STFU', 'DMR', 'YSF', 'P25', 'DSTAR', 'NXDN'].map((mode) => (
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
            )}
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
                    No voice transmissions found in /var/log/mmdvm/ matching the current filter.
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
                      {item.operator && (
                        <span className="ml-2 font-sans font-normal text-[#94A3B8]">
                          {item.operator}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[#CBD5E1] tabular-nums">
                      {item.dmrId || '—'}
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
