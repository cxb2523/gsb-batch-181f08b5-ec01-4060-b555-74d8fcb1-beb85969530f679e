import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
	root,
	plugins: [svelte()],
	resolve: {
		alias: {
			$lib: path.resolve(root, "src/lib"),
		},
		// Force the client/dom build of Svelte under jsdom (otherwise Vite's
		// default ssr conditions load svelte/server, where mount() is unavailable).
		conditions: ["browser"],
	},
	test: {
		root,
		environment: "jsdom",
		globals: true,
		include: ["src/**/*.{test,spec}.ts"],
		restoreMocks: true,
	},
});
