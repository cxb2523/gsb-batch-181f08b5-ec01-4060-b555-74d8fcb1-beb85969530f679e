import type { RequestHandler } from './$types';

const ROUTES: Array<{ path: string; priority: string }> = [
	{ path: '/', priority: '1.0' },
	{ path: '/studio', priority: '0.9' },
	{ path: '/templates', priority: '0.9' },
	{ path: '/sketch-to-cad', priority: '0.85' },
	{ path: '/floor-plan-to-dxf', priority: '0.85' },
	{ path: '/two-story-house-plan-maker', priority: '0.85' },
	{ path: '/adu-floor-plan-maker', priority: '0.85' },
	{ path: '/barndominium-floor-plan-maker', priority: '0.85' },
	{ path: '/basement-floor-plan-maker', priority: '0.85' },
	{ path: '/garage-floor-plan-maker', priority: '0.85' },
	{ path: '/kitchen-floor-plan-maker', priority: '0.85' },
	{ path: '/bathroom-floor-plan-maker', priority: '0.85' },
	{ path: '/duplex-floor-plan-maker', priority: '0.85' },
	{ path: '/office-floor-plan-maker', priority: '0.85' },
		{ path: '/blueprint-to-3d', priority: '0.85' },
		{ path: '/floor-plan-to-stl', priority: '0.85' },
		{ path: '/material-takeoff-calculator', priority: '0.85' },
	{ path: '/floor-plan-software-no-subscription', priority: '0.85' },
	{ path: '/open-source', priority: '0.6' },
	{ path: '/refunds', priority: '0.5' },
	{ path: '/account', priority: '0.5' },
	{ path: '/legal', priority: '0.4' }
];

export const GET: RequestHandler = () => {
	const urls = ROUTES.map(
		({ path, priority }) =>
			`  <url><loc>https://www.truedraftcad.com${path}</loc><priority>${priority}</priority></url>`
	).join('\n');
	const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
	return new Response(xml, {
		headers: {
			'content-type': 'application/xml; charset=utf-8',
			'cache-control': 'public, max-age=3600'
		}
	});
};
