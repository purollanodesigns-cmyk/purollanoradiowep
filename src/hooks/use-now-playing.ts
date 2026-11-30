import { useEffect, useState } from "react";

export const STREAM_URL =
  "https://cloudstream2038.conectarhosting.com/listen/puro_llano_radio13260/radio.mp3";

export const NOW_PLAYING_URL =
  "https://cloudstream2038.conectarhosting.com/api/nowplaying/puro_llano_radio13260";

export interface HistoryItem {
  title: string;
  artist: string | null;
  artwork: string | null;
  playedAt: number;
}

export interface NowPlaying {
  raw: string;
  title: string;
  artist: string | null;
  album: string | null;
  artwork: string | null;
  source: string | null;
  listeners: number | null;
  peakListeners: number | null;
  bitrate: string | null;
  genre: string | null;
  history: HistoryItem[];
  isLive: boolean;
  error: string | null;
  updatedAt: number;
}

const DEFAULT: NowPlaying = {
  raw: "Puro Llano Radio — En vivo",
  title: "Puro Llano Radio",
  artist: "El canto de la sabana",
  album: null,
  artwork: null,
  source: null,
  listeners: null,
  peakListeners: null,
  bitrate: "192",
  genre: "Llaneras",
  history: [],
  isLive: false,
  error: null,
  updatedAt: 0,
};

interface AzuraSong {
  id?: string;
  art?: string | null;
  text?: string | null;
  artist?: string | null;
  title?: string | null;
  album?: string | null;
  genre?: string | null;
  isrc?: string | null;
}

interface AzuraNowPlayingResponse {
  station?: {
    mounts?: Array<{ bitrate?: number; is_default?: boolean }>;
  };
  listeners?: { total?: number; unique?: number; current?: number };
  now_playing?: { played_at?: number; song?: AzuraSong };
  song_history?: Array<{ played_at?: number; song?: AzuraSong }>;
  is_online?: boolean;
}

let cache: NowPlaying = DEFAULT;
const listenersSet = new Set<(n: NowPlaying) => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
let consecutiveErrors = 0;
const artworkCache = new Map<string, string | null>();
interface LookupResult {
  artwork: string | null;
  artist?: string | null;
  title?: string;
  album?: string | null;
  source?: string | null;
  swapped?: boolean;
}

const lookupCache = new Map<string, LookupResult>();

async function safeJson<T = unknown>(url: string, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, { cache: "no-store", signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

function isRealStationArt(url?: string | null): boolean {
  if (!url) return false;
  if (/generic_song|\/art\/0|default/i.test(url)) return false;
  return /-\d+\.(jpe?g|png|webp)$/i.test(url);
}

function cleanText(v: unknown): string {
  return String(v ?? "")
    .replace(/\s+/g, " ")
    .replace(/\.(mp3|m4a|aac|wav|ogg|flac)$/i, "")
    .replace(/^\d{1,3}[\s._-]+/, "")
    .trim();
}

const norm = (x: string) =>
  x.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");

/** Detecta artista y canción a partir de los campos de AzuraCast o del texto crudo. */
function detectSong(song: { artist?: string | null; title?: string | null; text?: string | null }) {
  let artist = cleanText(song.artist);
  let title = cleanText(song.title);
  const text = cleanText(song.text);

  if ((!artist || !title) && text) {
    const parts = text.split(/\s+[-–—|]\s+/);
    if (parts.length >= 2) {
      artist = artist || parts[0].trim();
      title = title && title !== text ? title : parts.slice(1).join(" - ").trim();
    } else {
      title = title || text;
    }
  }

  // Quitar prefijo duplicado "Artista - Canción" dentro de title
  if (artist && title) {
    const artistNorm = norm(artist);
    const titleParts = title.split(/\s+[-–—]\s+/);
    if (titleParts.length >= 2 && norm(titleParts[0]) === artistNorm) {
      title = titleParts.slice(1).join(" - ").trim();
    }
  }

  title = title
    .replace(
      /\s*[([](official|oficial|audio|video|v[íi]deo(\s+oficial)?|letra|lyrics|hd|4k|en\s+vivo|live|cover)[^)\]]*[)\]]/gi,
      "",
    )
    .trim();

  return { artist: artist || null, title: title || DEFAULT.title };
}

