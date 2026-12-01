const AUTH_URL = "https://accounts.spotify.com/authorize";
const TOKEN_URL = "https://accounts.spotify.com/api/token";
const API = "https://api.spotify.com/v1";
const SCOPES = [
  "streaming",
  "user-read-email",
  "user-read-private",
  "user-read-playback-state",
  "user-modify-playback-state",
  "playlist-read-private",
  "playlist-read-collaborative",
  "user-library-read",
  "playlist-modify-private",
  "playlist-modify-public",
].join(" ");

const store = {
  get: (k) => {
    try {
      return localStorage.getItem(k);
    } catch {
      return null;
    }
  },
  set: (k, v) => {
    try {
      localStorage.setItem(k, v);
    } catch {
      /* storage unavailable */
    }
  },
  del: (k) => {
    try {
      localStorage.removeItem(k);
    } catch {
      /* storage unavailable */
    }
  },
};

export function redirectUri() {
  return `${location.origin}/callback`;
}

export function clientId() {
  return store.get("spotify_client_id") ?? "";
}

export function setClientId(id) {
  store.set("spotify_client_id", id.trim());
}

function randomString(len) {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  return Array.from(bytes, (b) => "abcdefghijklmnopqrstuvwxyz0123456789"[b % 36]).join("");
}

async function challengeFor(verifier) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

export async function login() {
  const verifier = randomString(64);
  store.set("spotify_verifier", verifier);
  const params = new URLSearchParams({
    client_id: clientId(),
    response_type: "code",
    redirect_uri: redirectUri(),
    scope: SCOPES,
    code_challenge_method: "S256",
    code_challenge: await challengeFor(verifier),
  });
  location.href = `${AUTH_URL}?${params}`;
}

export function logout() {
  ["spotify_token", "spotify_refresh", "spotify_expires", "spotify_scope"].forEach(store.del);
}

export function missingScopes() {
  const granted = new Set((store.get("spotify_scope") ?? "").split(" "));
  return SCOPES.split(" ").filter((s) => !granted.has(s));
}

function saveToken(data) {
  store.set("spotify_token", data.access_token);
  if (data.scope) store.set("spotify_scope", data.scope);
  if (data.refresh_token) store.set("spotify_refresh", data.refresh_token);
  store.set("spotify_expires", String(Date.now() + data.expires_in * 1000 - 60_000));
}

async function tokenRequest(body) {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: clientId(), ...body }),
  });
  if (!res.ok) throw new Error(`Spotify token request failed (${res.status})`);
  saveToken(await res.json());
}

export async function handleRedirect() {
  const params = new URLSearchParams(location.search);
  const code = params.get("code");
  const error = params.get("error");
  if (!code && !error) return;
  history.replaceState(null, "", "/");
  if (error) throw new Error(`Spotify login failed: ${error}`);
  await tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri(),
    code_verifier: store.get("spotify_verifier") ?? "",
  });
}

export function isLoggedIn() {
  return Boolean(store.get("spotify_refresh") || store.get("spotify_token"));
}

export async function accessToken() {
  const expires = Number(store.get("spotify_expires") ?? 0);
  if (Date.now() < expires) return store.get("spotify_token");
  const refresh = store.get("spotify_refresh");
  if (!refresh) throw new Error("Not connected to Spotify");
  await tokenRequest({ grant_type: "refresh_token", refresh_token: refresh });
  return store.get("spotify_token");
}

