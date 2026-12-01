const SPEECH_TIMEOUT_MS = 15000;

export function voices() {
  return speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en"));
}

export function speak(text, { voiceName, rate = 1.05 } = {}) {
  return new Promise((resolve) => {
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = voices().find((v) => v.name === voiceName);
    if (voice) utterance.voice = voice;
    utterance.rate = rate;
    const timer = setTimeout(() => {
      speechSynthesis.cancel();
      resolve();
    }, SPEECH_TIMEOUT_MS);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    utterance.onend = done;
    utterance.onerror = done;
    speechSynthesis.speak(utterance);
  });
}

let currentClip = null;

export function playRecorded(url) {
  return new Promise((resolve, reject) => {
    const clip = new Audio(url);
    currentClip = clip;
    const timer = setTimeout(() => done(), SPEECH_TIMEOUT_MS);
    const done = () => {
      clearTimeout(timer);
      if (currentClip === clip) currentClip = null;
      resolve();
    };
    clip.onended = done;
    clip.onpause = done;
    clip.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`Couldn't play ${url}`));
    };
    clip.play().catch((err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

export function stopSpeaking() {
  speechSynthesis.cancel();
  currentClip?.pause();
}

export function spotifyTransport(player, deviceId, playUris) {
  let volume = 0.8;
  return {
    kind: "spotify",
    async start(ride) {
      await player.activateElement?.();
      await playUris(
        deviceId,
        ride.tracks.map((t) => t.uri),
      );
    },
    pause: () => player.pause(),
    resume: () => player.resume(),
    next: () => player.nextTrack(),
    async state() {
      const s = await player.getCurrentState();
      if (!s) return null;
      const current = s.track_window.current_track;
      return {
        uris: [current?.uri, current?.linked_from?.uri],
        positionMs: s.position,
        paused: s.paused,
      };
    },
    setVolume: (v) => player.setVolume(v),
    get volume() {
      return volume;
    },
    set volume(v) {
      volume = v;
    },
    stop: () => player.pause(),
  };
}

export function demoTransport({ speed = 1 } = {}) {
  let ride = null;
  let ctx = null;
  let gain = null;
  let index = 0;
  let positionMs = 0;
  let paused = true;
  let lastTick = 0;
  let clock = null;
  let nextBeatAt = 0;
  let volume = 0.8;

  function bpm() {
    const t = ride?.tracks[index];
    return t ? (t.cadence[0] + t.cadence[1]) / 2 : 90;
  }

  function scheduleBeats() {
    const horizon = ctx.currentTime + 0.2;
    while (nextBeatAt < horizon) {
      const osc = ctx.createOscillator();
      const env = ctx.createGain();
      osc.frequency.setValueAtTime(140, nextBeatAt);
      osc.frequency.exponentialRampToValueAtTime(40, nextBeatAt + 0.12);
      env.gain.setValueAtTime(0.9, nextBeatAt);
      env.gain.exponentialRampToValueAtTime(0.001, nextBeatAt + 0.15);
      osc.connect(env).connect(gain);
      osc.start(nextBeatAt);
      osc.stop(nextBeatAt + 0.16);
      nextBeatAt += 60 / bpm();
    }
  }

  function tick() {
    const now = performance.now();
    if (!paused) {
      positionMs += (now - lastTick) * speed;
      const track = ride.tracks[index];
      if (positionMs >= track.durationMs) {
        index += 1;
        positionMs = 0;
        if (index >= ride.tracks.length) {
          index = ride.tracks.length - 1;
          positionMs = track.durationMs;
          paused = true;
        }
      }
      scheduleBeats();
    }
    lastTick = now;
  }

  return {
    kind: "demo",
    async start(r) {
      ride = r;
      index = 0;
      positionMs = 0;
      ctx ??= new AudioContext();
      await ctx.resume();
      gain ??= ctx.createGain();
      gain.connect(ctx.destination);
      gain.gain.value = volume * 0.5;
      nextBeatAt = ctx.currentTime + 0.05;
      paused = false;
      lastTick = performance.now();
      clearInterval(clock);
      clock = setInterval(tick, 50);
    },
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
      lastTick = performance.now();
      nextBeatAt = ctx.currentTime + 0.05;
    },
    next() {
      index = Math.min(index + 1, ride.tracks.length - 1);
      positionMs = 0;
    },
    async state() {
      if (!ride) return null;
      return { uris: [ride.tracks[index].uri], positionMs, paused };
    },
    async setVolume(v) {
      gain?.gain.setTargetAtTime(v * 0.5, ctx.currentTime, 0.08);
    },
    get volume() {
      return volume;
    },
    set volume(v) {
      volume = v;
    },
    stop() {
      paused = true;
      clearInterval(clock);
    },
  };
}

export const DEMO_TRACKS = [
  { uri: "demo:1", name: "Open Road", artist: "Demo", durationMs: 75_000 },
  { uri: "demo:2", name: "Switchback", artist: "Demo", durationMs: 90_000 },
  { uri: "demo:3", name: "Low Gear", artist: "Demo", durationMs: 60_000 },
  { uri: "demo:4", name: "Red Line", artist: "Demo", durationMs: 120_000 },
  { uri: "demo:5", name: "Summit", artist: "Demo", durationMs: 90_000 },
  { uri: "demo:6", name: "Glide Home", artist: "Demo", durationMs: 75_000 },
];
