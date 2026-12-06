// Shared browser Web Audio capture (8 kHz s16le PCM for USRP TX) and boosted RX playback helpers.
// Designed so AudioContext is always created synchronously inside the user gesture before getUserMedia,
// uses AudioWorkletNode (with ScriptProcessorNode fallback holding an explicit ref to the silent sink),
// and applies clean soft-limiting + gain staging for both RX monitoring and TX microphone capture.

export interface PlaybackChain {
  gainNode: GainNode;
  compressor: DynamicsCompressorNode;
}

export function createBoostedPlaybackChain(
  ctx: AudioContext,
  initialVolume: number
): PlaybackChain {
  const gainNode = ctx.createGain();
  gainNode.gain.value = initialVolume;

  // Gentle broadcast dynamics limiter so boosting quiet 8kHz AMBE/IMBE audio up to 400% stays clear without clipping
  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -12;
  compressor.knee.value = 18;
  compressor.ratio.value = 4;
  compressor.attack.value = 0.005;
  compressor.release.value = 0.12;

  gainNode.connect(compressor);
  compressor.connect(ctx.destination);
  return { gainNode, compressor };
}

export interface BrowserMicCaptureHandle {
  stop: () => void;
  getStats: () => { chunks: number; samples: number; maxRms: number; mode: 'worklet' | 'script' };
}

export interface StartBrowserMicCaptureOptions {
  /** AudioContext created synchronously inside the PTT user gesture BEFORE awaiting getUserMedia */
  ctx: AudioContext;
  deviceId?: string;
  getGain: () => number;
  isActive: () => boolean;
  onPcmFrame: (pcm16: Int16Array, rms: number) => void;
  onMicListRefresh?: () => void;
}

const WORKLET_PROCESSOR_SOURCE = `
class UsrpMicCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input.length > 0 && input[0] && input[0].length > 0) {
      // Copy mono Float32 channel so the underlying audio buffer can be safely reused
      const ch0 = input[0];
      const copy = new Float32Array(ch0.length);
      copy.set(ch0);
      this.port.postMessage(copy, [copy.buffer]);
    }
    return true;
  }
}
registerProcessor('usrp-mic-capture-processor', UsrpMicCaptureProcessor);
`;

async function openMicStreamWithFallback(deviceId?: string): Promise<MediaStream> {
  // RX monitor audio is already muted during PTT, so disable WebRTC echoCancellation
  // which otherwise blanks out the first 300-800ms of PTT speech and crushes mic levels.
  const baseConstraints: MediaTrackConstraints = {
    channelCount: 1,
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: true,
  };

  if (deviceId) {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: { ...baseConstraints, deviceId: { exact: deviceId } },
      });
    } catch {
      try {
        return await navigator.mediaDevices.getUserMedia({
          audio: { ...baseConstraints, deviceId: { ideal: deviceId } },
        });
      } catch {
        // Fall through to system default mic
      }
    }
  }

  try {
    return await navigator.mediaDevices.getUserMedia({ audio: baseConstraints });
  } catch {
    return await navigator.mediaDevices.getUserMedia({ audio: true });
  }
}

export function createGestureAudioContext(): AudioContext {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {});
  }
  return ctx;
}

