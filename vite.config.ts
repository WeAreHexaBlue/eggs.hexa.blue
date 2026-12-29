import { statSync } from "node:fs";
import path from "node:path";
import { paraglideVitePlugin } from "@inlang/paraglide-js";
import tailwindcss from "@tailwindcss/vite";
import adapter from "@sveltejs/adapter-node";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

const PARAGLIDE_MESSAGES_RE = /(?:^|\/)src\/lib\/paraglide\/messages(?:\/[^/?]+)?\.js$/;

export default defineConfig({
    plugins: [
        tailwindcss(),
        sveltekit({
            compilerOptions: {
                // Force runes mode for the project, except for libraries. Can be removed in svelte 6.
                runes: ({ filename }) =>
                    filename.split(/[/\\]/).includes("node_modules") ? undefined : true
            },
            adapter: adapter(),
            csrf: {
                trustedOrigins: ["*"]
            },
            csp: {
                mode: "auto",
                directives: {
                    "default-src": ["self"],
                    "script-src": ["self"],
                    "style-src": ["self", "unsafe-inline"],
                    "img-src": ["self", "data:", "https:", "http:"],
                    "media-src": ["self", "https:", "http:"],
                    "font-src": ["self"],
                    "connect-src": ["self"],
                    "object-src": ["none"],
                    "base-uri": ["self"],
                    "frame-ancestors": ["none"],
                    "form-action": ["self"]
                }
            },
            typescript: {
                config: (config) => {
                    config.include.push("../drizzle.config.ts");
                }
            }
        }),

        {
            name: "dev-no-store-cache",
            apply: "serve",
            enforce: "pre",
            async resolveId(source, importer, options) {
                if (options?.ssr || source.includes("?")) return null;
                const resolved = await this.resolve(source, importer, {
                    ...options,
                    skipSelf: true
                });
                if (!resolved || resolved.external || resolved.id.includes("?")) return null;
                const normalized = resolved.id.replaceAll("\\", "/");
                if (!PARAGLIDE_MESSAGES_RE.test(normalized)) return null;
                try {
                    // messages.js itself is static; key it on _index.js so message edits bust both.
                    const statTarget = normalized.endsWith("/src/lib/paraglide/messages.js")
                        ? path.join(path.dirname(resolved.id), "messages", "_index.js")
                        : resolved.id;
                    const mtime = Math.trunc(statSync(statTarget).mtimeMs);
                    return { ...resolved, id: `${resolved.id}?m=${mtime}` };
                } catch {
                    return null;
                }
            },
            configureServer(server) {
                server.middlewares.use((req, res, next) => {
                    // Cloudflare can hold stale 304-revalidated JS with max-age=14400 unless
                    // conditional requests are forced to re-fetch a 200 with Cache-Control: no-store.
                    if (req.headers["cf-ray"]) {
                        delete req.headers["if-none-match"];
                        delete req.headers["if-modified-since"];
                    }
                    res.setHeader("Cache-Control", "no-store");
                    next();
                });
            }
        },
        paraglideVitePlugin({
            project: "./project.inlang",
            outdir: "./src/lib/paraglide",
            emitTsDeclarations: true,
            strategy: ["url", "baseLocale"]
        })
    ],
    server: {
        allowedHosts: [".hexa.blue"],
        headers: {
            "Cache-Control": "no-store"
        }
    }
});
