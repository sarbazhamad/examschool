// Lightweight Web Audio API synthesizer for exam countdown warning alarms & ticks

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!sharedAudioCtx || sharedAudioCtx.state === 'closed') {
    sharedAudioCtx = new Ctor();
  }
  return sharedAudioCtx;
}

export function unlockAudioContext(): void {
  try {
    const ctx = getAudioContext();
    if (ctx && ctx.state === 'suspended') {
      void ctx.resume();
    }
  } catch {
    // ignore autoplay restriction errors
  }
}

export function playFiveMinuteChime(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const now = ctx.currentTime;
    // Two-measure clear 3-tone chime (D5 -> F#5 -> A5, repeated once)
    const sequence = [
      { freq: 587.33, offset: 0.0, duration: 0.22 },
      { freq: 739.99, offset: 0.16, duration: 0.22 },
      { freq: 880.0, offset: 0.32, duration: 0.34 },
      { freq: 587.33, offset: 0.78, duration: 0.22 },
      { freq: 739.99, offset: 0.94, duration: 0.22 },
      { freq: 880.0, offset: 1.1, duration: 0.42 },
    ];

    for (const note of sequence) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(note.freq, now + note.offset);

      gain.gain.setValueAtTime(0.001, now + note.offset);
      gain.gain.exponentialRampToValueAtTime(0.11, now + note.offset + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, now + note.offset + note.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.offset);
      osc.stop(now + note.offset + note.duration + 0.02);
    }
  } catch {
    // ignore audio synthesis failures
  }
}

export function playCriticalOneMinuteAlarm(): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const now = ctx.currentTime;
    // Crisp high-attention double chime (A5 -> C6 repeated 3 times)
    const sequence = [
      { freq: 880.0, offset: 0.0, duration: 0.16 },
      { freq: 1046.5, offset: 0.14, duration: 0.24 },
      { freq: 880.0, offset: 0.46, duration: 0.16 },
      { freq: 1046.5, offset: 0.6, duration: 0.24 },
      { freq: 880.0, offset: 0.92, duration: 0.16 },
      { freq: 1046.5, offset: 1.06, duration: 0.34 },
    ];

    for (const note of sequence) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(note.freq, now + note.offset);

      gain.gain.setValueAtTime(0.001, now + note.offset);
      gain.gain.exponentialRampToValueAtTime(0.12, now + note.offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + note.offset + note.duration);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + note.offset);
      osc.stop(now + note.offset + note.duration + 0.02);
    }
  } catch {
    // ignore audio synthesis failures
  }
}

export function playSubtleTick(urgent = false): void {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'triangle';
    osc.frequency.setValueAtTime(urgent ? 1240 : 980, now);

    const peak = urgent ? 0.045 : 0.024;
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.036);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.04);
  } catch {
    // ignore audio synthesis failures
  }
}
