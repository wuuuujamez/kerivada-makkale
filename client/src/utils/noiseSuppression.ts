import { loadRnnoise, RnnoiseWorkletNode } from '@sapphi-red/web-noise-suppressor';
import rnnoiseWorkletUrl from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url';
import rnnoiseWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url';
import rnnoiseSimdWasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url';

let cachedWasmPromise: Promise<ArrayBuffer> | null = null;

function getRnnoiseWasm(): Promise<ArrayBuffer> {
  if (!cachedWasmPromise) {
    cachedWasmPromise = loadRnnoise({
      url: rnnoiseWasmUrl,
      simdUrl: rnnoiseSimdWasmUrl,
    });
  }
  return cachedWasmPromise;
}

export interface NoiseSuppressionPipeline {
  processedStream: MediaStream;
  setEnabled: (enabled: boolean) => void;
  setMuted: (muted: boolean) => void;
  resume: () => void;
  destroy: () => void;
  isAiActive: boolean;
}

export async function createNoiseSuppressionPipeline(
  rawStream: MediaStream,
  initiallyEnabled = true
): Promise<NoiseSuppressionPipeline> {
  const rawAudioTracks = rawStream.getAudioTracks();
  if (rawAudioTracks.length === 0) {
    return {
      processedStream: rawStream,
      setEnabled: () => {},
      setMuted: () => {},
      resume: () => {},
      destroy: () => {},
      isAiActive: false,
    };
  }

  const isMobileDevice =
    typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
  if (isMobileDevice || !AudioCtx || !AudioWorkletNode) {
    return {
      processedStream: rawStream,
      setEnabled: () => {},
      setMuted: (muted) => {
        rawAudioTracks.forEach((t) => {
          t.enabled = !muted;
        });
      },
      resume: () => {},
      destroy: () => {},
      isAiActive: false,
    };
  }

  let ctx: AudioContext | null = null;
  let rnnoiseNode: RnnoiseWorkletNode | null = null;

  try {
    ctx = new AudioCtx({ sampleRate: 48000 });
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const [wasmBinary] = await Promise.all([
      getRnnoiseWasm(),
      ctx.audioWorklet.addModule(rnnoiseWorkletUrl),
    ]);

    const source = ctx.createMediaStreamSource(new MediaStream(rawAudioTracks));
    const destination = ctx.createMediaStreamDestination();

    rnnoiseNode = new RnnoiseWorkletNode(ctx, {
      maxChannels: 1,
      wasmBinary,
    });

    const denoisedGain = ctx.createGain();
    const bypassGain = ctx.createGain();

    denoisedGain.gain.value = initiallyEnabled ? 1 : 0;
    bypassGain.gain.value = initiallyEnabled ? 0 : 1;

    source.connect(rnnoiseNode);
    rnnoiseNode.connect(denoisedGain);
    denoisedGain.connect(destination);

    source.connect(bypassGain);
    bypassGain.connect(destination);

    const processedTracks = [
      ...destination.stream.getAudioTracks(),
      ...rawStream.getVideoTracks(),
    ];
    const processedStream = new MediaStream(processedTracks);

    const handleVisibilityOrState = () => {
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    };
    ctx.addEventListener('statechange', handleVisibilityOrState);
    document.addEventListener('visibilitychange', handleVisibilityOrState);

    return {
      processedStream,
      isAiActive: true,
      setEnabled: (enabled: boolean) => {
        if (!ctx) return;
        const now = ctx.currentTime;
        denoisedGain.gain.setTargetAtTime(enabled ? 1 : 0, now, 0.015);
        bypassGain.gain.setTargetAtTime(enabled ? 0 : 1, now, 0.015);
      },
      setMuted: (muted: boolean) => {
        rawAudioTracks.forEach((t) => {
          t.enabled = !muted;
        });
        destination.stream.getAudioTracks().forEach((t) => {
          t.enabled = !muted;
        });
      },
      resume: handleVisibilityOrState,
      destroy: () => {
        document.removeEventListener('visibilitychange', handleVisibilityOrState);
        try {
          ctx?.removeEventListener('statechange', handleVisibilityOrState);
        } catch {}
        try {
          rnnoiseNode?.destroy();
        } catch {}
        try {
          source.disconnect();
          denoisedGain.disconnect();
          bypassGain.disconnect();
        } catch {}
        ctx?.close().catch(() => {});
      },
    };
  } catch {
    try {
      rnnoiseNode?.destroy();
    } catch {}
    ctx?.close().catch(() => {});

    return {
      processedStream: rawStream,
      isAiActive: false,
      setEnabled: () => {},
      setMuted: (muted) => {
        rawAudioTracks.forEach((t) => {
          t.enabled = !muted;
        });
      },
      resume: () => {},
      destroy: () => {},
    };
  }
}
