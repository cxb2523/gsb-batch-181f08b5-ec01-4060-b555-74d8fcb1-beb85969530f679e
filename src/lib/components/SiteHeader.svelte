<script lang="ts">
	let { active = '' }: { active?: string } = $props();
</script>

<header class="td-header">
	<div class="td-container td-header-inner">
		<a href="/" class="td-brand" aria-label="TrueDraft CAD Home">
			<svg width="24" height="24" viewBox="0 0 32 32" aria-hidden="true">
				<rect width="32" height="32" fill="#111418" />
				<path d="M7 25V7h18v4H11v14H7zm8-2v-8h10v8H15zm3-3h4v-2h-4v2z" fill="#ffffff" />
				<rect x="21" y="11" width="4" height="4" fill="#1D4ED8" />
			</svg>
			<span class="td-brand-name">TrueDraft CAD</span>
		</a>

				<nav class="td-nav" aria-label="Primary">
					<a href="/studio" class="nav-desktop-only" class:active={active === 'studio'}>Studio</a>
					<a href="/templates" class:active={active === 'templates'}>Templates</a>
					<a href="/#pricing" class:active={active === 'pricing'}>Pricing</a>
					<a href="/open-source" class="nav-desktop-only" class:active={active === 'open-source'}>Open Source</a>
						<a href="/refunds" class="nav-tablet-only" class:active={active === 'refunds'}>Refunds</a>
					<a href="/account" class="nav-desktop-only" class:active={active === 'account'}>Account</a>
				</nav>

			<div class="td-header-cta">
				<a href="/studio" class="btn btn-primary btn-sm">Launch Studio</a>
			</div>
		</div>
	</header>

	<style>
		.td-header {
			position: sticky;
			top: 0;
			z-index: 40;
			background: rgba(255, 255, 255, 0.96);
			backdrop-filter: blur(8px);
			border-bottom: 1px solid var(--td-line);
		}

		.td-header-inner {
			height: 56px;
			display: flex;
			align-items: center;
			justify-content: space-between;
			gap: 16px;
		}

		.td-brand {
			display: inline-flex;
			align-items: center;
			gap: 8px;
			font-family: var(--font-display);
			font-weight: 700;
			font-size: 16px;
			letter-spacing: -0.02em;
			color: var(--td-ink);
			white-space: nowrap;
			flex-shrink: 0;
		}

		.td-nav {
			display: flex;
			align-items: center;
			gap: 24px;
			font-size: 14px;
			font-weight: 500;
			color: var(--td-ink-secondary);
		}

		.td-nav a:hover,
		.td-nav a.active {
			color: var(--td-ink);
		}

		.td-header-cta {
			flex-shrink: 0;
		}

		@media (max-width: 820px) {
			.td-header-inner {
				gap: 10px;
			}

			.td-brand {
				font-size: 14.5px;
			}

			.nav-desktop-only {
				display: none;
			}

			.td-nav {
				gap: 14px;
				font-size: 13px;
			}
		}

			@media (max-width: 540px) {
				.nav-tablet-only {
					display: none;
				}
			}

			@media (max-width: 420px) {
			.td-header-inner {
				gap: 8px;
			}

			.td-brand {
				font-size: 13.5px;
				gap: 6px;
			}

			.td-nav {
				gap: 10px;
				font-size: 12.5px;
			}
		}
	</style>
