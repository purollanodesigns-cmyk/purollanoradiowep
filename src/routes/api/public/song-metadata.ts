import { createFileRoute } from "@tanstack/react-router";
import { resolveSongMetadata } from "@/lib/song-metadata.server";

/**
 * Endpoint público estilo Shazam para resolver título, artista, álbum y carátula HD
 * consultando Deezer, iTunes/Apple Music, MusicBrainz, Cover Art Archive, TheAudioDB y YouTube.
 */
export const Route = createFileRoute("/api/public/song-metadata")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const url = new URL(request.url);
        const artist = url.searchParams.get("artist");
        const title = url.searchParams.get("title");
        const text = url.searchParams.get("text");
        const album = url.searchParams.get("album");
        const isrc = url.searchParams.get("isrc");
        const stationArt = url.searchParams.get("stationArt");

        if (!artist && !title && !text) {
          return Response.json(
            { ok: false, error: "Falta artist, title o text" },
            { status: 400 },
          );
        }

        const data = await resolveSongMetadata({
          artist,
          title,
          text,
          album,
          isrc,
          stationArt,
        });

        return Response.json(
          { ok: true, ...data },
          {
            headers: {
              "Cache-Control": "public, max-age=300",
            },
          },
        );
      },
    },
  },
});
