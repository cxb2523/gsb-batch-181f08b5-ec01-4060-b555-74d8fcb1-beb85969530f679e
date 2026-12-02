import { describe, expect, it } from 'vitest';
import { normalizeUtmInput } from './utm';

describe('normalizeUtmInput', () => {
	it('accepts snake_case UTM keys from analytics capture', () => {
		const result = normalizeUtmInput({
			utm_source: 'google',
			utm_medium: 'cpc',
			utm_campaign: 'room_planner',
			utm_term: 'living room floor plan',
			utm_device: 'm',
			gclid: 'Cj0KCQtest123',
			landing_path: '/',
			session_id: 'sid_abc'
		});

		expect(result).toEqual({
			source: 'google',
			medium: 'cpc',
			campaign: 'room_planner',
			term: 'living room floor plan',
			device: 'm',
			gclid: 'Cj0KCQtest123',
			landingPath: '/',
			sessionId: 'sid_abc'
		});
	});

	it('accepts camelCase UTM keys and prefers non-empty values', () => {
		const result = normalizeUtmInput({
			source: 'bing',
			medium: 'cpc',
			campaign: 'sketch_to_cad',
			term: 'sketch to cad',
			device: 'c',
			gclid: 'gclid_999',
			landingPath: '/studio',
			sessionId: 'sid_xyz'
		});

		expect(result).toEqual({
			source: 'bing',
			medium: 'cpc',
			campaign: 'sketch_to_cad',
			term: 'sketch to cad',
			device: 'c',
			gclid: 'gclid_999',
			landingPath: '/studio',
			sessionId: 'sid_xyz'
		});
	});

	it('falls back to snake_case when camelCase is blank or missing', () => {
		const result = normalizeUtmInput({
			source: '   ',
			utm_source: 'google',
			utm_campaign: 'remodel_planner',
			sessionId: 'sid_mixed'
		});

		expect(result.source).toBe('google');
		expect(result.campaign).toBe('remodel_planner');
		expect(result.sessionId).toBe('sid_mixed');
		expect(result.medium).toBeNull();
	});

	it('returns all nulls for null or undefined input', () => {
		expect(normalizeUtmInput(null)).toEqual({
			source: null,
			medium: null,
			campaign: null,
			term: null,
			device: null,
			gclid: null,
			landingPath: null,
			sessionId: null
		});
	});
});
