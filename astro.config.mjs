// @ts-check
import { defineConfig, fontProviders } from "astro/config";
import react from "@astrojs/react";
import cloudflare from "@astrojs/cloudflare";
import tailwindcss from "@tailwindcss/vite";

// https://astro.build/config
export default defineConfig({
  output: "server",
  // Preserve Astro 6's whitespace handling between inline elements.
  compressHTML: true,
  adapter: cloudflare({
    remoteBindings: process.env.CLOUDFLARE_VITE_FORCE_LOCAL !== "true",
    // Keep using the local D1 data created by the Wrangler migration script.
    persistState: { path: ".wrangler/state" },
    // Auto-configures Workers KV for Astro sessions
    // Default sessionKVBindingName is 'SESSION'
  }),
  // Astro Actions default body limit is 1 MB. The recipe-image upload
  // (parse.parseFromImage) accepts a real File via multipart/form-data,
  // capped at 4 MB by the action's own Zod refinement. Allow 5 MB here
  // for multipart envelope overhead; Cloudflare Workers (Free plan)
  // allows up to 100 MB request bodies, so this is the binding limit.
  security: {
    // Middleware preserves form-origin checks with an exception for OAuth token exchange.
    checkOrigin: false,
    actionBodySizeLimit: 5 * 1024 * 1024, // 5 MB
  },
  integrations: [react()],
  fonts: [
    {
      provider: fontProviders.google(),
      name: "Figtree",
      cssVariable: "--font-body",
      weights: ["400", "500", "600", "700"],
      styles: ["normal"],
      subsets: ["latin"],
    },
    {
      provider: fontProviders.google(),
      name: "Young Serif",
      cssVariable: "--font-display",
      fallbacks: ["Georgia", "serif"],
      weights: ["400"],
      styles: ["normal"],
      subsets: ["latin"],
    },
  ],
  vite: {
    plugins: [tailwindcss()],
    resolve: {
      alias: {
        "@": "/src",
      },
    },
    ssr: {
      // Ensure React is resolved once during SSR so the dispatcher is
      // never null when islands call hooks. Without this, Vite's SSR
      // dep-optimization can occasionally create a stale chunk where
      // ReactSharedInternals.H is null, causing the intermittent
      // "Cannot read properties of null (reading 'useState')" error.
      noExternal: ["better-auth"],
    },
  },
});
