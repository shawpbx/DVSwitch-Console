import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ExternalLink,
  Keyboard,
  LayoutGrid,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Radio,
  RefreshCw,
  Search,
  Sliders,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type {
  AudioStreamTelemetry,
  BridgeConfig,
  HeardEntry,
  Qx18bConfig,
  TlsStatusInfo,
} from '../types/dvswitch';
import { getBridgeDisplayName, getBridgeInstanceSlug, isLocalAslBridge } from '../lib/generators';
import { authFetch } from '../lib/auth';
import { AudioScopeCanvas } from './AudioScopeCanvas';

interface AudioMonitorViewProps {
  bridges: BridgeConfig[];
  streams: AudioStreamTelemetry[];
  heard: HeardEntry[];
  qx18b?: Qx18bConfig;
  isLiveHost?: boolean;
  tls?: TlsStatusInfo;
  selectedBridgeId: string;
  viewMode: 'all' | 'single';
  onSelectBridge: (id: string) => void;
  onChangeViewMode: (mode: 'all' | 'single') => void;
  onUpdateBridge: (id: string, patch: Partial<BridgeConfig>) => Promise<void>;
  onOpenHttpsSettings?: () => void;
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
  qx18b?: Qx18bConfig;
  isLiveHost?: boolean;
  tls?: TlsStatusInfo;
  compact?: boolean;
  onFocus?: () => void;
  onUpdateBridge: (id: string, patch: Partial<BridgeConfig>) => Promise<void>;
  onOpenHttpsSettings?: () => void;
}

