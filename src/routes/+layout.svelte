<script lang="ts">
	import '../app.css';
	import { onMount } from 'svelte';
	import { captureAttribution } from '#lib/analytics.js';

	let { children } = $props();

	onMount(() => {
		captureAttribution();
	});
</script>

{@render children()}
