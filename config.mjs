export function publicConfig(env) {
  return { spotifyClientId: env.SPOTIFY_CLIENT_ID?.trim() ?? "" };
}