function BridgeAudioMonitorPanel({
  bridge,
  telemetry,
  qx18b,
  isLiveHost = false,
  tls,
  compact = false,
  onFocus,
  onUpdateBridge,
  onOpenHttpsSettings,
}: BridgeAudioMonitorPanelProps) {
  const slug = getBridgeInstanceSlug(bridge);
  const displayName = getBridgeDisplayName(bridge);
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

  // --------------------------------------------------------------------------
  // Live PTT & Microphone Transmit (Focused Single Monitor only: !compact)
  //   - Spacebar: Workstation Microphone PTT
  //   - F2: QX18B USB Speaker-Mic PTT (Workstation USB Mic or Host Server ALSA)
  // --------------------------------------------------------------------------
  const [txSource, setTxSource] = useState<'mic' | 'qx18b'>('mic');
  const [qx18bLocation, setQx18bLocation] = useState<'workstation' | 'host-alsa'>('workstation');
  const [audioInputs, setAudioInputs] = useState<MediaDeviceInfo[]>([]);
  const [workstationMicId, setWorkstationMicId] = useState<string>('');
  const [qx18bMicId, setQx18bMicId] = useState<string>('');
  const [txMicGain, setTxMicGain] = useState<number>(1.0);
  const [pttActive, setPttActive] = useState(false);
  const [pttActiveSource, setPttActiveSource] = useState<'mic' | 'qx18b' | null>(null);

  useEffect(() => {
    if (gainNodeRef.current && audioCtxRef.current) {
      gainNodeRef.current.gain.setTargetAtTime(
        pttActive ? 0 : monitorVolume,
        audioCtxRef.current.currentTime,
        0.02
      );
    }
  }, [monitorVolume, pttActive]);
  const [pttElapsedSec, setPttElapsedSec] = useState(0);
  const [txInputLevel, setTxInputLevel] = useState(0);
  const [pttError, setPttError] = useState<string | null>(null);

  const pttActiveRef = useRef(false);
  const pttSourceRef = useRef<'mic' | 'qx18b'>('mic');
  const pttModeKindRef = useRef<'browser' | 'host-alsa'>('browser');
  const txMicGainRef = useRef(txMicGain);
  const txAudioCtxRef = useRef<AudioContext | null>(null);
  const txStreamRef = useRef<MediaStream | null>(null);
  const txProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const txSourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const txPcmChunksRef = useRef<Int16Array[]>([]);
  const txPcmSamplesRef = useRef(0);
  const txFlushTimerRef = useRef<number | null>(null);
  const pttTimerRef = useRef<number | null>(null);
  const [localScope, setLocalScope] = useState<{
    direction: 'rx' | 'tx';
    levelDb: number;
    waveform: number[];
    updatedAt: number;
  } | null>(null);
  const lastLocalScopeAtRef = useRef(0);
  const localScopeClearTimerRef = useRef<number | null>(null);

  const pushLocalScope = useCallback(
    (direction: 'rx' | 'tx', samples: ArrayLike<number>, rms: number, scale = 1) => {
      const now = Date.now();
      if (now - lastLocalScopeAtRef.current < 65) return;
      lastLocalScopeAtRef.current = now;
      const n = samples.length;
      if (n === 0) return;
      const db = rms > 1e-5 ? Math.max(-60, Math.min(0, 20 * Math.log10(rms))) : -60;
      const waveform: number[] = [];
      for (let i = 0; i < 48; i++) {
        const idx = Math.min(n - 1, Math.floor((i * n) / 48));
        const val = Math.max(-1, Math.min(1, samples[idx] * scale));
        waveform.push(Number(val.toFixed(3)));
      }
      setLocalScope({
        direction,
        levelDb: Number(db.toFixed(1)),
        waveform,
        updatedAt: now,
      });
      if (localScopeClearTimerRef.current !== null) {
        window.clearTimeout(localScopeClearTimerRef.current);
      }
      localScopeClearTimerRef.current = window.setTimeout(() => {
        localScopeClearTimerRef.current = null;
        setLocalScope(null);
      }, 650);
    },
    []
  );

  useEffect(() => {
    return () => {
      if (localScopeClearTimerRef.current !== null) {
        window.clearTimeout(localScopeClearTimerRef.current);
        localScopeClearTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    txMicGainRef.current = txMicGain;
  }, [txMicGain]);

  const refreshBrowserMicrophones = useCallback(async (requestPermission = false) => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices) return;
    try {
      if (requestPermission) {
        const tempStream = await navigator.mediaDevices.getUserMedia({ audio: true });
        tempStream.getTracks().forEach((t) => t.stop());
      }
      const list = await navigator.mediaDevices.enumerateDevices();
      const mics = list.filter((d) => d.kind === 'audioinput');
      setAudioInputs(mics);
      const likelyQx = mics.find((m) =>
        /qx-?18|c-?media|cm108|cm119|usb.*audio|pnp.*sound|speaker/i.test(m.label || '')
      );
      if (likelyQx) {
        setQx18bMicId((curr) => curr || likelyQx.deviceId);
      }
    } catch (err) {
      if (requestPermission) {
        setPttError(
          `Microphone permission error: ${(err as Error).message || 'Allow microphone access in your browser.'}`
        );
      }
    }
  }, []);

  useEffect(() => {
    if (compact) return;
    void refreshBrowserMicrophones(false);
  }, [compact, refreshBrowserMicrophones]);

  const cleanupBrowserTxNodes = useCallback(() => {
    if (txFlushTimerRef.current !== null) {
      window.clearInterval(txFlushTimerRef.current);
      txFlushTimerRef.current = null;
    }
    if (txProcessorRef.current) {
      try {
        txProcessorRef.current.disconnect();
      } catch {
        // Ignore
      }
      txProcessorRef.current.onaudioprocess = null;
      txProcessorRef.current = null;
    }
    if (txSourceNodeRef.current) {
      try {
        txSourceNodeRef.current.disconnect();
      } catch {
        // Ignore
      }
      txSourceNodeRef.current = null;
    }
    if (txStreamRef.current) {
      txStreamRef.current.getTracks().forEach((t) => t.stop());
      txStreamRef.current = null;
    }
    if (txAudioCtxRef.current) {
      txAudioCtxRef.current.close().catch(() => {});
      txAudioCtxRef.current = null;
    }
    txPcmChunksRef.current = [];
    txPcmSamplesRef.current = 0;
  }, []);

  const stopPtt = useCallback(async () => {
    const wasActive = pttActiveRef.current;
    const prevKind = pttModeKindRef.current;
    const prevSrc = pttSourceRef.current;
    pttActiveRef.current = false;
    setPttActive(false);
    setPttActiveSource(null);
    setTxInputLevel(0);
    if (pttTimerRef.current !== null) {
      window.clearInterval(pttTimerRef.current);
      pttTimerRef.current = null;
    }
    setPttElapsedSec(0);
    cleanupBrowserTxNodes();

    if (!wasActive) return;
    try {
      if (prevKind === 'host-alsa') {
        await authFetch(`/api/bridges/${encodeURIComponent(bridge.id)}/usrp-tx/host-qx18b`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'stop' }),
        });
      } else {
        await authFetch(`/api/bridges/${encodeURIComponent(bridge.id)}/usrp-tx`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-USRP-PTT': '0',
            'X-USRP-Source': prevSrc,
          },
          body: new Uint8Array(0),
        });
      }
    } catch {
      // Non-fatal
    }
  }, [bridge.id, cleanupBrowserTxNodes]);

  const startPtt = useCallback(
    async (source: 'mic' | 'qx18b') => {
      if (compact || pttActiveRef.current) return;
      if (!bridge.enabled) {
        setPttError(`${displayName} is disabled. Enable it before transmitting.`);
        return;
      }

      setPttError(null);
      setTxSource(source);
      pttSourceRef.current = source;

      // Option 1: QX18B plugged directly into the Debian 13 server host (ALSA)
      if (source === 'qx18b' && qx18bLocation === 'host-alsa') {
        pttActiveRef.current = true;
        pttModeKindRef.current = 'host-alsa';
        setPttActive(true);
        setPttActiveSource('qx18b');
        const startedAt = Date.now();
        pttTimerRef.current = window.setInterval(() => {
          setPttElapsedSec((Date.now() - startedAt) / 1000);
        }, 100);
        try {
          const res = await authFetch(
            `/api/bridges/${encodeURIComponent(bridge.id)}/usrp-tx/host-qx18b`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'start' }),
            }
          );
          if (!res.ok) {
            const body = (await res.json().catch(() => ({}))) as { error?: string };
            setPttError(body.error || `Host QX18B TX failed (HTTP ${res.status})`);
            void stopPtt();
          }
        } catch (err) {
          setPttError((err as Error).message || 'Failed to key host QX18B TX.');
          void stopPtt();
        }
        return;
      }

      // Option 2: Browser Web Audio capture (Workstation Mic via Spacebar, or Workstation USB QX18B via F2)
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        const httpsPort = tls?.httpsPort || 8443;
        const hostName = typeof window !== 'undefined' ? window.location.hostname : 'localhost';
        const portPart = httpsPort === 443 ? '' : `:${httpsPort}`;
        setPttError(
          `Browser microphone access is blocked on plain HTTP. Switch to HTTPS (https://${hostName}${portPart}) or use localhost.`
        );
        return;
      }

      pttActiveRef.current = true;
      pttModeKindRef.current = 'browser';
      setPttActive(true);
      setPttActiveSource(source);
      const startedAt = Date.now();
      pttTimerRef.current = window.setInterval(() => {
        setPttElapsedSec((Date.now() - startedAt) / 1000);
      }, 100);

      try {
        const pickedDeviceId = source === 'qx18b' ? qx18bMicId : workstationMicId;
        const audioConstraints: MediaTrackConstraints = {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          ...(pickedDeviceId ? { deviceId: { exact: pickedDeviceId } } : {}),
        };
        const stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
        if (!pttActiveRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        txStreamRef.current = stream;

        // Refresh device labels once permission is granted
        void refreshBrowserMicrophones(false);

        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const ctx = new AudioCtx();
        txAudioCtxRef.current = ctx;
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {});
        }

        const srcNode = ctx.createMediaStreamSource(stream);
        txSourceNodeRef.current = srcNode;
        const processor = ctx.createScriptProcessor(1024, 1, 1);
        txProcessorRef.current = processor;

        const targetRate = 8000;
        const ratio = ctx.sampleRate / targetRate;

        processor.onaudioprocess = (ev) => {
          if (!pttActiveRef.current) return;
          const input = ev.inputBuffer.getChannelData(0);
          const outLen = Math.max(1, Math.floor(input.length / ratio));
          const pcm16 = new Int16Array(outLen);
          const gain = txMicGainRef.current;
          let sumSq = 0;

          for (let i = 0; i < outLen; i++) {
            const start = Math.floor(i * ratio);
            const end = Math.min(input.length, Math.max(start + 1, Math.floor((i + 1) * ratio)));
            let acc = 0;
            for (let j = start; j < end; j++) {
              acc += input[j];
            }
            const avg = (acc / (end - start)) * gain;
            const clamped = Math.max(-1, Math.min(1, avg));
            sumSq += clamped * clamped;
            pcm16[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
          }

          const rms = Math.sqrt(sumSq / outLen);
          setTxInputLevel(Math.min(100, Math.round(rms * 240)));
          pushLocalScope('tx', pcm16, rms, 1 / 32768);
          txPcmChunksRef.current.push(pcm16);
          txPcmSamplesRef.current += outLen;
        };

        // Connect through a zero-gain sink so onaudioprocess fires without local mic echo
        const silentSink = ctx.createGain();
        silentSink.gain.value = 0;
        srcNode.connect(processor);
        processor.connect(silentSink);
        silentSink.connect(ctx.destination);

        // Immediately notify backend PTT keydown
        void authFetch(`/api/bridges/${encodeURIComponent(bridge.id)}/usrp-tx`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/octet-stream',
            'X-USRP-PTT': '1',
            'X-USRP-Source': source,
          },
          body: new Uint8Array(0),
        });

        // Flush batched 8kHz s16le PCM every 60ms (~960 bytes = 3 USRP frames)
        txFlushTimerRef.current = window.setInterval(() => {
          if (!pttActiveRef.current || txPcmSamplesRef.current === 0) return;
          const totalSamples = txPcmSamplesRef.current;
          const merged = new Int16Array(totalSamples);
          let offset = 0;
          for (const chunk of txPcmChunksRef.current) {
            merged.set(chunk, offset);
            offset += chunk.length;
          }
          txPcmChunksRef.current = [];
          txPcmSamplesRef.current = 0;

          const bytes = new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength);
          void authFetch(`/api/bridges/${encodeURIComponent(bridge.id)}/usrp-tx`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/octet-stream',
              'X-USRP-PTT': '1',
              'X-USRP-Source': pttSourceRef.current,
            },
            body: bytes,
          }).then(async (res) => {
            if (!res.ok && pttActiveRef.current) {
              const body = (await res.json().catch(() => ({}))) as { error?: string };
              setPttError(body.error || `USRP TX error (HTTP ${res.status})`);
              void stopPtt();
            }
          });
        }, 60);
      } catch (err) {
        setPttError(
          `Microphone capture failed: ${(err as Error).message || 'Check browser microphone permissions.'}`
        );
        void stopPtt();
      }
    },
    [
      bridge.enabled,
      bridge.id,
      compact,
      qx18bLocation,
      qx18bMicId,
      refreshBrowserMicrophones,
      slug,
      stopPtt,
      workstationMicId,
    ]
  );

  // Keyboard PTT hotkeys when focused on a single Audio Monitor:
  //   F2       -> QX18B PTT
  //   Spacebar -> Workstation Microphone PTT
  useEffect(() => {
    if (compact) return;

    const isEditableTarget = (target: EventTarget | null): boolean => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName.toLowerCase();
      return (
        tag === 'input' ||
        tag === 'textarea' ||
        tag === 'select' ||
        target.isContentEditable
      );
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isEditableTarget(e.target)) return;

      if (e.code === 'F2' || e.key === 'F2') {
        e.preventDefault();
        if (!e.repeat) {
          void startPtt('qx18b');
        }
        return;
      }

      if (e.code === 'Space' || e.key === ' ') {
        e.preventDefault();
        if (!e.repeat) {
          void startPtt('mic');
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'F2' || e.key === 'F2') {
        if (pttActiveRef.current && pttSourceRef.current === 'qx18b') {
          e.preventDefault();
          void stopPtt();
        }
        return;
      }
      if (e.code === 'Space' || e.key === ' ') {
        if (pttActiveRef.current && pttSourceRef.current === 'mic') {
          e.preventDefault();
          void stopPtt();
        }
      }
    };

    const handleSafetyUnkey = () => {
      if (pttActiveRef.current) {
        void stopPtt();
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden && pttActiveRef.current) {
        void stopPtt();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleSafetyUnkey);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleSafetyUnkey);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      void stopPtt();
    };
  }, [compact, startPtt, stopPtt]);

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

          pushLocalScope('rx', samples, rms, 1);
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
  }, [monitorAudioOn, bridge.id, pushLocalScope]);

  const effectiveTelemetry = useMemo<AudioStreamTelemetry | undefined>(() => {
    if (!localScope) return telemetry;
    const base: AudioStreamTelemetry = telemetry ?? {
      bridgeId: bridge.id,
      state: localScope.direction,
      rxLevelDb: -60,
      txLevelDb: -60,
      rxPeakDb: -60,
      txPeakDb: -60,
      clipping: false,
      vocoderLatencyMs: 0,
      jitterMs: 0,
      packetLossPct: 0,
      berPct: 0,
      bitrateKbps: 3.6,
      sampleRateHz: 8000,
      activeCallsign: null,
      activeDmrId: null,
      activeOperator: null,
      activeTalkgroup: bridge.talkgroupLabel || bridge.talkgroup,
      activeSlot: bridge.timeslot,
      streamDurationSec: 0,
      codecPipeline: 'AMBE+2 ↔ PCM 8kHz 16-bit',
      waveform: localScope.waveform,
      updatedAt: localScope.updatedAt,
    };
    const isLocalTx = localScope.direction === 'tx';
    const rxDb = isLocalTx ? base.rxLevelDb : localScope.levelDb;
    const txDb = isLocalTx ? localScope.levelDb : base.txLevelDb;
    return {
      ...base,
      state: localScope.direction,
      rxLevelDb: rxDb,
      txLevelDb: txDb,
      rxPeakDb: Math.max(base.rxPeakDb, rxDb),
      txPeakDb: Math.max(base.txPeakDb, txDb),
      clipping: rxDb > -1.2 || txDb > -1.2,
      waveform: localScope.waveform,
      updatedAt: localScope.updatedAt,
    };
  }, [telemetry, localScope, bridge.id, bridge.talkgroupLabel, bridge.talkgroup, bridge.timeslot]);

  const streamState = pttActive ? 'tx' : effectiveTelemetry?.state ?? 'idle';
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
              <span className="text-sm font-semibold text-[#EEF2F6] truncate">
                {displayName}
              </span>
              <span className="font-mono text-[11px] text-[#38BDF8]">{bridge.mode}</span>
            </div>
            <p className="mt-0.5 font-mono text-[11px] text-[#94A3B8] tabular-nums truncate">
              Analog_Bridge-{slug} · {localAsl ? 'Local ASL3' : bridge.usrpHost} Node {bridge.aslNodeNumber || '1999'} · USRP {bridge.usrpTxPort}/{bridge.usrpRxPort}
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

        <AudioScopeCanvas telemetry={effectiveTelemetry} />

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
              <span className="text-[#94A3B8]">usrpGain (Digital → ASL)</span>
              <span className="text-[#EEF2F6]">
                {localTxGain >= 0 ? `+${localTxGain.toFixed(1)}` : localTxGain.toFixed(1)} dB · {Math.pow(10, localTxGain / 20).toFixed(2)}x
              </span>
            </div>
            <input
              type="range"
              min={-12}
              max={12}
              step={0.5}
              value={localTxGain}
              onChange={(e) => setLocalTxGain(Number(e.target.value))}
              onPointerUp={(e) =>
                onUpdateBridge(bridge.id, {
                  txAudioGain: Number(e.currentTarget.value),
                  usrpAudioMode: 'AUDIO_USE_GAIN',
                  agcEnabled: false,
                })
              }
              onKeyUp={(e) =>
                onUpdateBridge(bridge.id, {
                  txAudioGain: Number(e.currentTarget.value),
                  usrpAudioMode: 'AUDIO_USE_GAIN',
                  agcEnabled: false,
                })
              }
              className="console-slider mt-1 w-full"
              aria-label={`usrpGain (Digital RX to Analog/ASL TX) for Analog_Bridge-${slug}`}
            />
          </div>
          <div>
            <div className="flex justify-between font-mono text-[11px] tabular-nums">
              <span className="text-[#94A3B8]">tlvGain (ASL → Digital)</span>
              <span className="text-[#EEF2F6]">
                {localRxGain >= 0 ? `+${localRxGain.toFixed(1)}` : localRxGain.toFixed(1)} dB · {Math.pow(10, localRxGain / 20).toFixed(2)}x
              </span>
            </div>
            <input
              type="range"
              min={-12}
              max={12}
              step={0.5}
              value={localRxGain}
              onChange={(e) => setLocalRxGain(Number(e.target.value))}
              onPointerUp={(e) =>
                onUpdateBridge(bridge.id, {
                  rxAudioGain: Number(e.currentTarget.value),
                  tlvAudioMode: 'AUDIO_USE_GAIN',
                })
              }
              onKeyUp={(e) =>
                onUpdateBridge(bridge.id, {
                  rxAudioGain: Number(e.currentTarget.value),
                  tlvAudioMode: 'AUDIO_USE_GAIN',
                })
              }
              className="console-slider mt-1 w-full"
              aria-label={`tlvGain (Analog/ASL RX to Digital TX) for Analog_Bridge-${slug}`}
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
            <h2 className="text-base font-semibold text-[#EEF2F6]">
              {displayName}
            </h2>
            <span className="font-mono text-xs text-[#38BDF8]">{bridge.mode}</span>
          </div>
          <p className="mt-0.5 text-xs text-[#94A3B8] font-mono tabular-nums">
            Analog_Bridge-{slug} · {localAsl ? 'Local ASL3' : bridge.usrpHost} Node {bridge.aslNodeNumber || '1999'} · USRP {bridge.usrpTxPort}/{bridge.usrpRxPort}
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

      {/* Focused Single-Monitor Live PTT & Microphone Transmit Bar */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D] p-4 space-y-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {pttActive ? (
              <Radio className="h-4 w-4 text-[#F59E0B] animate-pulse shrink-0" />
            ) : (
              <Mic className="h-4 w-4 text-[#38BDF8] shrink-0" />
            )}
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-xs font-semibold text-[#EEF2F6]">
                  Live PTT Transmit · {displayName}
                </h3>
                {pttActive ? (
                  <span className="font-mono text-[11px] font-semibold text-[#F59E0B] tabular-nums">
                    ON AIR ({pttActiveSource === 'qx18b' ? 'QX18B · F2' : 'Workstation Mic · Space'}) · {pttElapsedSec.toFixed(1)}s
                  </span>
                ) : (
                  <span className="font-mono text-[11px] text-[#64748B]">
                    Ready · Hold Spacebar (Mic) or F2 (QX18B)
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-[11px] text-[#94A3B8]">
                Transmits 8 kHz USRP voice directly to <span className="font-mono text-[#CBD5E1]">127.0.0.1:{bridge.usrpRxPort}</span> (auto-mutes local RX speaker during TX).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* TX Source Switcher */}
            <div className="inline-flex rounded-md border border-[#222B38] bg-[#0B0F14] p-0.5">
              <button
                type="button"
                onClick={() => setTxSource('mic')}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  txSource === 'mic'
                    ? 'bg-[#1D2736] text-[#EEF2F6]'
                    : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                }`}
              >
                <Mic className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>Workstation Mic</span>
                <kbd className="rounded border border-[#334155] bg-[#11161D] px-1.5 py-0.5 font-mono text-[10px] text-[#CBD5E1]">
                  Space
                </kbd>
              </button>
              <button
                type="button"
                onClick={() => setTxSource('qx18b')}
                className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  txSource === 'qx18b'
                    ? 'bg-[#1D2736] text-[#EEF2F6]'
                    : 'text-[#94A3B8] hover:text-[#EEF2F6]'
                }`}
              >
                <Keyboard className="h-3.5 w-3.5 text-[#38BDF8]" />
                <span>QX18B</span>
                <kbd className="rounded border border-[#334155] bg-[#11161D] px-1.5 py-0.5 font-mono text-[10px] text-[#CBD5E1]">
                  F2
                </kbd>
              </button>
            </div>

            {/* Press-and-Hold PTT Button */}
            <button
              type="button"
              disabled={!bridge.enabled}
              onMouseDown={(e) => {
                e.preventDefault();
                void startPtt(txSource);
              }}
              onMouseUp={() => void stopPtt()}
              onMouseLeave={() => {
                if (pttActiveRef.current) void stopPtt();
              }}
              onTouchStart={(e) => {
                e.preventDefault();
                void startPtt(txSource);
              }}
              onTouchEnd={() => void stopPtt()}
              className={`inline-flex items-center gap-2 rounded-md border px-4 py-2 text-xs font-semibold transition-colors select-none cursor-pointer disabled:opacity-40 ${
                pttActive
                  ? 'border-[#F59E0B] bg-[#B45309] text-white'
                  : 'border-[#0284C7] bg-[#0C2438] text-[#EEF2F6] hover:bg-[#0284C7]'
              }`}
            >
              {pttActive ? (
                <>
                  <Mic className="h-3.5 w-3.5" />
                  <span>TRANSMITTING (Release to Unkey)</span>
                </>
              ) : (
                <>
                  <MicOff className="h-3.5 w-3.5 text-[#38BDF8]" />
                  <span>
                    Hold to PTT ({txSource === 'qx18b' ? 'QX18B · F2' : 'Mic · Spacebar'})
                  </span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Device & Gain Controls Row */}
        <div className="grid grid-cols-1 gap-3 border-t border-[#1E2734] pt-3 md:grid-cols-12 items-end">
          {txSource === 'qx18b' ? (
            <>
              <div className="md:col-span-4">
                <label className="block text-[11px] text-[#94A3B8]">QX18B Audio Connection</label>
                <select
                  value={qx18bLocation}
                  onChange={(e) =>
                    setQx18bLocation(e.target.value as 'workstation' | 'host-alsa')
                  }
                  className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                >
                  <option value="workstation">Plugged into this Workstation (Browser USB Mic)</option>
                  <option value="host-alsa">
                    Plugged into Debian Server Host ({qx18b?.alsaInputDevice || 'default'})
                  </option>
                </select>
              </div>
              <div className="md:col-span-5">
                {qx18bLocation === 'workstation' ? (
                  <>
                    <div className="flex items-center justify-between">
                      <label className="block text-[11px] text-[#94A3B8]">
                        QX18B USB Microphone (F2 PTT)
                      </label>
                      <button
                        type="button"
                        onClick={() => void refreshBrowserMicrophones(true)}
                        className="inline-flex items-center gap-1 text-[10px] text-[#38BDF8] hover:underline cursor-pointer"
                      >
                        <RefreshCw className="h-2.5 w-2.5" />
                        <span>Detect Mics</span>
                      </button>
                    </div>
                    <select
                      value={qx18bMicId}
                      onChange={(e) => setQx18bMicId(e.target.value)}
                      className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
                    >
                      <option value="">System Default USB Mic</option>
                      {audioInputs.map((dev, idx) => (
                        <option key={dev.deviceId || idx} value={dev.deviceId}>
                          {dev.label || `Audio Input ${idx + 1}`}
                        </option>
                      ))}
                    </select>
                  </>
                ) : (
                  <div className="rounded-md border border-[#1E2734] bg-[#0B0F14] px-3 py-1.5 text-[11px] text-[#94A3B8]">
                    Host ALSA capture:{' '}
                    <span className="font-mono text-[#CBD5E1]">
                      {qx18b?.alsaInputDevice || 'default'}
                    </span>{' '}
                    {isLiveHost ? '(live Debian 13 host)' : '(workbench preview)'}
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="md:col-span-9">
              <div className="flex items-center justify-between">
                <label className="block text-[11px] text-[#94A3B8]">
                  Workstation Microphone Input (Spacebar PTT)
                </label>
                <button
                  type="button"
                  onClick={() => void refreshBrowserMicrophones(true)}
                  className="inline-flex items-center gap-1 text-[10px] text-[#38BDF8] hover:underline cursor-pointer"
                >
                  <RefreshCw className="h-2.5 w-2.5" />
                  <span>Detect Mics</span>
                </button>
              </div>
              <select
                value={workstationMicId}
                onChange={(e) => setWorkstationMicId(e.target.value)}
                className="mt-1 w-full rounded-md border border-[#222B38] bg-[#0B0F14] px-2.5 py-1.5 text-xs text-[#EEF2F6] focus:border-[#38BDF8] focus:outline-none"
              >
                <option value="">System Default Workstation Microphone</option>
                {audioInputs.map((dev, idx) => (
                  <option key={dev.deviceId || idx} value={dev.deviceId}>
                    {dev.label || `Audio Input ${idx + 1}`}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Live TX Mic Gain & Input VU Bar */}
          <div className="md:col-span-3 space-y-1.5">
            <div className="flex items-center justify-between font-mono text-[11px] tabular-nums">
              <span className="text-[#94A3B8]">Mic Gain</span>
              <span className="text-[#EEF2F6]">{txMicGain.toFixed(2)}×</span>
            </div>
            <input
              type="range"
              min={0.2}
              max={3.0}
              step={0.05}
              value={txMicGain}
              onChange={(e) => setTxMicGain(Number(e.target.value))}
              aria-label="PTT Microphone Gain"
              className="console-slider w-full"
            />
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0B0F14] border border-[#1E2734]">
              <div
                className={`h-full transition-all duration-75 ${
                  txInputLevel > 85
                    ? 'bg-[#EF4444]'
                    : pttActive
                    ? 'bg-[#F59E0B]'
                    : 'bg-[#334155]'
                }`}
                style={{ width: `${pttActive ? Math.max(6, txInputLevel) : 0}%` }}
              />
            </div>
          </div>
        </div>

        {typeof window !== 'undefined' &&
          (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) &&
          !(txSource === 'qx18b' && qx18bLocation === 'host-alsa') && (() => {
            const httpsPort = tls?.httpsPort || 8443;
            const portSuffix = httpsPort === 443 ? '' : `:${httpsPort}`;
            const httpsTargetUrl = `https://${window.location.hostname}${portSuffix}${window.location.pathname}${window.location.search}`;
            return (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-[#F59E0B]/40 bg-[#231A0B] px-3.5 py-2.5 text-xs text-[#FDE68A]">
                <div className="flex items-start gap-2 min-w-0">
                  <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#F59E0B]" />
                  <div className="min-w-0">
                    <div className="font-semibold text-[#FEF3C7]">
                      HTTPS Required for Browser Microphone &amp; Workstation USB QX18B
                    </div>
                    <p className="mt-0.5 text-[11px] text-[#FDE68A]/90">
                      Browsers disable <span className="font-mono">navigator.mediaDevices.getUserMedia</span> over plain HTTP.
                      {tls?.active
                        ? ` Your console HTTPS listener is ready on TCP ${httpsPort} — accept the self-signed certificate on first visit (or download & trust it in System Installer).`
                        : ` Enable HTTPS on TCP ${httpsPort} in System Installer (or access via localhost) to use browser microphone PTT.`}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {(tls?.active || tls?.enabled !== false) && (
                    <a
                      href={httpsTargetUrl}
                      className="inline-flex items-center gap-1.5 rounded-md bg-[#D97706] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#B45309] whitespace-nowrap"
                    >
                      <Lock className="h-3.5 w-3.5" />
                      <span>Switch to HTTPS (:{httpsPort})</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                  {onOpenHttpsSettings && (
                    <button
                      type="button"
                      onClick={onOpenHttpsSettings}
                      className="inline-flex items-center gap-1.5 rounded-md border border-[#F59E0B]/50 bg-[#0B0F14] px-2.5 py-1.5 text-xs font-medium text-[#FDE68A] hover:border-[#F59E0B] whitespace-nowrap cursor-pointer"
                    >
                      <span>HTTPS Settings</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

        {pttError && (
          <div
            role="alert"
            className="rounded-md border border-[#DC2626]/40 bg-[#261114] px-3 py-2 text-xs text-[#FCA5A5]"
          >
            {pttError}
          </div>
        )}
      </section>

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
              {effectiveTelemetry?.clipping && (
                <span className="font-semibold text-[#EF4444]">CLIPPING</span>
              )}
              <span className={`font-semibold ${stateTextClass}`}>{stateLabel}</span>
              <span className="text-[#475569]">/</span>
              <span className="text-[#CBD5E1]">
                {effectiveTelemetry?.activeTalkgroup ?? bridge.talkgroupLabel}
              </span>
            </div>
          </div>

          <AudioScopeCanvas telemetry={effectiveTelemetry} />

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
                  checked={
                    bridge.usrpAudioMode
                      ? bridge.usrpAudioMode === 'AUDIO_USE_AGC'
                      : Boolean(bridge.agcEnabled)
                  }
                  onChange={(e) =>
                    onUpdateBridge(bridge.id, {
                      agcEnabled: e.target.checked,
                      usrpAudioMode: e.target.checked ? 'AUDIO_USE_AGC' : 'AUDIO_USE_GAIN',
                    })
                  }
                  className="h-3.5 w-3.5 accent-[#0284C7]"
                />
                <span>USRP AGC</span>
              </label>
            </div>

            <div>
              <div className="flex justify-between text-xs font-mono tabular-nums">
                <span className="text-[#94A3B8]">usrpGain (Digital RX → ASL TX)</span>
                <span className="text-[#EEF2F6]">
                  {localTxGain >= 0 ? `+${localTxGain.toFixed(1)}` : localTxGain.toFixed(1)} dB · {Math.pow(10, localTxGain / 20).toFixed(2)}x
                </span>
              </div>
              <input
                type="range"
                min={-12}
                max={12}
                step={0.5}
                value={localTxGain}
                onChange={(e) => setLocalTxGain(Number(e.target.value))}
                onPointerUp={(e) =>
                  onUpdateBridge(bridge.id, {
                    txAudioGain: Number(e.currentTarget.value),
                    usrpAudioMode: 'AUDIO_USE_GAIN',
                    agcEnabled: false,
                  })
                }
                onKeyUp={(e) =>
                  onUpdateBridge(bridge.id, {
                    txAudioGain: Number(e.currentTarget.value),
                    usrpAudioMode: 'AUDIO_USE_GAIN',
                    agcEnabled: false,
                  })
                }
                className="console-slider mt-1.5 w-full"
                aria-label="usrpGain (Digital RX to Analog/ASL TX) in decibels"
              />
            </div>

            <div>
              <div className="flex justify-between text-xs font-mono tabular-nums">
                <span className="text-[#94A3B8]">tlvGain (ASL RX → Digital TX)</span>
                <span className="text-[#EEF2F6]">
                  {localRxGain >= 0 ? `+${localRxGain.toFixed(1)}` : localRxGain.toFixed(1)} dB · {Math.pow(10, localRxGain / 20).toFixed(2)}x
                </span>
              </div>
              <input
                type="range"
                min={-12}
                max={12}
                step={0.5}
                value={localRxGain}
                onChange={(e) => setLocalRxGain(Number(e.target.value))}
                onPointerUp={(e) =>
                  onUpdateBridge(bridge.id, {
                    rxAudioGain: Number(e.currentTarget.value),
                    tlvAudioMode: 'AUDIO_USE_GAIN',
                  })
                }
                onKeyUp={(e) =>
                  onUpdateBridge(bridge.id, {
                    rxAudioGain: Number(e.currentTarget.value),
                    tlvAudioMode: 'AUDIO_USE_GAIN',
                  })
                }
                className="console-slider mt-1.5 w-full"
                aria-label="tlvGain (Analog/ASL RX to Digital TX) in decibels"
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
  qx18b,
  isLiveHost = false,
  tls,
  selectedBridgeId,
  viewMode,
  onSelectBridge,
  onChangeViewMode,
  onUpdateBridge,
  onOpenHttpsSettings,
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
            const bridgeLabel = getBridgeDisplayName(bridge);
            const isSelected = viewMode === 'single' && bridge.id === activeBridge.id;
            const liveBusy = st && st.state !== 'idle';
            return (
              <button
                key={bridge.id}
                type="button"
                title={`${bridgeLabel} (Analog_Bridge-${slug})`}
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
                <span>{bridgeLabel}</span>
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
          qx18b={qx18b}
          isLiveHost={isLiveHost}
          tls={tls}
          onUpdateBridge={onUpdateBridge}
          onOpenHttpsSettings={onOpenHttpsSettings}
        />
      )}

      {/* Last Heard / Stream Activity Table */}
      <section className="rounded-md border border-[#222B38] bg-[#11161D]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#222B38] px-5 py-3.5">
          <div>
            <h3 className="text-sm font-semibold text-[#EEF2F6]">
              Last Heard Activity
              {viewMode === 'single' ? ` · ${getBridgeDisplayName(activeBridge)}` : ''}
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
