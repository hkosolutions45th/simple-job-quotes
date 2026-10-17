// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

export default defineConfig({
  vite: {
    plugins: [{
      name: "apple-association-content-type",
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          if (request.url?.split("?")[0] === "/.well-known/apple-app-site-association") {
            response.setHeader("Content-Type", "application/json");
          }
          next();
        });
      },
    }],
  },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
    // Capacitor loads the app from the local filesystem, so it needs a static HTML
    // shell instead of an SSR response. SPA mode prerenders that shell; writing it to
    // "/index" lands it at .output/public/index.html — capacitor.config.json's webDir.
    spa: {
      enabled: true,
      prerender: { outputPath: "/index" },
    },
  },
});