async function api(path, init = {}) {
  const token = await accessToken();
  const res = await fetch(path.startsWith("http") ? path : `${API}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init.headers },
  });
  if (res.status === 204) return null;
  if (!res.ok) {
    const detail = await res.text();
    throw new Error(`Spotify ${res.status} on ${path}: ${detail.slice(0, 200)}`);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function allPages(path) {
  const items = [];
  let next = path;
  while (next) {
    const page = await api(next);
    items.push(...page.items);
    next = page.next;
  }
  return items;
}

export async function me() {
  return api("/me");
}

export async function myPlaylists(userId) {
  const lists = await allPages("/me/playlists?limit=50");
  return lists
    .filter((p) => p && (p.owner?.id === userId || p.collaborative))
    .map((p) => ({ id: p.id, name: p.name, count: p.items?.total ?? p.tracks?.total ?? 0 }));
}

export function toTrack(t) {
  if (!t || t.type !== "track" || !t.uri || t.is_local) return null;
  return {
    uri: t.uri,
    name: t.name,
    artist: t.artists.map((a) => a.name).join(", "),
    album: t.album?.name ?? "",
    year: Number(t.album?.release_date?.slice(0, 4)) || null,
    durationMs: t.duration_ms,
  };
}

export async function playlistTracks(playlistId) {
  const rows = await allPages(`/playlists/${playlistId}/items?limit=50`);
  return rows.map((row) => toTrack(row.item ?? row.track)).filter(Boolean);
}

export async function savedTracks() {
  const rows = await allPages("/me/tracks?limit=50");
  return rows.map((row) => toTrack(row.track)).filter(Boolean);
}

export function mergeLibrary(sources) {
  const byUri = new Map();
  for (const { source, tracks } of sources) {
    for (const t of tracks) {
      const existing = byUri.get(t.uri);
      if (existing) {
        if (!existing.sources.includes(source)) existing.sources.push(source);
      } else {
        byUri.set(t.uri, { ...t, sources: [source] });
      }
    }
  }
  return [...byUri.values()];
}

export async function exportLibrary(userId, onProgress = () => {}) {
  onProgress("Reading Liked Songs…");
  const sources = [{ source: "Liked Songs", tracks: await savedTracks() }];
  const lists = await myPlaylists(userId);
  for (const [i, p] of lists.entries()) {
    onProgress(`Reading playlist ${i + 1} of ${lists.length}: ${p.name}`);
    sources.push({ source: p.name, tracks: await playlistTracks(p.id) });
  }
  return {
    exportedAt: new Date().toISOString(),
    playlists: lists.map((p) => p.name),
    tracks: mergeLibrary(sources),
  };
}

export async function createPlaylist({ name, description, uris }) {
  const playlist = await api("/me/playlists", {
    method: "POST",
    body: JSON.stringify({ name, description, public: false }),
  });
  for (let i = 0; i < uris.length; i += 100) {
    await api(`/playlists/${playlist.id}/items`, {
      method: "POST",
      body: JSON.stringify({ uris: uris.slice(i, i + 100) }),
    });
  }
  return playlist.external_urls?.spotify ?? null;
}

function loadSdk() {
  if (window.Spotify) return Promise.resolve();
  return new Promise((resolve, reject) => {
    window.onSpotifyWebPlaybackSDKReady = resolve;
    const script = document.createElement("script");
    script.src = "https://sdk.scdn.co/spotify-player.js";
    script.onerror = () => reject(new Error("Could not load the Spotify Web Playback SDK"));
    document.head.appendChild(script);
  });
}

export async function createPlayer({ onError }) {
  await loadSdk();
  const player = new window.Spotify.Player({
    name: "Spin Coach",
    getOAuthToken: (cb) => accessToken().then(cb, onError),
    volume: 0.8,
  });
  ["initialization_error", "authentication_error", "account_error", "playback_error"].forEach((evt) =>
    player.addListener(evt, ({ message }) => onError(new Error(`${evt}: ${message}`))),
  );
  const deviceId = await new Promise((resolve, reject) => {
    player.addListener("ready", ({ device_id }) => resolve(device_id));
    player.connect().then((ok) => ok || reject(new Error("Spotify player failed to connect")));
  });
  return { player, deviceId };
}

export async function playUris(deviceId, uris) {
  await api(`/me/player/play?device_id=${encodeURIComponent(deviceId)}`, {
    method: "PUT",
    body: JSON.stringify({ uris }),
  });
}
