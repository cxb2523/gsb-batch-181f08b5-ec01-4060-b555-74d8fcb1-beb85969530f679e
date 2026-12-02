<script lang="ts">
	import AudioProvider from "$lib/components/ui/audio/provider/audio-provider.svelte";
	import DemoBody from "./demo-body.svelte";
	import type { Track } from "$lib/html-audio.js";

	// Tiny silent WAV data URI — keeps the demo fully offline (no network requests).
	const SILENT_WAV =
		"data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=";

	const initialTracks: Track[] = [
		{ id: "t1", url: SILENT_WAV, title: "Track 1", artist: "Demo" },
		{ id: "t2", url: SILENT_WAV, title: "Track 2", artist: "Demo" },
		{ id: "t3", url: SILENT_WAV, title: "Track 3", artist: "Demo" },
		{ id: "t4", url: SILENT_WAV, title: "Track 4", artist: "Demo" },
		{ id: "t5", url: SILENT_WAV, title: "Track 5", artist: "Demo" },
	];
</script>

<AudioProvider storageKey={null}>
	<DemoBody {initialTracks} />
</AudioProvider>
