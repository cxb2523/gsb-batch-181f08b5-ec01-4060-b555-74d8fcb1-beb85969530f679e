<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';
</script>

<svelte:head>
	<title>Terms, Privacy &amp; Architectural Notice — TrueDraft CAD</title>
	<link rel="canonical" href="https://www.truedraftcad.com/legal" />
</svelte:head>

<SiteHeader />

<main class="page">
	<div class="td-container narrow">
		<h1>Terms, Privacy &amp; Architectural Notice</h1>
		<p class="mono muted">Effective November 25, 2026 · Lindberg Moore LLC (dba TrueDraft CAD)</p>

		<section class="block">
			<h2>1. Conceptual Architectural Drafting Notice</h2>
			<p>
				TrueDraft CAD is a computer-aided drafting tool for space planning, interior layout,
				remodel visualization, and conceptual floor plan blueprints. It does not provide licensed
				architectural, structural engineering, or legal services. Always verify dimensions in the
				field before ordering materials or starting construction. Building permit applications may
				require plans reviewed and stamped by a licensed architect or professional engineer in your
				municipality.
			</p>
		</section>

		<section class="block">
			<h2>2. One-Time Licenses &amp; 14-Day Refunds</h2>
			<p>
				All TrueDraft CAD hosted licenses ($9 Single Project, $29 Pro Lifetime, $79 Studio) are
				one-time payments with zero recurring subscription charges. Every purchase includes a
				14-day 100% money-back guarantee. Submit a refund request anytime at
				<a href="/refunds" class="link">/refunds</a> or email
				<a href="mailto:anders@truedraftcad.com" class="link">anders@truedraftcad.com</a>.
			</p>
		</section>

		<section class="block">
			<h2>3. Privacy &amp; Local-First Drafting</h2>
			<p>
				Your floor plan geometry runs locally inside your browser and saves automatically to your
				browser's local storage. Floor plan geometry is sent to our servers only when you choose to
				use Cloud Save or when you upload an image to the optional AI Sketch-to-CAD Trace tool
				(uploaded sketch images are used solely to extract wall coordinates and are not sold or
				shared for marketing). Payments are processed securely by Stripe; TrueDraft CAD never sees
				or stores your credit card number.
			</p>
		</section>

		<section class="block">
			<h2>4. Open-Source License</h2>
			<p>
				The TrueDraft CAD source code is published under the GNU Affero General Public License v3.0
				(AGPL-3.0). Floor plans, blueprints, DXF files, 3D OBJ models, and images you draw and
				export with TrueDraft CAD belong 100% to you, with full commercial rights on Pro and Studio
				licenses.
			</p>
		</section>

		<section class="block">
			<h2>5. Contact</h2>
			<p>
				Lindberg Moore LLC (dba TrueDraft CAD)<br />
				2261 Market Street #31560, San Francisco, CA 94114<br />
				Email: <a href="mailto:anders@truedraftcad.com" class="link">anders@truedraftcad.com</a> ·
				Phone: <a href="tel:+12563776675" class="link">+1 (256) 377-6675</a>
			</p>
		</section>
	</div>
</main>

<SiteFooter />

<style>
	.page {
		padding: 56px 0 80px;
	}

	.narrow {
		max-width: 740px;
	}

	h1 {
		font-size: 32px;
		margin-bottom: 6px;
	}

	.muted {
		font-size: 13px;
		color: var(--td-ink-muted);
		margin: 0 0 32px;
	}

	.block {
		padding: 24px 0;
		border-top: 1px solid var(--td-line);
	}

	h2 {
		font-size: 18px;
		margin-bottom: 10px;
	}

	p {
		margin: 0;
		color: var(--td-ink-secondary);
		line-height: 1.65;
	}

	.link {
		color: var(--td-accent);
		text-decoration: underline;
	}
</style>
