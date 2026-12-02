<script lang="ts">
	import { onMount } from 'svelte';
	import SiteHeader from '#lib/components/SiteHeader.svelte';
	import SiteFooter from '#lib/components/SiteFooter.svelte';
	import type { LicenseStatus } from '#lib/cad/types.js';

	interface LicenseRecord {
		id: string;
		email: string;
		tier: string;
		status: string;
		ai_traces_limit: number;
		ai_traces_used: number;
		created_at: string;
	}

	interface ProjectRow {
		id: string;
		name: string;
		updated_at: string;
	}

	let user = $state<{ id: string; email: string } | null>(null);
	let license = $state<LicenseStatus | null>(null);
	let allLicenses = $state<LicenseRecord[]>([]);
	let projects = $state<ProjectRow[]>([]);
	let loading = $state(true);

	// Passwordless email code sign-in
	let emailInput = $state('');
	let codeInput = $state('');
	let challenge = $state('');
	let authBusy = $state(false);
	let authError = $state('');

	// License key activation
	let keyInput = $state('');
	let keyBusy = $state(false);
	let keyMessage = $state('');
	let keyError = $state('');

	function getStoredKey(): string {
		if (typeof window === 'undefined') return '';
		return localStorage.getItem('truedraft_license_key') ?? '';
	}

	async function loadAccount() {
		loading = true;
		try {
			const storedKey = getStoredKey();
			const headers: Record<string, string> = {};
			if (storedKey) headers['x-license-key'] = storedKey;

			const res = await fetch('/api/license', { headers });
			if (res.ok) {
				const data = (await res.json()) as {
					user: { id: string; email: string } | null;
					license: LicenseStatus;
					allLicenses: LicenseRecord[];
				};
				user = data.user;
				license = data.license;
				allLicenses = data.allLicenses ?? [];
			}

			if (user) {
				const pRes = await fetch('/api/projects', { credentials: 'include' });
				if (pRes.ok) {
					const pData = (await pRes.json()) as { projects?: ProjectRow[] };
					projects = pData.projects ?? [];
				}
			} else {
				projects = [];
			}
		} finally {
			loading = false;
		}
	}

	onMount(() => {
		loadAccount();
	});

	async function sendSignInCode(e: SubmitEvent) {
		e.preventDefault();
		authBusy = true;
		authError = '';
		try {
			const res = await fetch('/.auth/code', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ email: emailInput.trim() })
			});
			const data = (await res.json().catch(() => ({}))) as { challenge?: string; detail?: string };
			if (!res.ok || !data.challenge) {
				throw new Error(data.detail ?? 'Could not send sign-in code. Please try again.');
			}
			challenge = data.challenge;
		} catch (err) {
			authError = (err as Error).message;
		} finally {
			authBusy = false;
		}
	}

	async function verifySignInCode(e: SubmitEvent) {
		e.preventDefault();
		authBusy = true;
		authError = '';
		try {
			const res = await fetch('/.auth/verify', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ challenge, code: codeInput.trim() })
			});
			const data = (await res.json().catch(() => ({}))) as { detail?: string };
			if (!res.ok) {
				throw new Error(data.detail ?? 'Invalid or expired code. Please try again.');
			}
			window.location.assign('/account');
		} catch (err) {
			authError = (err as Error).message;
		} finally {
			authBusy = false;
		}
	}

	async function activateKey(e: SubmitEvent) {
		e.preventDefault();
		keyBusy = true;
		keyMessage = '';
		keyError = '';
		try {
			const cleaned = keyInput.trim().toUpperCase();
			const res = await fetch('/api/license', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ licenseKey: cleaned })
			});
			const data = (await res.json().catch(() => ({}))) as {
				ok?: boolean;
				license?: LicenseStatus;
				error?: string;
			};
			if (!res.ok || !data.ok) {
				throw new Error(data.error ?? 'License key not found.');
			}
			localStorage.setItem('truedraft_license_key', cleaned);
			keyMessage = `Activated ${data.license?.tier.toUpperCase()} license on this browser.`;
			keyInput = '';
			await loadAccount();
		} catch (err) {
			keyError = (err as Error).message;
		} finally {
			keyBusy = false;
		}
	}
</script>

<svelte:head>
	<title>Account &amp; Licenses — TrueDraft CAD</title>
	<link rel="canonical" href="https://www.truedraftcad.com/account" />
</svelte:head>

<SiteHeader active="account" />

