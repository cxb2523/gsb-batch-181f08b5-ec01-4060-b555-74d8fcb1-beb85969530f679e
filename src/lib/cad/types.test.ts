import { describe, expect, it } from 'vitest';
import { PRICING_TIERS } from './types.js';

describe('PRICING_TIERS invariants', () => {
	it('preserves honest one-time pricing, full-format single tier, and badges for all 3 tiers', () => {
		expect(PRICING_TIERS.map((t) => t.tier)).toEqual(['single', 'pro', 'studio']);

		const single = PRICING_TIERS.find((t) => t.tier === 'single')!;
		const pro = PRICING_TIERS.find((t) => t.tier === 'pro')!;
		const studio = PRICING_TIERS.find((t) => t.tier === 'studio')!;

		expect(single.priceUsd).toBe(9);
		expect(single.compareAtUsd).toBeUndefined();
		expect(single.includesDxfObj).toBe(true);
		expect(single.unlimitedProjects).toBe(false);
		expect(single.badge).toBeTruthy();

		expect(pro.priceUsd).toBe(29);
		expect(pro.compareAtUsd).toBeUndefined();
		expect(pro.includesDxfObj).toBe(true);
		expect(pro.unlimitedProjects).toBe(true);
		expect(pro.badge).toContain('Most Popular');

		expect(studio.priceUsd).toBe(79);
		expect(studio.compareAtUsd).toBeUndefined();
		expect(studio.includesDxfObj).toBe(true);
		expect(studio.badge).toBeTruthy();
	});
});
