<script lang="ts">
	import { getAudioContext } from "$lib/audio-store.svelte.js";
	import type { Track } from "$lib/html-audio.js";

	interface Props {
		initialTracks: Track[];
	}

	let { initialTracks }: Props = $props();

	const store = getAudioContext();
	let log: string[] = $state([]);
	let seeded = false;

	function note(msg: string) {
		const idx = store.currentQueueIndex;
		const cur = store.currentTrack?.id ?? "none";
		const playing = store.isPlaying ? "playing" : "stopped";
		log = [`${msg} → index=${idx}, current=${cur} (${playing})`, ...log].slice(0, 14);
	}

	$effect(() => {
		if (!seeded && initialTracks.length > 0) {
			seeded = true;
			store.setQueueAndPlay(initialTracks, 2); // start on Track 3 (index 2)
			note("init: play Track 3");
		}
	});

	function removeBefore() {
		// Remove the item directly before the current one; index must follow.
		const i = store.currentQueueIndex;
		const target = store.queue[i - 1];
		if (!target) return note("nothing before current");
		store.removeFromQueue(String(target.id));
		note(`remove before (${target.id})`);
	}

	function removeCurrent() {
		const cur = store.currentTrack;
		if (!cur) return note("no current track");
		store.removeFromQueue(String(cur.id));
		note(`remove current (${cur.id})`);
	}

	function moveCurrentToEnd() {
		const from = store.currentQueueIndex;
		if (from < 0) return note("no current track");
		store.moveInQueue(from, store.queue.length - 1);
		note(`move current ${from} → end`);
	}

	function toggleShuffle() {
		if (store.shuffleEnabled) {
			store.unshuffle();
			note("unshuffle");
		} else {
			store.shuffle();
			note("shuffle");
		}
	}

	function nextTrack() {
		store.next();
		note("next()");
	}

	function reset() {
		store.clearQueue();
		store.setQueueAndPlay(initialTracks, 2);
		note("reset");
	}
</script>

<div class="mx-auto max-w-2xl space-y-5 p-6">
	<h1 class="text-xl font-semibold">Queue / playback consistency demo</h1>
	<p class="text-muted-foreground text-sm">
		Current index always resolves to the highlighted track. Preload (in the provider) tracks the
		same target as <code>next()</code>.
	</p>

	<div class="flex flex-wrap gap-2">
		<button class="rounded border px-3 py-1.5 text-sm" onclick={removeBefore}>
			Remove track before current
		</button>
		<button class="rounded border px-3 py-1.5 text-sm" onclick={removeCurrent}>
			Remove current track
		</button>
		<button class="rounded border px-3 py-1.5 text-sm" onclick={moveCurrentToEnd}>
			Move current to end
		</button>
		<button class="rounded border px-3 py-1.5 text-sm" onclick={toggleShuffle}>
			{store.shuffleEnabled ? "Unshuffle" : "Shuffle"}
		</button>
		<button class="rounded border px-3 py-1.5 text-sm" onclick={nextTrack}>Next</button>
		<button class="rounded border px-3 py-1.5 text-sm" onclick={reset}>Reset</button>
	</div>

	<ul class="divide-y rounded border">
		{#each store.queue as track, i (track.id)}
			<li
				class="flex items-center justify-between px-3 py-2 text-sm"
				class:bg-accent={i === store.currentQueueIndex}
			>
				<span>
					{i === store.currentQueueIndex ? "▶ " : ""}{track.title}
					<span class="text-muted-foreground ml-2 text-xs">[{i}]</span>
				</span>
				<span class="text-muted-foreground text-xs">{track.id}</span>
			</li>
		{/each}
	</ul>

	<div class="text-muted-foreground text-xs">
		shuffle={String(store.shuffleEnabled)} · repeat={store.repeatMode} · index=
		{store.currentQueueIndex}
	</div>

	<div class="rounded border p-3">
		<h2 class="mb-2 text-sm font-medium">Action log</h2>
		<ol class="space-y-1 text-xs">
			{#each log as entry (entry)}
				<li class="font-mono">{entry}</li>
			{/each}
		</ol>
	</div>
</div>
