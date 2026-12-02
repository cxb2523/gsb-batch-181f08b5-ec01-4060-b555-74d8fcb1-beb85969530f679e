<script lang="ts">
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';

	let email = $state('');
	let licenseKey = $state('');
	let reason = $state('');
	let busy = $state(false);
	let error = $state('');
	let submittedMessage = $state('');

	async function submitRefund(e: SubmitEvent) {
		e.preventDefault();
		busy = true;
		error = '';
		submittedMessage = '';
		try {
			const res = await fetch('/api/refund', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({
					email: email.trim(),
					licenseKey: licenseKey.trim() || undefined,
					reason: reason.trim() || undefined
				})
			});
			const data = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				message?: string;
				error?: string;
			};
			if (!res.ok || !data.ok) {
				throw new Error(data.error ?? 'Could not submit refund request. Please email anders@truedraftcad.com.');
			}
			submittedMessage =
				data.message ?? 'Your refund request has been logged and will be issued promptly.';
			email = '';
			licenseKey = '';
			reason = '';
		} catch (err) {
			error = (err as Error).message;
		} finally {
			busy = false;
		}
	}
</script>

<svelte:head>
	<title>14-Day Refund Guarantee — TrueDraft CAD</title>
	<meta
		name="description"
		content="Simple 14-day 100% no-questions-asked refund guarantee for TrueDraft CAD licenses. Submit your refund online in seconds."
	/>
	<link rel="canonical" href="https://www.truedraftcad.com/refunds" />
</svelte:head>

<SiteHeader active="refunds" />

<main class="page">
	<div class="td-container narrow">
		<div class="header-block">
			<h1>14-Day Money-Back Guarantee</h1>
			<p class="lead">
				If TrueDraft CAD doesn't fit your floor plan project for any reason within 14 days of
				purchase, we issue a full 100% refund to your original payment method. No hoops, no phone
				retention scripts, no hidden cancellation fees.
			</p>
		</div>

		<div class="panel">
			<h2>Request a Refund</h2>
			<p class="muted">
				Enter the email you used at Stripe Checkout (and optionally your license key). Refunds are
				processed promptly back to your card via Stripe and typically post in 3–5 business days.
			</p>

			{#if submittedMessage}
				<div class="alert success" role="status">{submittedMessage}</div>
			{/if}

			{#if error}
				<div class="alert danger" role="alert">{error}</div>
			{/if}

			<form onsubmit={submitRefund} class="form">
				<label class="field">
					<span>Checkout Email Address *</span>
					<input
						type="email"
						bind:value={email}
						required
						placeholder="you@example.com"
						autocomplete="email"
					/>
				</label>

				<label class="field">
					<span>License Key or Order ID (optional)</span>
					<input
						type="text"
						bind:value={licenseKey}
						placeholder="TD-PRO-XXXX-XXXX"
						class="mono"
					/>
				</label>

				<label class="field">
					<span>Reason (optional — helps us improve TrueDraft CAD)</span>
					<textarea
						bind:value={reason}
						rows="3"
						placeholder="What didn't work for your project?"
					></textarea>
				</label>

				<button type="submit" class="btn btn-primary" disabled={busy}>
					{busy ? 'Submitting request…' : 'Request Full Refund'}
				</button>
			</form>
		</div>

		<div class="direct-help">
			<div>
				<strong>Prefer email or phone?</strong>
				<p class="muted">
					Email <a href="mailto:anders@truedraftcad.com" class="link">anders@truedraftcad.com</a>
					with your receipt email or call <a href="tel:+12563776675" class="link">+1 (256) 377-6675</a>.
				</p>
			</div>
			<div class="mono note">Zero subscriptions · Nothing ever auto-renews</div>
		</div>
	</div>
</main>

<SiteFooter />

<style>
	.page {
		padding: 56px 0 80px;
	}

	.narrow {
		max-width: 720px;
	}

	.header-block {
		margin-bottom: 32px;
	}

	h1 {
		font-size: clamp(28px, 4vw, 38px);
		margin-bottom: 12px;
	}

	h2 {
		font-size: 20px;
		margin-bottom: 8px;
	}

	.lead {
		font-size: 16px;
		color: var(--td-ink-secondary);
		margin: 0;
	}

	.muted {
		color: var(--td-ink-secondary);
		font-size: 14px;
		margin: 0 0 20px;
	}

	.panel {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		padding: 28px;
	}

	.form {
		display: flex;
		flex-direction: column;
		gap: 16px;
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 13.5px;
		font-weight: 500;
	}

	.field input,
	.field textarea {
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-md);
		padding: 10px 12px;
		background: #ffffff;
		color: var(--td-ink);
	}

	.field input:focus,
	.field textarea:focus {
		outline: 2px solid var(--td-accent);
		outline-offset: -1px;
		border-color: var(--td-accent);
	}

	.alert {
		padding: 12px 14px;
		border-radius: var(--radius-md);
		font-size: 14px;
		margin-bottom: 16px;
	}

	.alert.success {
		background: var(--td-success-soft);
		border: 1px solid #bbf7d0;
		color: var(--td-success);
	}

	.alert.danger {
		background: var(--td-danger-soft);
		border: 1px solid #fecaca;
		color: var(--td-danger);
	}

	.direct-help {
		margin-top: 24px;
		padding: 20px 24px;
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 16px;
		flex-wrap: wrap;
	}

	.direct-help p {
		margin: 4px 0 0;
	}

	.link {
		color: var(--td-accent);
		text-decoration: underline;
	}

	.note {
		font-size: 12px;
		color: var(--td-ink-muted);
	}
</style>
