<footer class="td-footer">
	<div class="td-container">
		<div class="td-footer-grid">
			<div class="td-footer-brand">
				<div class="td-footer-title">TrueDraft CAD</div>
				<p class="td-footer-desc">
					Open-source browser 2D/3D floor plan CAD, sketch-to-CAD tracing, and true-to-scale
					architectural blueprint &amp; AutoCAD DXF drafting studio.
				</p>
				<p class="td-footer-entity">
					Operated by Lindberg Moore LLC · 2261 Market Street #31560, San Francisco, CA 94114
				</p>
			</div>

					<div class="td-footer-col">
						<div class="td-footer-head">Product</div>
						<a href="/studio">Open CAD Studio</a>
						<a href="/templates">Floor Plan Templates</a>
						<a href="/studio?template=craftsman-2br">2-Bed Craftsman Demo</a>
						<a href="/studio?template=kitchen-remodel">Kitchen Remodel Demo</a>
						<a href="/#pricing">One-Time Pricing</a>
					</div>

			<div class="td-footer-col">
				<div class="td-footer-head">Workflows &amp; Tools</div>
				<a href="/sketch-to-cad">Sketch &amp; Photo to CAD</a>
				<a href="/floor-plan-to-dxf">AutoCAD .DXF Export</a>
				<a href="/two-story-house-plan-maker">2-Story House Plan Maker</a>
				<a href="/adu-floor-plan-maker">ADU Floor Plan Maker</a>
				<a href="/barndominium-floor-plan-maker">Barndominium Plan Maker</a>
				<a href="/basement-floor-plan-maker">Finished Basement Maker</a>
				<a href="/garage-floor-plan-maker">Detached Garage Maker</a>
				<a href="/kitchen-floor-plan-maker">Kitchen Remodel Maker</a>
				<a href="/bathroom-floor-plan-maker">Bathroom Floor Plan Maker</a>
				<a href="/duplex-floor-plan-maker">Duplex Floor Plan Maker</a>
				<a href="/office-floor-plan-maker">Small Office Plan Maker</a>
					<a href="/blueprint-to-3d">2D Blueprint to 3D</a>
					<a href="/floor-plan-to-stl">Floor Plan to 3D Print .STL</a>
					<a href="/material-takeoff-calculator">Material Takeoff Calculator</a>
				<a href="/floor-plan-software-no-subscription">No-Subscription CAD</a>
			</div>

			<div class="td-footer-col">
				<div class="td-footer-head">Transparency</div>
				<a href="/open-source">Open Source (AGPL-3.0)</a>
				<a href="/refunds">14-Day Refund Guarantee</a>
				<a href="/account">Account &amp; License Keys</a>
				<a href="/legal">Terms, Privacy &amp; Notice</a>
			</div>

			<div class="td-footer-col">
				<div class="td-footer-head">Support</div>
				<a href="mailto:anders@truedraftcad.com">anders@truedraftcad.com</a>
				<a href="tel:+12563776675">+1 (256) 377-6675</a>
				<span class="td-footer-note">United States · Direct Support</span>
			</div>
		</div>

		<div class="td-footer-bottom">
			<p class="td-disclaimer">
				<strong>Conceptual Drafting Notice:</strong> TrueDraft CAD generates scaled architectural
				floor plans, CAD files, and material estimates for space planning, renovation design, and
				contractor communication. Verify all measurements on site before construction. Building
				permit submissions in your jurisdiction may require review and a stamp from a licensed
				architect or structural engineer.
			</p>
			<div class="td-copyright mono">© 2026 TrueDraft CAD · AGPL-3.0 Open Source</div>
		</div>
	</div>
</footer>

<style>
	.td-footer {
		background: var(--td-surface);
		border-top: 1px solid var(--td-line);
		padding: 48px 0 36px;
		color: var(--td-ink-secondary);
		font-size: 13.5px;
	}

	.td-footer-grid {
		display: grid;
		grid-template-columns: 2fr 1fr 1fr 1fr 1fr;
		gap: 28px;
		padding-bottom: 32px;
		border-bottom: 1px solid var(--td-line);
	}

	.td-footer-title {
		font-family: var(--font-display);
		font-weight: 700;
		font-size: 16px;
		color: var(--td-ink);
		margin-bottom: 8px;
	}

	.td-footer-desc {
		margin: 0 0 12px;
		max-width: 380px;
		line-height: 1.55;
	}

	.td-footer-entity {
		margin: 0;
		font-size: 12.5px;
		color: var(--td-ink-muted);
	}

	.td-footer-col {
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.td-footer-head {
		font-weight: 600;
		color: var(--td-ink);
		margin-bottom: 4px;
		font-size: 13px;
	}

	.td-footer-col a:hover {
		color: var(--td-accent);
	}

	.td-footer-note {
		font-size: 12.5px;
		color: var(--td-ink-muted);
	}

	.td-footer-bottom {
		padding-top: 24px;
		display: flex;
		flex-direction: column;
		gap: 12px;
	}

	.td-disclaimer {
		margin: 0;
		font-size: 12.5px;
		line-height: 1.55;
		color: var(--td-ink-muted);
	}

	.td-copyright {
		font-size: 12px;
		color: var(--td-ink-muted);
	}

	@media (max-width: 960px) {
		.td-footer-grid {
			grid-template-columns: 1fr 1fr;
		}
	}

	@media (max-width: 520px) {
		.td-footer-grid {
			grid-template-columns: 1fr;
		}
	}
</style>
