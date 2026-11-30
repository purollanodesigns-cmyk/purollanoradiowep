/**
 * Motor de resolución de metadatos estilo Shazam.
 * Consulta en paralelo y cascada múltiples fuentes públicas (Deezer, iTunes/Apple Music,
 * MusicBrainz + Cover Art Archive, TheAudioDB y YouTube) probando orden normal e invertido
 * (Artista - Canción / Canción - Artista) para corregir nombres y obtener carátula HD.
 */

export interface SongQueryInput {
  artist?: string | null;
  title?: string | null;
  text?: string | null;
  album?: string | null;
  isrc?: string | null;
  stationArt?: string | null;
}

export interface ResolvedSongMetadata {
  title: string;
  artist: string | null;
  album: string | null;
  artwork: string | null;
  artistImage: string | null;
  source: string;
  confidence: number;
  swapped: boolean;
  links: {
    deezer?: string;
    itunes?: string;
    youtube?: string;
  };
}

interface Candidate {
  title: string;
  artist: string;
  album: string | null;
  artwork: string | null;
  artistImage: string | null;
  source: string;
  score: number;
  swapped: boolean;
  link?: string;
}

const CACHE_MAX = 500;
const metadataCache = new Map<string, { data: ResolvedSongMetadata; ts: number }>();
const CACHE_TTL_MS = 1000 * 60 * 60 * 6; // 6 horas

export function isRealStationArt(url?: string | null): boolean {
  if (!url) return false;
  if (/generic_song|\/art\/0|default/i.test(url)) return false;
  // AzuraCast solo devuelve carátula incrustada real cuando la URL termina en -<timestamp>.<ext>
  return /-\d+\.(jpe?g|png|webp)$/i.test(url);
}

export function cleanText(v: unknown): string {
  return String(v ?? "")
    .replace(/\s+/g, " ")
    .replace(/\.(mp3|m4a|aac|wav|ogg|flac)$/i, "")
    .replace(/^\d{1,3}[\s._-]+/, "")
    .trim();
}

export function stripNoiseTags(s: string): string {
  return s
    .replace(
      /\s*[([](official|oficial|audio|video|v[íi]deo(\s+oficial)?|letra|lyrics|hd|4k|en\s+vivo|live|cover)[^)\]]*[)\]]/gi,
      "",
    )
    .replace(/\s+/g, " ")
    .trim();
}

