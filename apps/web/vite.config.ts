import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type Plugin } from "vite";
import mkcert from "vite-plugin-mkcert";

/**
 * Cross-origin isolation (multithreaded WASM inference) for the Rally Analysis lab page only, so it can't interfere
 * with Google sign-in popups elsewhere in the app.
 */
function crossOriginIsolateLab(): Plugin {
  return {
    name: "cross-origin-isolate-lab",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
        const path = (req.url ?? "/").split("?")[0] ?? "/";
        const isAsset = /\.[a-z0-9]+$/i.test(path) && !path.endsWith(".html");
        const isModule = path.startsWith("/@") || path.startsWith("/node_modules/") || path.startsWith("/src/");
        if (req.url?.startsWith("/lab") || isAsset || isModule) {
          res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
          res.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
        }
        next();
      });
    },
  };
}

/**
 * Code only a few people ever open (Rally Analysis and its models, the PDF writer, spreadsheet export, the recap
 * image): the service worker stores it the first time it is used instead of downloading it ahead for everyone.
 */
const ON_DEMAND = /onnxruntime-web|mediabunny|pdf-lib|fflate|modern-screenshot|[/\\]features[/\\]rally[/\\]|[/\\]lib[/\\]export[/\\]|[/\\]routes[/\\](_app[/\\])?(analysis|lab)\b/;
/** Fonts for the alphabets the app is written in; the others load if a name needs them. */
const FONT_AHEAD = /inter-latin-wght-normal/;

/**
 * Tells the service worker (public/sw.js) what this build is made of, so it can store the whole app on install:
 * `shell` is what index.html loads (the install fails without it), `rest` is every other screen's code. The id
 * changes with any file, which is what makes the browser see a new worker after a deploy.
 */
function precacheManifest(): Plugin {
  let outDir = "dist";
  return {
    name: "bb-precache-manifest",
    apply: "build",
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    writeBundle(_options, bundle) {
      const html = readFileSync(path.join(outDir, "index.html"), "utf8");
      const shell = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1] as string))];
      // Walk the app from what index.html loads: a chunk is stored ahead with everything it imports to start, and
      // with the screens it can open (its import() targets) unless that screen is one of the on-demand ones.
      const onDemand = (name: string) => {
        const file = bundle[name];
        if (file?.type !== "chunk") return false;
        if (file.facadeModuleId && ON_DEMAND.test(file.facadeModuleId)) return true;
        // By weight: a rally screen that also holds six icons is still a rally screen.
        let total = 0;
        let heavy = 0;
        for (const [id, module] of Object.entries(file.modules)) {
          total += module.renderedLength;
          if (ON_DEMAND.test(id)) heavy += module.renderedLength;
        }
        return total > 0 && heavy / total >= 0.5;
      };
      const ahead = new Set<string>();
      const queue = shell.map((url) => url.slice(1));
      for (let name = queue.pop(); name; name = queue.pop()) {
        if (ahead.has(name)) continue;
        ahead.add(name);
        const file = bundle[name];
        if (file?.type !== "chunk") continue;
        queue.push(...file.imports.filter((needed) => bundle[needed]));
        queue.push(...file.dynamicImports.filter((screen) => bundle[screen] && !onDemand(screen)));
      }
      for (const file of Object.values(bundle)) {
        if (file.type === "asset" && (/\.(css|webp|png|svg)$/.test(file.fileName) || FONT_AHEAD.test(file.fileName))) ahead.add(file.fileName);
      }
      const rest = [...ahead]
        .map((name) => `/${name}`)
        .filter((url) => url.startsWith("/assets/") && !shell.includes(url))
        .sort();
      const swPath = path.join(outDir, "sw.js");
      const sw = readFileSync(swPath, "utf8");
      const id = createHash("sha256").update(sw).update(html).update(rest.join()).digest("hex").slice(0, 12);
      writeFileSync(swPath, `self.__BB_BUILD = ${JSON.stringify({ id, shell, rest })};\n${sw}`);
    },
  };
}

/** The text font is found only after the stylesheet is read; preloading it lets the first paint use it. */
function preloadFonts(): Plugin {
  return {
    name: "bb-preload-fonts",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const fonts = Object.keys(ctx.bundle ?? {}).filter((file) => FONT_AHEAD.test(file) && file.endsWith(".woff2"));
        return fonts.map((file) => ({
          tag: "link",
          attrs: { rel: "preload", as: "font", type: "font/woff2", href: `/${file}`, crossorigin: "" },
          injectTo: "head" as const,
        }));
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  // One .env at the repository root (the API reads the same file).
  const env = loadEnv(mode, `${import.meta.dirname}/../..`, "");
  const isLocal = (env.IN_DEV ?? "local") === "local";
  const api = `http://${env.API_HOST ?? "127.0.0.1"}:${env.API_PORT ?? "3000"}`;

  return {
    envDir: "../..",
    // `@/…` from tsconfig "paths"; Vite 8 resolves them natively.
    resolve: { tsconfigPaths: true },
    plugins: [
      // File routes: writes src/routeTree.gen.ts (committed). Each route component is its own chunk.
      tanstackRouter({ target: "react", routesDirectory: "./src/routes", generatedRouteTree: "./src/routeTree.gen.ts", autoCodeSplitting: true }),
      react(),
      tailwindcss(),
      crossOriginIsolateLab(),
      preloadFonts(),
      precacheManifest(),
      ...(isLocal ? [mkcert()] : []),
    ],
    // ORT ships its own wasm loader; pre-bundling breaks its asset URLs.
    optimizeDeps: { exclude: ["onnxruntime-web"] },
    worker: { format: "es" },
    server: {
      port: 5173,
      host: true,
      allowedHosts: true,
      // Same origin for the browser: /api is proxied to the API with its path kept, so cookies are first-party.
      proxy: { "/api": { target: api, changeOrigin: false } },
    },
    preview: { proxy: { "/api": { target: api, changeOrigin: false } } },
  };
});
