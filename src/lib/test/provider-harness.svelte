<script lang="ts">
	import type { AudioStore } from "$lib/audio-store.svelte.js";
	import type { Track } from "$lib/html-audio.js";
	import AudioProvider from "$lib/components/ui/audio/provider/audio-provider.svelte";
	import ProviderFixture from "./provider-fixture.svelte";

	interface Props {
		initial: Track[];
		startIndex?: number;
		storeRef?: (store: AudioStore) => void;
	}

	let { initial, startIndex = 0, storeRef }: Props = $props();
</script>

<AudioProvider storageKey={null}>
	<ProviderFixture {initial} {startIndex} {storeRef} />
</AudioProvider>