export function norm(x: string): string {
  return x
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

export function titleCase(s: string | null): string | null {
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

/** Limpia y separa artista y título incluso cuando el servidor duplica el artista dentro del título. */
export function parseSongFields(input: SongQueryInput): { artist: string | null; title: string } {
  let artist = cleanText(input.artist);
  let title = cleanText(input.title);
  const text = cleanText(input.text);

  if ((!artist || !title) && text) {
    const parts = text.split(/\s+[-–—|]\s+/);
    if (parts.length >= 2) {
      artist = artist || parts[0].trim();
      title = title && title !== text ? title : parts.slice(1).join(" - ").trim();
    } else {
      title = title || text;
    }
  }

  // Si el título viene como "Artista - Canción", quitar el prefijo duplicado del artista
  if (artist && title) {
    const artistNorm = norm(artist);
    const titleParts = title.split(/\s+[-–—]\s+/);
    if (titleParts.length >= 2 && norm(titleParts[0]) === artistNorm) {
      title = titleParts.slice(1).join(" - ").trim();
    }
  }

  title = stripNoiseTags(title);
  return {
    artist: artist || null,
    title: title || "Puro Llano Radio",
  };
}

function looksSwapped(artist: string | null, title: string): boolean {
  if (!artist) return false;
  const aw = artist.trim().split(/\s+/).length;
  const tw = title.trim().split(/\s+/).length;
  return tw <= 3 && aw >= tw + 2;
}

function scoreMatch(
  candTitle: string,
  candArtist: string,
  targetTitle: string,
  targetArtist: string | null,
): number {
  const tn = norm(stripNoiseTags(candTitle).replace(/\(.*?\)/g, ""));
  const an = norm(candArtist);
  const t = norm(targetTitle);
  const a = targetArtist ? norm(targetArtist) : "";
  if (!t) return 0;

  let s = 0;
  if (tn === t) s += 6;
  else if (tn.includes(t) || t.includes(tn)) s += 3;

  if (a) {
    if (an === a) s += 5;
    else if (an.includes(a) || a.includes(an)) s += 4;
    else if (norm(candTitle).includes(a)) s += 2;
  }
  return s;
}

async function fetchJson<T>(url: string, timeoutMs = 3500): Promise<T> {
  const res = await fetch(url, {
    headers: {
      "User-Agent": "PuroLlanoRadio/2.0 (https://purollanoradio.com)",
      Accept: "application/json",
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// 1. Deezer
// ---------------------------------------------------------------------------
interface DeezerTrack {
  title: string;
  link?: string;
  artist?: { name: string; picture_xl?: string; picture_big?: string };
  album?: { title?: string; cover_xl?: string; cover_big?: string };
}

async function searchDeezer(
  artist: string | null,
  title: string,
  isrc?: string | null,
): Promise<Candidate | null> {
  const tracks: DeezerTrack[] = [];

  if (isrc) {
    try {
      const byIsrc = await fetchJson<DeezerTrack & { error?: unknown }>(
        `https://api.deezer.com/track/isrc:${encodeURIComponent(isrc)}`,
      );
      if (byIsrc && !byIsrc.error && byIsrc.title) tracks.push(byIsrc);
    } catch {
      /* ignore */
    }
  }

  const queries = artist
    ? [`${artist} ${title}`, title, `${title} ${artist}`]
    : [title];

  const responses = await Promise.all(
    queries.map((q) =>
      fetchJson<{ data?: DeezerTrack[] }>(
        `https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=6`,
      ).catch(() => ({ data: [] })),
    ),
  );
  for (const r of responses) {
    if (Array.isArray(r.data)) tracks.push(...r.data);
  }

  let best: Candidate | null = null;
  for (const tr of tracks) {
    const trArtist = tr.artist?.name ?? "";
    const normal = scoreMatch(tr.title, trArtist, title, artist);
    const swapped = artist ? scoreMatch(tr.title, trArtist, artist, title) : 0;
    const score = Math.max(normal, swapped);
    if (score < 6) continue;

    const artwork = tr.album?.cover_xl || tr.album?.cover_big || null;
    const artistImage = tr.artist?.picture_xl || tr.artist?.picture_big || null;
    const bonus = artwork ? 0.5 : 0;

    if (!best || score + bonus > best.score) {
      best = {
        title: tr.title,
        artist: trArtist,
        album: tr.album?.title ?? null,
        artwork,
        artistImage,
        source: "deezer",
        score: score + bonus,
        swapped: swapped > normal,
        link: tr.link,
      };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// 2. iTunes / Apple Music (VE + CO)
// ---------------------------------------------------------------------------
interface ItunesHit {
  artistName: string;
  trackName: string;
  collectionName?: string;
  artworkUrl100?: string;
  trackViewUrl?: string;
}

async function searchItunes(artist: string | null, title: string): Promise<Candidate | null> {
  const queries = artist
    ? [
        `https://itunes.apple.com/search?term=${encodeURIComponent(`${artist} ${title}`)}&media=music&entity=song&limit=8&country=VE`,
        `https://itunes.apple.com/search?term=${encodeURIComponent(`${artist} ${title}`)}&media=music&entity=song&limit=8&country=CO`,
        `https://itunes.apple.com/search?term=${encodeURIComponent(title)}&media=music&entity=song&limit=6&country=VE`,
      ]
    : [
        `https://itunes.apple.com/search?term=${encodeURIComponent(title)}&media=music&entity=song&limit=8&country=VE`,
      ];

  const responses = await Promise.all(
    queries.map((u) => fetchJson<{ results?: ItunesHit[] }>(u).catch(() => ({ results: [] }))),
  );
  const hits = responses.flatMap((r) => r.results ?? []);

  let best: Candidate | null = null;
  for (const hit of hits) {
    const normal = scoreMatch(hit.trackName, hit.artistName, title, artist);
    const swapped = artist ? scoreMatch(hit.trackName, hit.artistName, artist, title) : 0;
    const score = Math.max(normal, swapped);
    if (score < 6) continue;

    const artwork = hit.artworkUrl100?.replace("100x100bb", "600x600bb") ?? null;
    const bonus = artwork ? 0.4 : 0;
    if (!best || score + bonus > best.score) {
      best = {
        title: hit.trackName,
        artist: hit.artistName,
        album: hit.collectionName ?? null,
        artwork,
        artistImage: null,
        source: "itunes",
        score: score + bonus,
        swapped: swapped > normal,
        link: hit.trackViewUrl,
      };
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// 3. MusicBrainz + Cover Art Archive
// ---------------------------------------------------------------------------
async function searchMusicBrainz(artist: string | null, title: string): Promise<Candidate | null> {
  const tries: Array<[string | null, string, boolean]> = [[artist, title, false]];
  if (artist) tries.push([title, artist, true]);

  for (const [a, t, swapped] of tries) {
    try {
      const q = `recording:"${t}"${a ? ` AND artist:"${a}"` : ""}`;
      const j = await fetchJson<{
        recordings?: Array<{
          title: string;
          score: number;
          "artist-credit"?: Array<{ name: string }>;
          releases?: Array<{ id: string; title?: string }>;
        }>;
      }>(`https://musicbrainz.org/ws/2/recording/?query=${encodeURIComponent(q)}&fmt=json&limit=5`);

      const rec = j.recordings?.find((r) => r.score >= 88 && norm(r.title) === norm(t));
      if (!rec) continue;

      let artwork: string | null = null;
      let album: string | null = rec.releases?.[0]?.title ?? null;
      for (const rel of (rec.releases ?? []).slice(0, 2)) {
        try {
          const c = await fetchJson<{
            images?: Array<{
              front?: boolean;
              image?: string;
              thumbnails?: { "500"?: string; large?: string };
            }>;
          }>(`https://coverartarchive.org/release/${rel.id}`, 2500);
          const img = c.images?.find((i) => i.front) ?? c.images?.[0];
          artwork = img?.thumbnails?.["500"] ?? img?.thumbnails?.large ?? img?.image ?? null;
          if (artwork) {
            album = rel.title ?? album;
            break;
          }
        } catch {
          /* sin portada */
        }
      }

      const recArtist = rec["artist-credit"]?.[0]?.name ?? a ?? "";
      return {
        title: rec.title,
        artist: recArtist,
        album,
        artwork,
        artistImage: null,
        source: "musicbrainz",
        score: a ? 9 : 6,
        swapped,
      };
    } catch {
      /* siguiente */
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// 4. TheAudioDB (tracks + artist fallback)
// ---------------------------------------------------------------------------
async function searchAudioDB(artist: string | null, title: string): Promise<Candidate | null> {
  if (!artist) return null;
  const tries: Array<[string, string, boolean]> = [
    [artist, title, false],
    [title, artist, true],
  ];
  for (const [a, t, swapped] of tries) {
    try {
      const res = await fetchJson<{
        track?: Array<{
          strTrack?: string;
          strArtist?: string;
          strAlbum?: string;
          strTrackThumb?: string;
        }>;
      }>(
        `https://www.theaudiodb.com/api/v1/json/2/searchtrack.php?s=${encodeURIComponent(a)}&t=${encodeURIComponent(t)}`,
        3000,
      );
      const tr = res.track?.[0];
      if (tr?.strTrack && tr.strArtist) {
        const sc = scoreMatch(tr.strTrack, tr.strArtist, t, a);
        if (sc >= 6) {
          return {
            title: tr.strTrack,
            artist: tr.strArtist,
            album: tr.strAlbum || null,
            artwork: tr.strTrackThumb || null,
            artistImage: null,
            source: "theaudiodb",
            score: sc,
            swapped,
          };
        }
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

async function fetchArtistImageFallback(artist: string): Promise<string | null> {
  const [dz, adb] = await Promise.all([
    fetchJson<{ data?: Array<{ name: string; picture_xl?: string; picture_big?: string }> }>(
      `https://api.deezer.com/search/artist?q=${encodeURIComponent(artist)}&limit=3`,
      2500,
    ).catch(() => ({ data: [] })),
    fetchJson<{ artists?: Array<{ strArtist?: string; strArtistThumb?: string }> }>(
      `https://www.theaudiodb.com/api/v1/json/2/search.php?s=${encodeURIComponent(artist)}`,
      2500,
    ).catch(() => ({ artists: [] })),
  ]);

  const aNorm = norm(artist);
  const dzMatch = dz.data?.find((d) => norm(d.name) === aNorm || norm(d.name).includes(aNorm));
  if (dzMatch?.picture_xl || dzMatch?.picture_big) {
    return dzMatch.picture_xl || dzMatch.picture_big || null;
  }
  const adbMatch = adb.artists?.find(
    (d) => d.strArtist && (norm(d.strArtist) === aNorm || norm(d.strArtist).includes(aNorm)),
  );
  return adbMatch?.strArtistThumb || null;
}

// ---------------------------------------------------------------------------
// 5. YouTube (último recurso para música llanera independiente sin sello)
// ---------------------------------------------------------------------------
async function searchYouTubeThumbnail(
  artist: string | null,
  title: string,
): Promise<{ artwork: string; url: string } | null> {
  try {
    const q = `${artist ?? ""} ${title}`.trim();
    const res = await fetch(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`,
      {
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
          "Accept-Language": "es-VE,es;q=0.9",
        },
        signal: AbortSignal.timeout(3500),
      },
    );
    if (!res.ok) return null;
    const html = await res.text();
    const match = html.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
    if (!match?.[1]) return null;
    const videoId = match[1];
    return {
      artwork: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
      url: `https://www.youtube.com/watch?v=${videoId}`,
    };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Orquestador principal
// ---------------------------------------------------------------------------
export async function resolveSongMetadata(input: SongQueryInput): Promise<ResolvedSongMetadata> {
  const parsed = parseSongFields(input);
  const cacheKey = `${parsed.artist ?? ""}::${parsed.title}::${input.isrc ?? ""}`.toLowerCase();

  const cached = metadataCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.data;
  }

  const [dz, it, mb, adb] = await Promise.all([
    searchDeezer(parsed.artist, parsed.title, input.isrc).catch(() => null),
    searchItunes(parsed.artist, parsed.title).catch(() => null),
    searchMusicBrainz(parsed.artist, parsed.title).catch(() => null),
    searchAudioDB(parsed.artist, parsed.title).catch(() => null),
  ]);

  const candidates = [dz, it, mb, adb].filter((c): c is Candidate => Boolean(c));
  candidates.sort((a, b) => b.score - a.score);

  const best = candidates[0] ?? null;
  const bestWithArt = candidates.find((c) => Boolean(c.artwork)) ?? null;

  const swapped = best?.swapped ?? looksSwapped(parsed.artist, parsed.title);
  const fallbackTitle = swapped && parsed.artist ? parsed.artist : parsed.title;
  const fallbackArtist = swapped ? parsed.title : parsed.artist;

  const resolvedTitle =
    (best && best.score >= 9 ? best.title : null) ?? titleCase(fallbackTitle) ?? fallbackTitle;
  const resolvedArtist =
    (best && best.score >= 9 ? best.artist : null) ?? titleCase(fallbackArtist);

  let artwork =
    bestWithArt?.artwork ??
    (isRealStationArt(input.stationArt) ? input.stationArt ?? null : null);
  let artistImage = best?.artistImage ?? dz?.artistImage ?? null;
  let source = bestWithArt?.source ?? best?.source ?? (artwork ? "azuracast" : "local");
  let ytLink: string | undefined;

  // Si ninguna plataforma de audio tuvo carátula, buscar foto del artista y/o miniatura de YouTube
  if (!artwork) {
    const [artImg, yt] = await Promise.all([
      resolvedArtist && !artistImage
        ? fetchArtistImageFallback(resolvedArtist).catch(() => null)
        : Promise.resolve(artistImage),
      searchYouTubeThumbnail(resolvedArtist, resolvedTitle).catch(() => null),
    ]);
    if (artImg) artistImage = artImg;
    if (yt) {
      artwork = yt.artwork;
      ytLink = yt.url;
      source = "youtube";
    } else if (artistImage) {
      artwork = artistImage;
      source = "artist-profile";
    }
  }

  const result: ResolvedSongMetadata = {
    title: resolvedTitle,
    artist: resolvedArtist,
    album: best?.album ?? cleanText(input.album) ?? null,
    artwork,
    artistImage,
    source,
    confidence: best?.score ?? 0,
    swapped,
    links: {
      deezer: dz?.link,
      itunes: it?.link,
      youtube: ytLink,
    },
  };

  if (metadataCache.size >= CACHE_MAX) {
    const oldestKey = metadataCache.keys().next().value;
    if (oldestKey) metadataCache.delete(oldestKey);
  }
  metadataCache.set(cacheKey, { data: result, ts: Date.now() });

  return result;
}
