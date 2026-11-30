import { useEffect, useState } from "react";
import { MessageSquare, X } from "lucide-react";
import { ref, onValue } from "firebase/database";
import { db } from "@/lib/firebase";
import { Comments } from "@/components/Comments";

/**
 * Botón flotante para abrir la sección de comentarios ("Voces del llano")
 * desde cualquier página, ubicado debajo del botón de notificaciones.
 */
export function CommentsFloatingButton() {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!db) return;
    const commentsRef = ref(db, "comments");
    const unsubscribe = onValue(
      commentsRef,
      (snapshot) => {
        if (!snapshot.exists()) {
          setCount(0);
          return;
        }
        const data = snapshot.val() as Record<
          string,
          { is_hidden?: boolean; reports?: number }
        >;
        const visible = Object.values(data).filter(
          (c) => !c.is_hidden && (c.reports || 0) < 3,
        ).length;
        setCount(visible);
      },
      () => {
        /* ignore */
      },
    );
    return () => unsubscribe();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-label={`Comentarios${count > 0 ? ` (${count})` : ""}`}
        aria-expanded={open}
        title="Comentarios · Voces del llano"
        className="fixed bottom-24 right-4 z-40 flex h-12 w-12 items-center justify-center rounded-full border border-[var(--oro)]/40 bg-[var(--sabana)] text-[var(--crema)] shadow-lg transition hover:scale-105 hover:bg-[var(--oro)] hover:text-[var(--carbon)] sm:bottom-28 sm:right-6"
      >
        <MessageSquare className="h-5 w-5" />
        {count > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[var(--oro)] px-1 text-[10px] font-bold text-[var(--carbon)]">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </button>

      {open && (
        <>
          <div
            onClick={() => setOpen(false)}
            className="fixed inset-0 z-40 bg-[var(--carbon)]/40 backdrop-blur-[2px]"
            aria-hidden="true"
          />
          <section
            role="dialog"
            aria-label="Comentarios · Voces del llano"
            className="fixed bottom-24 right-3 z-50 flex max-h-[75vh] w-[min(26rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl border border-[var(--sabana)]/20 bg-[var(--crema)] shadow-2xl sm:bottom-28 sm:right-6"
          >
            <header className="flex items-center gap-2 border-b border-[var(--sabana)]/10 bg-white px-4 py-3">
              <MessageSquare className="h-4 w-4 text-[var(--terracota)]" />
              <div>
                <h2 className="font-display text-base leading-tight text-[var(--sabana)]">
                  Voces del llano
                </h2>
                <p className="text-[11px] text-[var(--muted-foreground)]">
                  Deja un saludo o dedica una canción
                </p>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Cerrar comentarios"
                className="ml-auto rounded-full p-1.5 text-[var(--sabana)] transition hover:bg-[var(--oro)]/20"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="flex-1 overflow-y-auto p-3.5 sm:p-4">
              <Comments compact />
            </div>
          </section>
        </>
      )}
    </>
  );
}
