import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { SiteMenu } from "@/components/SiteMenu";
import { FloatingPlayer } from "@/components/FloatingPlayer";
import { Footer } from "@/components/Footer";
import { InteractiveBackground } from "@/components/InteractiveBackground";
import { NotificationsButton } from "@/components/NotificationsButton";
import { CommentsFloatingButton } from "@/components/CommentsFloatingButton";
import {
  DEFAULT_DESCRIPTION,
  DEFAULT_OG_IMAGE,
  DEFAULT_TITLE,
  SITE_NAME,
} from "@/lib/site";


function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--crema)] px-4">
      <div className="max-w-md text-center">
        <h1 className="font-display text-8xl text-[var(--sabana)]">404</h1>
        <h2 className="mt-4 font-display text-xl text-[var(--carbon)]">Página no encontrada</h2>
        <p className="mt-2 text-sm text-[var(--muted-foreground)]">
          El camino que buscas se perdió en la sabana.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-full bg-[var(--oro)] px-6 py-3 font-display text-sm uppercase tracking-wider text-[var(--carbon)] transition hover:scale-105"
          >
            Volver al inicio
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: unknown; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  useEffect(() => {
    reportLovableError(error as Error, { boundary: "tanstack_root_error_component" });
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--crema)] px-4">
      <div className="max-w-md text-center">
        <h1 className="font-display text-2xl text-[var(--sabana)]">Se cortó la señal</h1>
        <p className="mt-2 text-sm text-[var(--muted-foreground)]">
          Algo interrumpió la transmisión. Intenta de nuevo.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              router.invalidate();
              reset();
            }}
            className="rounded-full bg-[var(--oro)] px-6 py-3 font-display text-sm uppercase tracking-wider text-[var(--carbon)]"
          >
            Reintentar
          </button>
          <a
            href="/"
            className="rounded-full border-2 border-[var(--sabana)] px-6 py-3 font-display text-sm uppercase tracking-wider text-[var(--sabana)]"
          >
            Ir al inicio
          </a>
        </div>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#0F0E0E" },
      { name: "google-site-verification", content: "ptRpq1cdB48Ciq8Lf5Y3IhkQIzlEoIo486wtIdXdaCU" },
      {
        name: "robots",
        content: "index, follow, max-image-preview:large, max-snippet:-1, max-video-preview:-1",
      },
      { title: DEFAULT_TITLE },
      { name: "description", content: DEFAULT_DESCRIPTION },
      {
        name: "keywords",
        content:
          "puro llano radio, radio llanera online, música llanera, emisora llanera, folklore llanero, joropo en vivo, arpa cuatro y maracas, música venezolana, llano colombo-venezolano, radio puerto ayacucho, emisora online venezuela",
      },
      { name: "author", content: SITE_NAME },
      { property: "og:site_name", content: SITE_NAME },
      { property: "og:locale", content: "es_VE" },
      { property: "og:locale:alternate", content: "es_CO" },
      { property: "og:title", content: DEFAULT_TITLE },
      { property: "og:description", content: DEFAULT_DESCRIPTION },
      { property: "og:type", content: "website" },
      { property: "og:image", content: DEFAULT_OG_IMAGE },
      { property: "og:image:type", content: "image/jpeg" },
      { property: "og:image:alt", content: "Puro Llano Radio · Emisora online del folklore llanero" },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: DEFAULT_TITLE },
      { name: "twitter:description", content: DEFAULT_DESCRIPTION },
      { name: "twitter:image", content: DEFAULT_OG_IMAGE },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "preconnect", href: "https://fonts.googleapis.com" },
      { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=Rye&family=Bitter:ital,wght@0,300;0,400;0,500;0,600;0,700;1,400&display=swap",
      },
      { rel: "icon", type: "image/x-icon", href: "/favicon.ico" },
      { rel: "manifest", href: "/manifest.json" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="es">
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();

  useEffect(() => {
    if (typeof window !== "undefined" && "serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker
          .register("/sw.js")
          .then((reg) => {
            console.log("Service Worker registrado con éxito. Scope:", reg.scope);
          })
          .catch((err) => {
            console.error("Registro de Service Worker fallido:", err);
          });
      });
    }
  }, []);

  return (
    <QueryClientProvider client={queryClient}>
      <InteractiveBackground />
      <SiteMenu />
      <main className="pt-20">
        <Outlet />
      </main>
      <Footer />
      <FloatingPlayer />
      <NotificationsButton />
      <CommentsFloatingButton />
    </QueryClientProvider>
  );
}