<main class="page">
	<div class="td-container">
		<div class="page-head">
			<div>
				<h1>Account &amp; Licenses</h1>
				<p class="muted">
					Sign in with a one-time email code to access your TrueDraft CAD licenses and cloud-saved
					floor plans on any device.
				</p>
			</div>
			<a href="/studio" class="btn btn-primary">Open CAD Studio</a>
		</div>

		{#if loading}
			<div class="panel">Loading account status…</div>
		{:else}
			<div class="grid">
				<section class="panel">
					<h2>Email Sign-In (Passwordless)</h2>
					{#if user}
						<div class="signed-in-box">
							<div>
								<div class="label">Signed in as</div>
								<div class="mono email">{user.email}</div>
							</div>
							<form method="POST" action="/.auth/sign-out?next=/account">
								<button type="submit" class="btn btn-sm">Sign out</button>
							</form>
						</div>
					{:else if !challenge}
						<p class="muted">
							Enter the email you used at checkout (or any email for cloud project saving). We'll
							send a 6-digit sign-in code.
						</p>
						<form onsubmit={sendSignInCode} class="form">
							<label class="field">
								<span>Email address</span>
								<input
									type="email"
									bind:value={emailInput}
									required
									autocomplete="email"
									placeholder="you@example.com"
								/>
							</label>
							<button type="submit" class="btn btn-primary" disabled={authBusy}>
								{authBusy ? 'Sending code…' : 'Send 6-Digit Code'}
							</button>
						</form>
					{:else}
						<p class="muted">
							Enter the 6-digit code sent to <strong>{emailInput}</strong>.
						</p>
						<form onsubmit={verifySignInCode} class="form">
							<label class="field">
								<span>6-digit verification code</span>
								<input
									type="text"
									inputmode="numeric"
									autocomplete="one-time-code"
									maxlength="6"
									bind:value={codeInput}
									required
									class="mono"
									placeholder="123456"
								/>
							</label>
							<div class="row">
								<button type="submit" class="btn btn-primary" disabled={authBusy}>
									{authBusy ? 'Verifying…' : 'Verify & Sign In'}
								</button>
								<button
									type="button"
									class="btn"
									onclick={() => {
										challenge = '';
										codeInput = '';
										authError = '';
									}}
								>
									Use different email
								</button>
							</div>
						</form>
					{/if}
					{#if authError}
						<p class="err" role="alert">{authError}</p>
					{/if}
				</section>

				<section class="panel">
					<h2>Active License</h2>
					{#if license?.licensed}
						<div class="license-card active">
							<div class="license-tier">{license.tier.toUpperCase()} LICENSE ACTIVE</div>
							<div class="mono license-key">{license.licenseKey}</div>
							<div class="license-meta">
								<span>AI Sketch Traces: {license.aiTracesUsed} / {license.aiTracesLimit}</span>
								{#if license.email}
									<span>Issued to: {license.email}</span>
								{/if}
							</div>
						</div>
					{:else}
						<div class="license-card">
							<div class="license-tier">FREE EDITION</div>
							<p class="muted" style="margin: 6px 0 12px;">
								Draw full 2D/3D floor plans free. Unlock unwatermarked True-to-Scale PDFs, AutoCAD
								DXF &amp; 3D OBJ with a one-time license.
							</p>
							<a href="/#pricing" class="btn btn-primary btn-sm">View One-Time Licenses</a>
						</div>
					{/if}

					<div class="divider"></div>

					<h3>Activate a License Key</h3>
					<form onsubmit={activateKey} class="inline-form">
						<input
							type="text"
							bind:value={keyInput}
							placeholder="TD-PRO-XXXX-XXXX"
							class="mono"
							required
						/>
						<button type="submit" class="btn" disabled={keyBusy}>
							{keyBusy ? 'Checking…' : 'Activate'}
						</button>
					</form>
					{#if keyMessage}<p class="ok">{keyMessage}</p>{/if}
					{#if keyError}<p class="err" role="alert">{keyError}</p>{/if}
				</section>
			</div>

			{#if allLicenses.length > 0}
				<section class="panel" style="margin-top: 24px;">
					<h2>Your Licenses</h2>
					<div class="table-wrap">
						<table>
							<thead>
								<tr>
									<th>License Key</th>
									<th>Tier</th>
									<th>Status</th>
									<th>AI Traces</th>
									<th>Issued</th>
								</tr>
							</thead>
							<tbody>
								{#each allLicenses as lic}
									<tr>
										<td class="mono">{lic.id}</td>
										<td style="text-transform: uppercase; font-weight: 600;">{lic.tier}</td>
										<td>{lic.status}</td>
										<td class="mono">{lic.ai_traces_used} / {lic.ai_traces_limit}</td>
										<td class="mono">{lic.created_at.slice(0, 10)}</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				</section>
			{/if}

			{#if projects.length > 0}
				<section class="panel" style="margin-top: 24px;">
					<h2>Cloud-Saved Floor Plans</h2>
					<div class="table-wrap">
						<table>
							<thead>
								<tr>
									<th>Project Name</th>
									<th>Last Saved</th>
									<th></th>
								</tr>
							</thead>
							<tbody>
								{#each projects as p}
									<tr>
										<td><strong>{p.name}</strong></td>
										<td class="mono">{p.updated_at}</td>
										<td style="text-align: right;">
											<a href="/studio?project={encodeURIComponent(p.id)}" class="btn btn-sm">
												Open in Studio
											</a>
										</td>
									</tr>
								{/each}
							</tbody>
						</table>
					</div>
				</section>
			{/if}
		{/if}
	</div>
</main>

<SiteFooter />

<style>
	.page {
		padding: 48px 0 80px;
	}

	.page-head {
		display: flex;
		justify-content: space-between;
		align-items: flex-end;
		gap: 20px;
		margin-bottom: 28px;
		flex-wrap: wrap;
	}

	h1 {
		font-size: 32px;
		margin-bottom: 6px;
	}

	h2 {
		font-size: 18px;
		margin-bottom: 12px;
	}

	h3 {
		font-size: 14px;
		margin: 0 0 10px;
	}

	.muted {
		color: var(--td-ink-secondary);
		font-size: 14px;
		margin: 0 0 16px;
	}

	.grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 24px;
	}

	.panel {
		background: var(--td-surface);
		border: 1px solid var(--td-line);
		padding: 24px;
	}

	.signed-in-box {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: 16px;
		padding: 14px 16px;
		background: var(--td-bg);
		border: 1px solid var(--td-line);
	}

	.label {
		font-size: 12px;
		color: var(--td-ink-muted);
	}

	.email {
		font-weight: 600;
		font-size: 14px;
	}

	.form {
		display: flex;
		flex-direction: column;
		gap: 14px;
	}

	.field {
		display: flex;
		flex-direction: column;
		gap: 6px;
		font-size: 13.5px;
		font-weight: 500;
	}

	input {
		border: 1px solid var(--td-line-strong);
		border-radius: var(--radius-md);
		padding: 9px 12px;
		background: #fff;
		color: var(--td-ink);
	}

	.row {
		display: flex;
		gap: 10px;
		flex-wrap: wrap;
	}

	.license-card {
		padding: 16px;
		border: 1px solid var(--td-line);
		background: var(--td-bg);
	}

	.license-card.active {
		border-color: var(--td-accent-border);
		background: var(--td-accent-soft);
	}

	.license-tier {
		font-family: var(--font-display);
		font-weight: 700;
		font-size: 13px;
		letter-spacing: 0.04em;
		color: var(--td-accent);
	}

	.license-key {
		font-size: 18px;
		font-weight: 600;
		margin: 6px 0;
		color: var(--td-ink);
	}

	.license-meta {
		display: flex;
		gap: 16px;
		flex-wrap: wrap;
		font-size: 12.5px;
		color: var(--td-ink-secondary);
	}

	.divider {
		height: 1px;
		background: var(--td-line);
		margin: 20px 0;
	}

	.inline-form {
		display: flex;
		gap: 8px;
	}

	.inline-form input {
		flex: 1;
	}

	.err {
		color: var(--td-danger);
		font-size: 13px;
		margin: 10px 0 0;
	}

	.ok {
		color: var(--td-success);
		font-size: 13px;
		margin: 10px 0 0;
	}

	.table-wrap {
		overflow-x: auto;
	}

	table {
		width: 100%;
		border-collapse: collapse;
		font-size: 14px;
	}

	th,
	td {
		text-align: left;
		padding: 10px 12px;
		border-bottom: 1px solid var(--td-line);
	}

	th {
		font-size: 12px;
		color: var(--td-ink-muted);
		font-weight: 600;
	}

	@media (max-width: 820px) {
		.grid {
			grid-template-columns: 1fr;
		}
	}
</style>