/** Formatea texto en minúsculas o mayúsculas como "Título De Canción". */
function titleCase(s: string | null): string | null {
  if (!s) return s;
  if (s !== s.toLowerCase() && s !== s.toUpperCase()) return s;
  const small = new Set(["y", "de", "del", "la", "el", "los", "las", "en", "a", "con", "por", "e"]);
  return s
    .toLowerCase()
    .split(" ")
    .filter(Boolean)
    .map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(" ");
}

/** Heurística: el "artista" parece un título largo y el "título" un nombre propio corto. */
function looksSwapped(artist: string | null, title: string) {
  if (!artist) return false;
  const aw = artist.trim().split(/\s+/).length;
  const tw = title.trim().split(/\s+/).length;
  return tw <= 3 && aw >= tw + 2;
}

/**
 * Consulta el motor multi-fuente (/api/public/song-metadata) que busca en
 * Deezer, iTunes (VE/CO), MusicBrainz + Cover Art Archive, TheAudioDB y YouTube.
 * Si falla el backend, hace fallback directo a iTunes desde el navegador.
 */
async function smartLookup(
  song: AzuraSong,
  detected: { artist: string | null; title: string },
): Promise<LookupResult> {
  const key = `${detected.artist ?? ""}::${detected.title}`.toLowerCase();
  const cached = lookupCache.get(key);
  if (cached) return cached;

  const stationArt = isRealStationArt(song.art) ? song.art ?? null : null;

  try {
    const params = new URLSearchParams();
    if (song.artist) params.set("artist", song.artist);
    if (song.title) params.set("title", song.title);
    if (song.text) params.set("text", song.text);
    if (song.album) params.set("album", song.album);
    if (song.isrc) params.set("isrc", song.isrc);
    if (stationArt) params.set("stationArt", stationArt);

    const res = await safeJson<{
      ok: boolean;
      title?: string;
      artist?: string | null;
      album?: string | null;
      artwork?: string | null;
      source?: string | null;
      swapped?: boolean;
    }>(`/api/public/song-metadata?${params.toString()}`);

    if (res?.ok) {
      const out = {
        artwork: res.artwork ?? stationArt,
        artist: res.artist ?? undefined,
        title: res.title,
        album: res.album ?? null,
        source: res.source ?? null,
        swapped: res.swapped,
      };
      lookupCache.set(key, out);
      artworkCache.set(key, out.artwork);
      return out;
    }
  } catch {
    /* fallback directo a iTunes si el endpoint no responde */
  }

  try {
    const q = encodeURIComponent(`${detected.artist ?? ""} ${detected.title}`.trim());
    const j = await safeJson<{
      results?: Array<{ artistName: string; trackName: string; artworkUrl100?: string }>;
    }>(`https://itunes.apple.com/search?term=${q}&media=music&entity=song&limit=5&country=VE`);
    const hit = j.results?.[0];
    const out = {
      artwork: hit?.artworkUrl100?.replace("100x100bb", "600x600bb") ?? stationArt,
      artist: hit?.artistName,
      title: hit?.trackName,
      album: null,
      source: hit ? "itunes" : stationArt ? "azuracast" : null,
    };
    lookupCache.set(key, out);
    artworkCache.set(key, out.artwork);
    return out;
  } catch {
    return { artwork: stationArt, album: null, source: stationArt ? "azuracast" : null };
  }
}

/** Enlaces de reconocimiento para la canción actual. */
export function recognitionLinks(title: string, artist: string | null) {
  const q = encodeURIComponent(`${title} ${artist ?? ""}`.trim());
  return {
    shazam: `https://www.shazam.com/search?q=${q}`,
    spotify: `https://open.spotify.com/search/${q}`,
    youtube: `https://www.youtube.com/results?search_query=${q}`,
  };
}

const JINGLE = /^(sello|cu[ñn]a|id\b|promo|jingle|puro llano radio)/i;

