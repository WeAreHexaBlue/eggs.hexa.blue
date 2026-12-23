import { paraglideVitePlugin } from "@inlang/paraglide-js";
import tailwindcss from "@tailwindcss/vite";
import adapter from "@sveltejs/adapter-node";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vite";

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

        paraglideVitePlugin({
            project: "./project.inlang",
            outdir: "./src/lib/paraglide",
            emitTsDeclarations: true,
            strategy: ["url", "baseLocale"]
        })
    ],
    server: {
        allowedHosts: [".hexa.blue"]
    }
});
