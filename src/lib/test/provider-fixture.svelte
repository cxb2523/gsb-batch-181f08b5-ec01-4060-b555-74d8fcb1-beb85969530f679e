<script lang="ts">
	import { getAudioContext, type AudioStore } from "$lib/audio-store.svelte.js";
	import type { Track } from "$lib/html-audio.js";

	interface Props {
		initial: Track[];
		startIndex?: number;
		/** Bindable: hands the live store back to the test without touching context. */
		storeRef?: (store: AudioStore) => void;
	}

	let { initial, startIndex = 0, storeRef }: Props = $props();

	const store = getAudioContext();
	let seeded = false;

	// Seed exactly once; later queue mutations (remove/clear) belong to the test.
	$effect(() => {
		storeRef?.(store);
		if (!seeded && initial.length > 0) {
			seeded = true;
			store.setQueueAndPlay(initial, startIndex);
		}
	});
</script>

<div data-testid="fixture" data-current-index={store.currentQueueIndex}>
	{store.currentTrack?.title ?? "none"}
</div>