async function fetchOnce() {
  const next: NowPlaying = { ...cache };
  let hadError = false;

  try {
    const data = await safeJson<AzuraNowPlayingResponse>(NOW_PLAYING_URL);
    const song = data?.now_playing?.song ?? {};
    const raw = cleanText(song.text || `${song.artist ?? ""} - ${song.title ?? ""}`) || DEFAULT.raw;
    const isFiller = !cleanText(song.text || song.title) || JINGLE.test(raw);
    const songChanged = !isFiller && raw !== cache.raw;
    const detected = detectSong(song);

    if (!isFiller) next.raw = raw;
    next.isLive = Boolean(data?.is_online ?? true);

    const mount =
      data?.station?.mounts?.find((m) => m.is_default) ?? data?.station?.mounts?.[0];
    if (mount?.bitrate) next.bitrate = String(mount.bitrate);
    if (song.genre) next.genre = cleanText(song.genre) || next.genre;

    const totalListeners = data?.listeners?.total ?? data?.listeners?.current;
    if (typeof totalListeners === "number") {
      next.listeners = totalListeners;
      next.peakListeners = Math.max(next.peakListeners ?? 0, totalListeners);
    }

    if (songChanged || (!cache.updatedAt && !isFiller)) {
      const stationArt = isRealStationArt(song.art) ? song.art ?? null : null;
      next.title = titleCase(detected.title) ?? detected.title;
      next.artist = titleCase(detected.artist);
      next.artwork = stationArt;
      next.album = cleanText(song.album) || null;
      next.source = stationArt ? "azuracast" : null;

      // Notificar de inmediato lo detectado y luego enriquecer estilo Shazam
      cache = { ...next, updatedAt: Date.now() };
      listenersSet.forEach((cb) => cb(cache));

      const found = await smartLookup(song, detected);
      const swap = found.swapped ?? looksSwapped(detected.artist, detected.title);
      const t = swap && detected.artist ? detected.artist : detected.title;
      const a = swap ? detected.title : detected.artist;
      next.title = found.title ?? titleCase(t) ?? t;
      next.artist = found.artist !== undefined ? found.artist : titleCase(a);
      next.artwork = found.artwork ?? stationArt;
      next.album = found.album ?? next.album;
      next.source = found.source ?? next.source;
    }

    const items = data?.song_history ?? [];
    next.history = items
      .filter((h) => h.song?.text && !JINGLE.test(h.song.text.trim()))
      .slice(0, 10)
      .map((h) => {
        const hs = h.song ?? {};
        const d0 = detectSong(hs);
        const sw = looksSwapped(d0.artist, d0.title);
        const key0 = `${d0.artist ?? ""}::${d0.title}`.toLowerCase();
        const cachedMeta = lookupCache.get(key0);
        const dTitle =
          cachedMeta?.title ??
          titleCase(sw && d0.artist ? d0.artist : d0.title) ??
          d0.title;
        const dArtist =
          cachedMeta?.artist !== undefined
            ? cachedMeta.artist
            : titleCase(sw ? d0.title : d0.artist);
        const key = `${dArtist ?? ""}::${dTitle}`.toLowerCase();
        const stationHistArt = isRealStationArt(hs.art) ? hs.art ?? null : null;

        return {
          title: dTitle,
          artist: dArtist,
          artwork:
            artworkCache.get(key0) ??
            artworkCache.get(key) ??
            stationHistArt ??
            null,
          playedAt: (h.played_at ?? Math.floor(Date.now() / 1000)) * 1000,
        };
      });
  } catch {
    hadError = true;
  }

  if (hadError) {
    consecutiveErrors += 1;
    next.error = consecutiveErrors >= 3 ? "Sin conexión con el servidor de metadatos" : null;
  } else {
    consecutiveErrors = 0;
    next.error = null;
  }

  next.updatedAt = Date.now();
  cache = next;
  listenersSet.forEach((cb) => cb(cache));
}

function scheduleNext() {
  if (timer) clearTimeout(timer);
  // Exponential backoff on errors: 15s → 30s → 60s (max)
  const delay = Math.min(15000 * Math.pow(2, consecutiveErrors), 60000);
  timer = setTimeout(async () => {
    await fetchOnce();
    scheduleNext();
  }, delay);
}

function startPolling() {
  if (timer) return;
  fetchOnce().finally(scheduleNext);
}

function stopPolling() {
  if (!timer) return;
  clearTimeout(timer);
  timer = null;
}

export function useNowPlaying(): NowPlaying {
  const [state, setState] = useState<NowPlaying>(cache);

  useEffect(() => {
    listenersSet.add(setState);
    startPolling();
    setState(cache);
    // Pause polling when tab hidden to save resources
    const onVis = () => {
      if (document.hidden) stopPolling();
      else startPolling();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      listenersSet.delete(setState);
      document.removeEventListener("visibilitychange", onVis);
      if (listenersSet.size === 0) stopPolling();
    };
  }, []);

  return state;
}
