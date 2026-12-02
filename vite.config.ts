/// <reference types="vitest/config" />
import adapter from '@sveltejs/adapter-cloudflare';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const svelteClientEntry = fileURLToPath(
	new URL('./node_modules/svelte/src/index-client.js', import.meta.url)
);

export default defineConfig({
	plugins: [
		sveltekit({
			preprocess: vitePreprocess(),
			adapter: adapter()
		})
	],
	test: {
		projects: [
			{
				// Pure-logic and three.js scene tests: plain node environment.
				test: {
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/lib/studio/Viewport3D.svelte.test.ts']
				}
			},
			{
				// Svelte component tests need a DOM and client-side module
				// resolution (so `svelte` resolves to index-client, not the
				// server bundle where mount()/onMount throw).
				resolve: {
					alias: [{ find: /^svelte$/, replacement: svelteClientEntry }]
				},
				test: {
					environment: 'happy-dom',
					include: ['src/lib/studio/Viewport3D.svelte.test.ts']
				}
			}
		]
	}
});