export async function startBrowserMicCapture(
  opts: StartBrowserMicCaptureOptions
): Promise<BrowserMicCaptureHandle | null> {
  const { ctx, deviceId, getGain, isActive, onPcmFrame, onMicListRefresh } = opts;

  const stream = await openMicStreamWithFallback(deviceId);
  if (!isActive()) {
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }

  // Ensure every audio track is enabled
  for (const track of stream.getAudioTracks()) {
    track.enabled = true;
  }

  if (onMicListRefresh) {
    onMicListRefresh();
  }

  if (ctx.state === 'suspended') {
    await ctx.resume().catch(() => {});
  }
  if (!isActive()) {
    stream.getTracks().forEach((t) => t.stop());
    return null;
  }

  const srcNode = ctx.createMediaStreamSource(stream);
  const targetRate = 8000;
  const ratio = ctx.sampleRate / targetRate;
  let phase = 0;

  let capturedChunks = 0;
  let capturedSamples = 0;
  let maxRms = 0;
  let mode: 'worklet' | 'script' = 'script';

  const processFloatChunk = (input: Float32Array) => {
    if (!isActive() || input.length === 0) return;

    const gain = Math.max(0.1, Math.min(8.0, getGain()));
    const outSamples: number[] = [];
    let sumSq = 0;

    // Fractional-phase boxcar/linear resampler to 8 kHz with smooth tanh soft limiter
    let pos = phase;
    while (pos < input.length) {
      const start = Math.floor(pos);
      const end = Math.min(input.length, Math.max(start + 1, Math.floor(pos + ratio)));
      let acc = 0;
      for (let j = start; j < end; j++) {
        acc += input[j];
      }
      const raw = (acc / (end - start)) * gain;
      // Soft-clip peaks smoothly instead of hard distortion when boosting quiet PC mics
      const shaped = Math.abs(raw) > 0.75 ? Math.tanh(raw) : raw;
      const clamped = Math.max(-1, Math.min(1, shaped));
      sumSq += clamped * clamped;
      outSamples.push(clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767));
      pos += ratio;
    }
    phase = pos - input.length;

    if (outSamples.length === 0) return;
    const pcm16 = Int16Array.from(outSamples);
    const rms = Math.sqrt(sumSq / pcm16.length);
    capturedChunks += 1;
    capturedSamples += pcm16.length;
    if (rms > maxRms) maxRms = rms;
    onPcmFrame(pcm16, rms);
  };

  let workletNode: AudioWorkletNode | null = null;
  let workletUrl: string | null = null;
  let scriptNode: ScriptProcessorNode | null = null;
  let silentSink: GainNode | null = null;

  // Prefer AudioWorkletNode (modern, non-deprecated, never starved by silent destination sinks)
  if (typeof AudioWorkletNode !== 'undefined' && ctx.audioWorklet) {
    try {
      const blob = new Blob([WORKLET_PROCESSOR_SOURCE], { type: 'application/javascript' });
      workletUrl = URL.createObjectURL(blob);
      await ctx.audioWorklet.addModule(workletUrl);
      if (!isActive()) {
        URL.revokeObjectURL(workletUrl);
        stream.getTracks().forEach((t) => t.stop());
        return null;
      }
      workletNode = new AudioWorkletNode(ctx, 'usrp-mic-capture-processor', {
        numberOfInputs: 1,
        numberOfOutputs: 1,
        outputChannelCount: [1],
      });
      workletNode.port.onmessage = (event: MessageEvent<Float32Array>) => {
        if (event.data && event.data.length > 0) {
          processFloatChunk(event.data);
        }
      };
      // Connect through a retained zero-gain sink so all browsers keep the AudioWorklet graph active
      silentSink = ctx.createGain();
      silentSink.gain.value = 0;
      srcNode.connect(workletNode);
      workletNode.connect(silentSink);
      silentSink.connect(ctx.destination);
      mode = 'worklet';
    } catch {
      if (workletUrl) {
        URL.revokeObjectURL(workletUrl);
        workletUrl = null;
      }
      workletNode = null;
    }
  }

  // Fallback to ScriptProcessorNode with explicit retained silentSink reference
  if (!workletNode) {
    scriptNode = ctx.createScriptProcessor(2048, 1, 1);
    scriptNode.onaudioprocess = (ev) => {
      const input = ev.inputBuffer.getChannelData(0);
      // Explicitly zero output buffer so no local mic echo leaks to speakers
      const output = ev.outputBuffer.getChannelData(0);
      output.fill(0);
      processFloatChunk(input);
    };
    silentSink = ctx.createGain();
    silentSink.gain.value = 0;
    srcNode.connect(scriptNode);
    scriptNode.connect(silentSink);
    silentSink.connect(ctx.destination);
    mode = 'script';
  }

  const stop = () => {
    if (workletNode) {
      try {
        workletNode.port.onmessage = null;
        workletNode.disconnect();
      } catch {
        // Ignore
      }
      workletNode = null;
    }
    if (workletUrl) {
      URL.revokeObjectURL(workletUrl);
      workletUrl = null;
    }
    if (scriptNode) {
      try {
        scriptNode.onaudioprocess = null;
        scriptNode.disconnect();
      } catch {
        // Ignore
      }
      scriptNode = null;
    }
    if (silentSink) {
      try {
        silentSink.disconnect();
      } catch {
        // Ignore
      }
      silentSink = null;
    }
    try {
      srcNode.disconnect();
    } catch {
      // Ignore
    }
    stream.getTracks().forEach((t) => t.stop());
  };

  return {
    stop,
    getStats: () => ({
      chunks: capturedChunks,
      samples: capturedSamples,
      maxRms,
      mode,
    }),
  };
}
