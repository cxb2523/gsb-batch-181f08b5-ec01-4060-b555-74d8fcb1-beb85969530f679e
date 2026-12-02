import { DEFAULT_CEILING_HEIGHT_M, DEFAULT_SLAB_THICKNESS_M } from './levels';
import { getSymbolById } from './symbols';
import {
	DEFAULT_LAYERS,
	METERS_PER_FOOT,
	type CustomDimension,
	type Fixture,
	type FloorLevel,
	type FloorMaterial,
	type FloorPlan,
	type Opening,
	type OpeningKind,
	type RoomOverride,
	type Wall
} from './types';

const FT = METERS_PER_FOOT;
const EXT_THICK = 0.1524; // 6"
const INT_THICK = 0.1143; // 4.5"
const WALL_H = 2.7432; // 9'-0"

function ft(n: number): number {
	return n * FT;
}

function makeWall(
	id: string,
	x1Ft: number,
	y1Ft: number,
	x2Ft: number,
	y2Ft: number,
	exterior = false
): Wall {
	return {
		id,
		x1: ft(x1Ft),
		y1: ft(y1Ft),
		x2: ft(x2Ft),
		y2: ft(y2Ft),
		thickness: exterior ? EXT_THICK : INT_THICK,
		height: WALL_H,
		exterior,
		material: 'drywall'
	};
}

function makeOpening(
	id: string,
	wallId: string,
	kind: OpeningKind,
	t: number,
	widthFt: number,
	opts?: { heightFt?: number; sillFt?: number; swingDir?: 1 | -1; swingSide?: 1 | -1; tag?: string }
): Opening {
	const isWindow = kind.startsWith('window_');
	return {
		id,
		wallId,
		kind,
		t,
		width: ft(widthFt),
		height: ft(opts?.heightFt ?? (isWindow ? 4.5 : 6.833)),
		sillHeight: ft(opts?.sillFt ?? (isWindow ? 3 : 0)),
		swingDir: opts?.swingDir ?? 1,
		swingSide: opts?.swingSide ?? 1,
		tag: opts?.tag
	};
}

function makeFixture(
	id: string,
	symbolId: string,
	xFt: number,
	yFt: number,
	rotationDeg = 0
): Fixture {
	const sym = getSymbolById(symbolId);
	return {
		id,
		symbolId,
		x: ft(xFt),
		y: ft(yFt),
		rotationDeg,
		width: sym?.defaultWidth ?? 0.9,
		depth: sym?.defaultDepth ?? 0.9,
		height: sym?.defaultHeight ?? 0.9,
		elevation: sym?.defaultElevation
	};
}

function makeRoom(
	key: string,
	anchorXFt: number,
	anchorYFt: number,
	name: string,
	floorMaterial: FloorMaterial
): RoomOverride {
	return {
		centroidKey: key,
		anchor: { x: ft(anchorXFt), y: ft(anchorYFt) },
		name,
		floorMaterial
	};
}

function makeDim(
	id: string,
	x1Ft: number,
	y1Ft: number,
	x2Ft: number,
	y2Ft: number,
	offsetFt: number
): CustomDimension {
	return {
		id,
		x1: ft(x1Ft),
		y1: ft(y1Ft),
		x2: ft(x2Ft),
		y2: ft(y2Ft),
		offset: ft(offsetFt)
	};
}

export function createBlankPlan(name = 'Untitled Floor Plan'): FloorPlan {
	const today = new Date().toISOString().slice(0, 10);
	return {
		version: 1,
		id: `plan_${Date.now().toString(36)}`,
		name,
		units: 'imperial',
		scale: '1/4"=1\'',
		sheetSize: 'tabloid',
		projectMeta: {
			address: '',
			clientName: '',
			drawnBy: 'TrueDraft CAD',
			firmName: '',
			sheetNumber: 'A1.0',
			revision: 'Rev 0',
			date: today,
			notes: 'All dimensions to wall centerlines unless noted. Verify field conditions prior to construction.',
			northAngleDeg: 0
		},
		walls: [],
		openings: [],
		fixtures: [],
		rooms: [],
		dimensions: [],
		annotations: [],
		underlay: null,
		layers: { ...DEFAULT_LAYERS }
	};
}

// ======================== TEMPLATE 1: 2-BR CRAFTSMAN COTTAGE ========================

function buildCraftsman2BR(): FloorPlan {
	const plan = createBlankPlan('2-Bedroom Craftsman Cottage');
	plan.id = 'tpl_craftsman_2br';
	plan.projectMeta.sheetNumber = 'A1.1';
	plan.projectMeta.notes = '2-Bedroom Craftsman Cottage — approx. 1,176 sq ft net living area.';

	plan.walls = [
		// Exterior perimeter (42' x 28')
		makeWall('w_ext_n', 0, 0, 42, 0, true),
		makeWall('w_ext_e', 42, 0, 42, 28, true),
		makeWall('w_ext_s', 42, 28, 0, 28, true),
		makeWall('w_ext_w', 0, 28, 0, 0, true),
		// Main horizontal spine at y = 14
		makeWall('w_int_spine', 0, 14, 42, 14, false),
		// Living / Kitchen divider (x = 18, y: 0..14)
		makeWall('w_int_lk', 18, 0, 18, 14, false),
		// Primary Bed east wall (x = 14, y: 14..28)
		makeWall('w_int_pb_e', 14, 14, 14, 28, false),
		// Hallway south wall (y = 18, x: 14..28)
		makeWall('w_int_hall_s', 14, 18, 28, 18, false),
		// Bath divider (x = 22, y: 18..28)
		makeWall('w_int_baths', 22, 18, 22, 28, false),
		// Bedroom 2 west wall (x = 28, y: 14..28)
		makeWall('w_int_b2_w', 28, 14, 28, 28, false),
		// Bedroom 2 closet wall (y = 25, x: 28..42)
		makeWall('w_int_closet', 28, 25, 42, 25, false)
	];

	plan.openings = [
		// Doors
		makeOpening('op_d1', 'w_ext_n', 'door_single', 0.12, 3.0, { tag: 'D1' }),
		makeOpening('op_d2', 'w_int_lk', 'opening_arch', 0.5, 8.0, { tag: 'D2' }),
		makeOpening('op_d3', 'w_int_spine', 'opening_arch', 0.5, 4.0, { tag: 'D3' }),
		makeOpening('op_d4', 'w_int_pb_e', 'door_single', 0.16, 2.67, { tag: 'D4' }),
		makeOpening('op_d5', 'w_int_pb_e', 'door_pocket', 0.65, 2.5, { tag: 'D5' }),
		makeOpening('op_d6', 'w_int_hall_s', 'door_single', 0.78, 2.5, { tag: 'D6' }),
		makeOpening('op_d7', 'w_int_b2_w', 'door_single', 0.16, 2.67, { tag: 'D7' }),
		makeOpening('op_d8', 'w_int_closet', 'door_bifold', 0.5, 5.0, { tag: 'D8' }),
		makeOpening('op_d9', 'w_ext_e', 'door_sliding', 0.28, 6.0, { tag: 'D9' }),
		// Windows
		makeOpening('op_w1', 'w_ext_n', 'window_picture', 0.3, 5.0, { tag: 'W1' }),
		makeOpening('op_w2', 'w_ext_n', 'window_double', 0.68, 4.0, { tag: 'W2' }),
		makeOpening('op_w3', 'w_ext_w', 'window_double', 0.25, 4.0, { tag: 'W3' }),
		makeOpening('op_w4', 'w_ext_w', 'window_double', 0.75, 4.0, { tag: 'W4' }),
		makeOpening('op_w5', 'w_ext_s', 'window_double', 0.18, 4.0, { tag: 'W5' }),
		makeOpening('op_w6', 'w_ext_e', 'window_double', 0.7, 4.0, { tag: 'W6' })
	];

	plan.fixtures = [
		// Living Room
		makeFixture('fx_sofa', 'sofa_3seat', 9, 9.5, 180),
		makeFixture('fx_ctable', 'coffee_table', 9, 6.5, 0),
		makeFixture('fx_chair', 'armchair', 3.5, 7, 90),
		makeFixture('fx_fp', 'fireplace', 9, 1.4, 0),
		// Kitchen & Dining
		makeFixture('fx_sink', 'kitchen_sink_double', 28.5, 1.3, 0),
		makeFixture('fx_dw', 'dishwasher', 31.2, 1.3, 0),
		makeFixture('fx_range', 'range_30', 24, 1.4, 0),
		makeFixture('fx_fridge', 'fridge_36', 20.5, 1.6, 0),
		makeFixture('fx_island', 'island_6ft', 26, 6.5, 0),
		makeFixture('fx_dining', 'dining_table_6', 36, 7, 90),
		// Primary Bedroom
		makeFixture('fx_bed1', 'bed_queen', 6.5, 21, 90),
		makeFixture('fx_ns1', 'nightstand', 2.2, 17, 90),
		makeFixture('fx_ns2', 'nightstand', 2.2, 25, 90),
		makeFixture('fx_dress1', 'dresser_6drawer', 10.5, 15.5, 0),
		// Primary Bath
		makeFixture('fx_van1', 'vanity_double_60', 18, 19.3, 0),
		makeFixture('fx_shw1', 'shower_60x36', 18, 26.2, 0),
		makeFixture('fx_wc1', 'toilet', 15.5, 22.8, 90),
		// Hall Bath
		makeFixture('fx_tub2', 'bathtub_60', 25, 26.2, 0),
		makeFixture('fx_van2', 'vanity_single_36', 25, 19.3, 0),
		makeFixture('fx_wc2', 'toilet', 23.4, 22.5, 90),
		// Bedroom 2
		makeFixture('fx_bed2', 'bed_full', 36, 19.5, 270),
		makeFixture('fx_ns3', 'nightstand', 40, 15.8, 270)
	];

	plan.rooms = [
		makeRoom('living', 9, 7, 'Living Room', 'hardwood'),
		makeRoom('kitchen', 30, 7, 'Kitchen & Dining', 'hardwood'),
		makeRoom('hall', 21, 16, 'Hallway', 'hardwood'),
		makeRoom('primary_bed', 7, 21, 'Primary Bedroom', 'carpet'),
		makeRoom('primary_bath', 18, 23, 'Primary Bath', 'tile'),
		makeRoom('hall_bath', 25, 23, 'Hall Bath', 'tile'),
		makeRoom('bed2', 35, 19.5, 'Bedroom 2', 'carpet'),
		makeRoom('closet2', 35, 26.5, 'Walk-In Closet', 'carpet')
	];

	plan.dimensions = [
		makeDim('dim_n', 0, 0, 42, 0, -2.5),
		makeDim('dim_w', 0, 0, 0, 28, -2.5)
	];

	return plan;
}

// ======================== TEMPLATE 2: MODERN KITCHEN REMODEL ========================

function buildKitchenRemodel(): FloorPlan {
	const plan = createBlankPlan('Modern Kitchen & Island Remodel');
	plan.id = 'tpl_kitchen_remodel';
	plan.projectMeta.sheetNumber = 'A1.2';
	plan.projectMeta.notes = 'Kitchen & Island Remodel — 338 sq ft total footprint.';

	plan.walls = [
		// Exterior (26' x 13')
		makeWall('w_ext_n', 0, 0, 26, 0, true),
		makeWall('w_ext_e', 26, 0, 26, 13, true),
		makeWall('w_ext_s', 26, 13, 0, 13, true),
		makeWall('w_ext_w', 0, 13, 0, 0, true),
		// Pantry / Coffee Bar divider from Main Kitchen (x = 6)
		makeWall('w_int_pantry_e', 6, 0, 6, 13, false),
		// Pantry / Coffee Bar horizontal divider (y = 7, x: 0..6)
		makeWall('w_int_pantry_s', 0, 7, 6, 7, false),
		// Kitchen / Breakfast Nook cased opening wall (x = 19)
		makeWall('w_int_nook_w', 19, 0, 19, 13, false)
	];

	plan.openings = [
		makeOpening('op_d1', 'w_int_pantry_e', 'door_pocket', 0.28, 2.5, { tag: 'D1' }),
		makeOpening('op_d2', 'w_int_pantry_e', 'opening_arch', 0.77, 4.0, { tag: 'D2' }),
		makeOpening('op_d3', 'w_int_nook_w', 'opening_arch', 0.5, 9.0, { tag: 'D3' }),
		makeOpening('op_d4', 'w_ext_s', 'door_sliding', 0.85, 5.0, { tag: 'D4' }),
		makeOpening('op_w1', 'w_ext_n', 'window_double', 0.5, 5.0, { tag: 'W1' }),
		makeOpening('op_w2', 'w_ext_e', 'window_picture', 0.5, 6.0, { tag: 'W2' })
	];

	plan.fixtures = [
		// Main Kitchen L-perimeter
		makeFixture('fx_corner', 'cabinet_corner', 7.8, 1.8, 0),
		makeFixture('fx_sink', 'kitchen_sink_double', 12.5, 1.3, 0),
		makeFixture('fx_dw', 'dishwasher', 15.2, 1.3, 0),
		makeFixture('fx_cab1', 'cabinet_base_36', 17.5, 1.3, 0),
		makeFixture('fx_range', 'range_36', 7.4, 5.5, 90),
		makeFixture('fx_fridge', 'fridge_36', 7.5, 9.5, 90),
		// 8ft Island + Bar Stools
		makeFixture('fx_island', 'island_8ft', 13.5, 7.5, 0),
		makeFixture('fx_stool1', 'bar_stool', 11.2, 10.2, 0),
		makeFixture('fx_stool2', 'bar_stool', 13.5, 10.2, 0),
		makeFixture('fx_stool3', 'bar_stool', 15.8, 10.2, 0),
		// Pantry & Bar
		makeFixture('fx_pan1', 'pantry_cabinet', 1.5, 2.2, 90),
		makeFixture('fx_pan2', 'pantry_cabinet', 1.5, 5.0, 90),
		makeFixture('fx_barcab', 'cabinet_base_36', 3.0, 11.6, 180),
		// Breakfast Nook
		makeFixture('fx_nook_tbl', 'dining_table_round', 22.5, 6.5, 0)
	];

	plan.rooms = [
		makeRoom('pantry', 3, 3.5, 'Walk-In Pantry', 'tile'),
		makeRoom('coffee', 3, 10, 'Butler Pantry', 'tile'),
		makeRoom('kitchen', 12.5, 6.5, 'Main Kitchen', 'hardwood'),
		makeRoom('nook', 22.5, 6.5, 'Breakfast Nook', 'hardwood')
	];

	plan.dimensions = [
		makeDim('dim_n', 0, 0, 26, 0, -2.0),
		makeDim('dim_w', 0, 0, 0, 13, -2.0)
	];

	return plan;
}

// ======================== TEMPLATE 3: PRIMARY BATHROOM SUITE ========================

function buildPrimaryBath(): FloorPlan {
	const plan = createBlankPlan('Primary Bathroom Suite');
	plan.id = 'tpl_primary_bath';
	plan.projectMeta.sheetNumber = 'A1.3';
	plan.projectMeta.notes = 'Primary Bathroom Suite — 168 sq ft with wet-zone shower & water closet.';

	plan.walls = [
		// Exterior (16' x 10.5')
		makeWall('w_ext_n', 0, 0, 16, 0, true),
		makeWall('w_ext_e', 16, 0, 16, 10.5, true),
		makeWall('w_ext_s', 16, 10.5, 0, 10.5, true),
		makeWall('w_ext_w', 0, 10.5, 0, 0, true),
		// Walk-In Closet east wall (x = 4.5)
		makeWall('w_int_wic', 4.5, 0, 4.5, 10.5, false),
		// Wet zone west wall (x = 12.5)
		makeWall('w_int_wet', 12.5, 0, 12.5, 10.5, false),
		// Shower / Water Closet divider (y = 5.5, x: 12.5..16)
		makeWall('w_int_wc_n', 12.5, 5.5, 16, 5.5, false)
	];

	plan.openings = [
		makeOpening('op_d1', 'w_ext_s', 'door_single', 0.45, 2.67, { tag: 'D1' }),
		makeOpening('op_d2', 'w_int_wic', 'door_pocket', 0.5, 2.5, { tag: 'D2' }),
		makeOpening('op_d3', 'w_int_wet', 'door_single', 0.26, 2.33, { tag: 'D3' }),
		makeOpening('op_d4', 'w_int_wet', 'door_pocket', 0.76, 2.33, { tag: 'D4' }),
		makeOpening('op_w1', 'w_ext_n', 'window_casement', 0.52, 4.0, { tag: 'W1' }),
		makeOpening('op_w2', 'w_ext_e', 'window_casement', 0.75, 2.5, { tag: 'W2' })
	];

	plan.fixtures = [
		makeFixture('fx_vanity', 'vanity_double_72', 8.5, 1.3, 0),
		makeFixture('fx_tub', 'freestanding_tub', 8.5, 8.2, 0),
		makeFixture('fx_linen', 'linen_tower', 5.6, 8.8, 90),
		makeFixture('fx_shower', 'shower_36x36', 14.2, 2.7, 0),
		makeFixture('fx_toilet', 'toilet', 14.5, 8.2, 270),
		makeFixture('fx_ward', 'wardrobe', 1.3, 5.2, 90)
	];

	plan.rooms = [
		makeRoom('wic', 2.25, 5.25, 'Walk-In Closet', 'carpet'),
		makeRoom('main_bath', 8.5, 5.25, 'Primary Bath', 'tile'),
		makeRoom('shower', 14.25, 2.75, 'Walk-In Shower', 'tile'),
		makeRoom('wc', 14.25, 8, 'Water Closet', 'tile')
	];

	plan.dimensions = [
		makeDim('dim_n', 0, 0, 16, 0, -1.8),
		makeDim('dim_w', 0, 0, 0, 10.5, -1.8)
	];

	return plan;
}

// ======================== TEMPLATE 4: BACKYARD ADU STUDIO ========================

function buildBackyardADU(): FloorPlan {
	const plan = createBlankPlan('Backyard ADU Studio');
	plan.id = 'tpl_backyard_adu';
	plan.projectMeta.sheetNumber = 'A1.4';
	plan.projectMeta.notes = 'Detached Backyard ADU Studio — 540 sq ft.';

	plan.walls = [
		// Exterior (30' x 18')
		makeWall('w_ext_n', 0, 0, 30, 0, true),
		makeWall('w_ext_e', 30, 0, 30, 18, true),
		makeWall('w_ext_s', 30, 18, 0, 18, true),
		makeWall('w_ext_w', 0, 18, 0, 0, true),
		// Studio / Service vertical wall (x = 18)
		makeWall('w_int_mid', 18, 0, 18, 18, false),
		// Kitchenette / Bath horizontal wall (y = 9, x: 18..30)
		makeWall('w_int_kb', 18, 9, 30, 9, false),
		// Bath / Laundry divider (x = 26, y: 9..18)
		makeWall('w_int_bl', 26, 9, 26, 18, false)
	];

	plan.openings = [
		makeOpening('op_d1', 'w_ext_s', 'door_sliding', 0.68, 6.0, { tag: 'D1' }),
		makeOpening('op_d2', 'w_int_mid', 'opening_arch', 0.25, 6.0, { tag: 'D2' }),
		makeOpening('op_d3', 'w_int_mid', 'door_single', 0.72, 2.5, { tag: 'D3' }),
		makeOpening('op_d4', 'w_int_kb', 'door_bifold', 0.83, 3.0, { tag: 'D4' }),
		makeOpening('op_w1', 'w_ext_n', 'window_picture', 0.3, 5.0, { tag: 'W1' }),
		makeOpening('op_w2', 'w_ext_w', 'window_double', 0.5, 4.0, { tag: 'W2' }),
		makeOpening('op_w3', 'w_ext_e', 'window_double', 0.25, 3.5, { tag: 'W3' })
	];

	plan.fixtures = [
		// Studio Living / Sleeping
		makeFixture('fx_bed', 'bed_queen', 5, 5, 90),
		makeFixture('fx_ns', 'nightstand', 1.8, 1.8, 90),
		makeFixture('fx_sofa', 'sofa_loveseat', 11, 13.5, 180),
		makeFixture('fx_ct', 'coffee_table', 11, 10.5, 0),
		makeFixture('fx_desk', 'desk_60', 4, 15.5, 180),
		makeFixture('fx_ochair', 'office_chair', 4, 13.2, 0),
		// Kitchenette
		makeFixture('fx_ksink', 'kitchen_sink_single', 23, 1.3, 0),
		makeFixture('fx_krange', 'range_30', 26, 1.4, 0),
		makeFixture('fx_kfridge', 'fridge_30', 28.5, 1.6, 0),
		makeFixture('fx_ktbl', 'dining_table_round', 24, 5.8, 0),
		// Full Bath
		makeFixture('fx_shw', 'shower_60x36', 22, 16.2, 0),
		makeFixture('fx_van', 'vanity_single_36', 22, 10.3, 0),
		makeFixture('fx_wc', 'toilet', 19.5, 13.5, 90),
		// Laundry Closet
		makeFixture('fx_wash', 'washer', 28, 11.5, 270),
		makeFixture('fx_dry', 'dryer', 28, 14.2, 270),
		makeFixture('fx_wh', 'water_heater', 28, 16.6, 0)
	];

	plan.rooms = [
		makeRoom('studio', 9, 9, 'Living & Sleeping Studio', 'hardwood'),
		makeRoom('kitchenette', 24, 4.5, 'Kitchenette', 'tile'),
		makeRoom('bath', 22, 13.5, 'Full Bath', 'tile'),
		makeRoom('laundry', 28, 13.5, 'Laundry Closet', 'tile')
	];

	plan.dimensions = [
		makeDim('dim_n', 0, 0, 30, 0, -2.0),
		makeDim('dim_w', 0, 0, 0, 18, -2.0)
	];

	return plan;
}

// ======================== TEMPLATE 5: 3-BEDROOM RANCH HOME ========================

function buildRanch3BR(): FloorPlan {
	const plan = createBlankPlan('3-Bedroom Ranch Home');
	plan.id = 'tpl_ranch_3br';
	plan.projectMeta.sheetNumber = 'A1.5';
	plan.projectMeta.notes = 'Single-Story 3-Bedroom Ranch Home with 2-Car Garage — 1,740 sq ft.';

	plan.walls = [
		// Exterior perimeter (58' x 30')
		makeWall('w_ext_n', 0, 0, 58, 0, true),
		makeWall('w_ext_e', 58, 0, 58, 30, true),
		makeWall('w_ext_s', 58, 30, 0, 30, true),
		makeWall('w_ext_w', 0, 30, 0, 0, true),
		// Left wing vertical wall (x = 14)
		makeWall('w_int_left', 14, 0, 14, 30, false),
		// Primary Suite / Bath divider (y = 13, x: 0..14)
		makeWall('w_int_pb_n', 0, 13, 14, 13, false),
		// Primary Bath / Bed 2 divider (y = 20, x: 0..14)
		makeWall('w_int_pb_s', 0, 20, 14, 20, false),
		// Great Room / South service spine (y = 16, x: 14..38)
		makeWall('w_int_gr_s', 14, 16, 38, 16, false),
		// Kitchen / Hall Bath-Laundry divider (x = 26, y: 16..30)
		makeWall('w_int_kit_e', 26, 16, 26, 30, false),
		// Hall Bath / Laundry divider (y = 24, x: 26..38)
		makeWall('w_int_hb_s', 26, 24, 38, 24, false),
		// Garage & Bed 3 west wall (x = 38)
		makeWall('w_int_gar_w', 38, 0, 38, 30, false),
		// Garage / Bed 3 horizontal wall (y = 20, x: 38..58)
		makeWall('w_int_gar_s', 38, 20, 58, 20, false)
	];

	plan.openings = [
		// Doors
		makeOpening('op_d1', 'w_ext_n', 'door_single', 0.44, 3.0, { tag: 'D1' }),
		makeOpening('op_d2', 'w_ext_n', 'door_double', 0.83, 16.0, { heightFt: 7.0, tag: 'D2' }),
		makeOpening('op_d3', 'w_int_left', 'door_single', 0.25, 2.67, { tag: 'D3' }),
		makeOpening('op_d4', 'w_int_pb_n', 'door_pocket', 0.72, 2.5, { tag: 'D4' }),
		makeOpening('op_d5', 'w_int_left', 'door_single', 0.8, 2.67, { tag: 'D5' }),
		makeOpening('op_d6', 'w_int_gr_s', 'opening_arch', 0.25, 8.0, { tag: 'D6' }),
		makeOpening('op_d7', 'w_int_gr_s', 'door_single', 0.75, 2.5, { tag: 'D7' }),
		makeOpening('op_d8', 'w_int_kit_e', 'door_single', 0.78, 2.5, { tag: 'D8' }),
		makeOpening('op_d9', 'w_int_gar_w', 'door_single', 0.5, 2.67, { tag: 'D9' }),
		makeOpening('op_d10', 'w_int_gar_w', 'door_single', 0.82, 2.67, { tag: 'D10' }),
		// Windows
		makeOpening('op_w1', 'w_ext_n', 'window_double', 0.12, 4.5, { tag: 'W1' }),
		makeOpening('op_w2', 'w_ext_n', 'window_picture', 0.34, 6.0, { tag: 'W2' }),
		makeOpening('op_w3', 'w_ext_w', 'window_double', 0.22, 4.0, { tag: 'W3' }),
		makeOpening('op_w4', 'w_ext_w', 'window_double', 0.83, 4.0, { tag: 'W4' }),
		makeOpening('op_w5', 'w_ext_s', 'window_double', 0.34, 4.5, { tag: 'W5' }),
		makeOpening('op_w6', 'w_ext_s', 'window_double', 0.82, 4.5, { tag: 'W6' })
	];

	plan.fixtures = [
		// Primary Suite & Bath
		makeFixture('fx_king', 'bed_king', 6.5, 6.5, 90),
		makeFixture('fx_pvan', 'vanity_double_60', 6, 14.3, 0),
		makeFixture('fx_pshw', 'shower_60x36', 2.8, 18.2, 0),
		makeFixture('fx_pwc', 'toilet', 12, 16.5, 270),
		// Bedroom 2
		makeFixture('fx_bed2', 'bed_queen', 6, 25, 90),
		// Great Room
		makeFixture('fx_sec', 'sofa_sectional_l', 25, 9, 180),
		makeFixture('fx_fp', 'fireplace', 26, 1.4, 0),
		makeFixture('fx_dtbl', 'dining_table_8', 33, 8, 90),
		// Kitchen
		makeFixture('fx_ksink', 'kitchen_sink_double', 20, 28.7, 180),
		makeFixture('fx_krange', 'range_36', 15.5, 23, 90),
		makeFixture('fx_kfridge', 'fridge_36', 15.6, 19, 90),
		makeFixture('fx_island', 'island_6ft', 21, 22, 90),
		// Hall Bath & Laundry
		makeFixture('fx_htub', 'bathtub_60', 32, 22.3, 0),
		makeFixture('fx_hvan', 'vanity_single_36', 32, 17.3, 0),
		makeFixture('fx_hwc', 'toilet', 27.6, 20, 90),
		makeFixture('fx_wash', 'washer', 30, 28.4, 180),
		makeFixture('fx_dry', 'dryer', 32.8, 28.4, 180),
		makeFixture('fx_hvac', 'hvac_unit', 36, 28.2, 0),
		// 2-Car Garage
		makeFixture('fx_car1', 'car_sedan', 44, 10, 0),
		makeFixture('fx_car2', 'car_suv', 52, 10, 0),
		makeFixture('fx_wb', 'workbench', 48, 18.4, 180),
		// Bedroom 3
		makeFixture('fx_bed3', 'bed_queen', 49, 25, 180),
		makeFixture('fx_dress3', 'dresser_6drawer', 41.5, 22, 90)
	];

	plan.rooms = [
		makeRoom('primary_suite', 7, 6.5, 'Primary Suite', 'carpet'),
		makeRoom('primary_bath', 7, 16.5, 'Primary Bath', 'tile'),
		makeRoom('bed2', 7, 25, 'Bedroom 2', 'carpet'),
		makeRoom('great_room', 26, 8, 'Great Room', 'hardwood'),
		makeRoom('kitchen', 20, 23, 'Kitchen', 'hardwood'),
		makeRoom('hall_bath', 32, 20, 'Hall Bath', 'tile'),
		makeRoom('laundry', 32, 27, 'Laundry', 'tile'),
		makeRoom('garage', 48, 10, '2-Car Garage', 'concrete'),
		makeRoom('bed3', 48, 25, 'Bedroom 3', 'carpet')
	];

	plan.dimensions = [
		makeDim('dim_n', 0, 0, 58, 0, -2.5),
		makeDim('dim_w', 0, 0, 0, 30, -2.5)
	];

	return plan;
}

// ======================== TEMPLATE 6: OPEN STUDIO / SMALL OFFICE ========================

function buildStudioOffice(): FloorPlan {
	const plan = createBlankPlan('Open Studio / Small Office');
	plan.id = 'tpl_studio_office';
	plan.projectMeta.sheetNumber = 'A1.6';
	plan.projectMeta.notes = 'Open Studio & Small Office Suite — 1,250 sq ft.';

	plan.walls = [
		// Exterior (50' x 25')
		makeWall('w_ext_n', 0, 0, 50, 0, true),
		makeWall('w_ext_e', 50, 0, 50, 25, true),
		makeWall('w_ext_s', 50, 25, 0, 25, true),
		makeWall('w_ext_w', 0, 25, 0, 0, true),
		// Open Workspace east wall (x = 30)
		makeWall('w_int_ws_e', 30, 0, 30, 25, false),
		// Conference / Reception-Kitchenette horizontal wall (y = 13, x: 30..50)
		makeWall('w_int_conf_s', 30, 13, 50, 13, false),
		// Reception / Service vertical wall (x = 40, y: 13..25)
		makeWall('w_int_rec_e', 40, 13, 40, 25, false),
		// Kitchenette / Restroom horizontal wall (y = 19, x: 40..50)
		makeWall('w_int_kr', 40, 19, 50, 19, false)
	];

	plan.openings = [
		// Doors
		makeOpening('op_d1', 'w_ext_s', 'door_double', 0.3, 5.0, { tag: 'D1' }),
		makeOpening('op_d2', 'w_int_ws_e', 'door_double', 0.26, 5.0, { tag: 'D2' }),
		makeOpening('op_d3', 'w_int_ws_e', 'opening_arch', 0.76, 6.0, { tag: 'D3' }),
		makeOpening('op_d4', 'w_int_rec_e', 'opening_arch', 0.25, 4.0, { tag: 'D4' }),
		makeOpening('op_d5', 'w_int_rec_e', 'door_single', 0.75, 2.67, { tag: 'D5' }),
		// Windows
		makeOpening('op_w1', 'w_ext_n', 'window_picture', 0.2, 8.0, { tag: 'W1' }),
		makeOpening('op_w2', 'w_ext_n', 'window_picture', 0.45, 8.0, { tag: 'W2' }),
		makeOpening('op_w3', 'w_ext_n', 'window_picture', 0.8, 10.0, { tag: 'W3' }),
		makeOpening('op_w4', 'w_ext_w', 'window_picture', 0.5, 8.0, { tag: 'W4' })
	];

	plan.fixtures = [
		// Open Workspace
		makeFixture('fx_d1', 'desk_60', 8, 6, 0),
		makeFixture('fx_c1', 'office_chair', 8, 8.6, 180),
		makeFixture('fx_d2', 'desk_60', 18, 6, 0),
		makeFixture('fx_c2', 'office_chair', 18, 8.6, 180),
		makeFixture('fx_d3', 'desk_60', 8, 16, 180),
		makeFixture('fx_c3', 'office_chair', 8, 13.4, 0),
		makeFixture('fx_d4', 'desk_l_shape', 20, 17, 0),
		makeFixture('fx_c4', 'office_chair', 19, 19.2, 180),
		makeFixture('fx_book', 'bookshelf', 1.2, 12, 90),
		makeFixture('fx_plant', 'potted_plant', 27.5, 22.5, 0),
		// Conference Room
		makeFixture('fx_conf', 'conference_table', 40, 6.5, 0),
		// Reception
		makeFixture('fx_rec_desk', 'desk_60', 35, 16, 180),
		makeFixture('fx_rec_sofa', 'sofa_loveseat', 35, 22.5, 180),
		// Kitchenette
		makeFixture('fx_ksink', 'kitchen_sink_single', 45, 14.3, 0),
		makeFixture('fx_kfridge', 'fridge_30', 48.2, 14.6, 0),
		makeFixture('fx_kcab', 'cabinet_base_36', 42, 14.3, 0),
		// Restroom
		makeFixture('fx_wc', 'toilet', 48, 22.5, 270),
		makeFixture('fx_sink', 'pedestal_sink', 44, 20.2, 0)
	];

	plan.rooms = [
		makeRoom('workspace', 15, 12.5, 'Open Workspace', 'concrete'),
		makeRoom('conference', 40, 6.5, 'Glass Conference Room', 'carpet'),
		makeRoom('reception', 35, 19, 'Reception', 'hardwood'),
		makeRoom('kitchenette', 45, 16, 'Kitchenette', 'tile'),
		makeRoom('restroom', 45, 22, 'Restroom', 'tile')
	];

	plan.dimensions = [
		makeDim('dim_n', 0, 0, 50, 0, -2.5),
		makeDim('dim_w', 0, 0, 0, 25, -2.5)
	];

	return plan;
}

// ======================== TEMPLATE 7: LIVING & DINING ROOM LAYOUT ========================

function buildLivingRoom(): FloorPlan {
	const plan = createBlankPlan('Living & Dining Room Layout');
	plan.id = 'tpl_living_room';
	plan.projectMeta.sheetNumber = 'A1.7';
	plan.projectMeta.notes = 'Open Living & Dining Room Layout (22ft x 16ft, approx. 352 sq ft).';

	plan.walls = [
		// Exterior perimeter (22' x 16')
		makeWall('w_ext_n', 0, 0, 22, 0, true),
		makeWall('w_ext_e', 22, 0, 22, 16, true),
		makeWall('w_ext_s', 22, 16, 0, 16, true),
		makeWall('w_ext_w', 0, 16, 0, 0, true)
	];

	plan.openings = [
		// Entry door & sliding patio door
		makeOpening('op_d1', 'w_ext_s', 'door_single', 0.86, 3.0, { tag: 'D1' }),
		makeOpening('op_d2', 'w_ext_n', 'door_sliding', 0.74, 6.0, { tag: 'D2' }),
		// 2 front windows
		makeOpening('op_w1', 'w_ext_s', 'window_double', 0.52, 4.5, { tag: 'W1' }),
		makeOpening('op_w2', 'w_ext_s', 'window_double', 0.22, 4.5, { tag: 'W2' })
	];

	plan.fixtures = [
		// Living area (west half)
		makeFixture('fx_rug', 'area_rug_8x10', 6.5, 7.5, 0),
		makeFixture('fx_media', 'media_console', 6.5, 1.3, 0),
		makeFixture('fx_sectional', 'sofa_sectional_l', 6.2, 8.2, 180),
		makeFixture('fx_coffee', 'coffee_table', 6.5, 5.2, 0),
		makeFixture('fx_chair', 'armchair', 11.4, 6.2, 270),
		makeFixture('fx_side', 'side_table', 11.4, 9.2, 0),
		makeFixture('fx_plant_nw', 'potted_plant', 1.6, 1.6, 0),
		// Dining area (east half)
		makeFixture('fx_dining', 'dining_table_6', 17.0, 8.0, 90),
		makeFixture('fx_sideboard', 'bookshelf', 21.0, 8.0, 270),
		makeFixture('fx_plant_ne', 'potted_plant', 20.6, 1.6, 0)
	];

	plan.rooms = [makeRoom('living_dining', 11, 8, 'Living & Dining Room', 'hardwood')];

	plan.dimensions = [
		makeDim('dim_n', 0, 0, 22, 0, -2.5),
		makeDim('dim_w', 0, 0, 0, 16, 2.5)
	];

	return plan;
}

// ======================== TEMPLATE 8: 2-CAR GARAGE CONVERSION ADU ========================

function buildGarageConversionADU(): FloorPlan {
	const plan = createBlankPlan('2-Car Garage Conversion ADU');
	plan.id = 'tpl_garage_conversion_adu';
	plan.projectMeta.sheetNumber = 'A1.8';
	plan.projectMeta.notes = '2-Car Garage Conversion ADU (20ft x 22ft, approx. 440 sq ft) with full bath & galley kitchen.';

	plan.walls = [
		// Exterior 20' x 22' garage shell
		makeWall('w_ext_n', 0, 0, 20, 0, true),
		makeWall('w_ext_e', 20, 0, 20, 22, true),
		makeWall('w_ext_s', 20, 22, 0, 22, true),
		makeWall('w_ext_w', 0, 22, 0, 0, true),
		// Interior full bath (6' x 9' in NW corner) + shared plumbing wall
		makeWall('w_int_bath_e', 6, 0, 6, 9, false),
		makeWall('w_int_bath_s', 0, 9, 6, 9, false)
	];

	plan.openings = [
		// Entry door & 2 front windows replacing garage opening on south wall
		makeOpening('op_d1', 'w_ext_s', 'door_single', 0.16, 3.0, { tag: 'D1' }),
		makeOpening('op_d2', 'w_int_bath_e', 'door_single', 0.74, 2.5, { tag: 'D2' }),
		makeOpening('op_w1', 'w_ext_s', 'window_double', 0.48, 4.0, { tag: 'W1' }),
		makeOpening('op_w2', 'w_ext_s', 'window_double', 0.78, 4.0, { tag: 'W2' }),
		makeOpening('op_w3', 'w_ext_e', 'window_double', 0.55, 4.0, { tag: 'W3' })
	];

	plan.fixtures = [
		// Full Bath (6' x 9')
		makeFixture('fx_tub', 'bathtub_60', 3.0, 1.5, 0),
		makeFixture('fx_wc', 'toilet', 1.3, 4.8, 90),
		makeFixture('fx_van', 'vanity_single_36', 3.2, 7.8, 180),
		// Galley Kitchen along plumbing wall & north wall
		makeFixture('fx_ksink', 'kitchen_sink_single', 7.3, 2.8, 270),
		makeFixture('fx_kcab1', 'cabinet_base_36', 7.3, 5.6, 270),
		makeFixture('fx_krange', 'range_30', 11.5, 1.4, 0),
		makeFixture('fx_kcab2', 'cabinet_base_36', 14.5, 1.3, 0),
		makeFixture('fx_kfridge', 'fridge_30', 17.8, 1.6, 0),
		makeFixture('fx_dining', 'dining_table_round', 14.5, 6.2, 0),
		// Open Studio Living / Sleeping Zone
		makeFixture('fx_bed', 'bed_queen', 4.5, 16.0, 90),
		makeFixture('fx_ns', 'nightstand', 1.5, 12.2, 90),
		makeFixture('fx_sofa', 'sofa_3seat', 16.5, 14.5, 270),
		makeFixture('fx_ct', 'coffee_table', 13.2, 14.5, 90),
		makeFixture('fx_desk', 'desk_60', 10.5, 20.4, 180),
		makeFixture('fx_ochair', 'office_chair', 10.5, 18.2, 0)
	];

	plan.rooms = [
		makeRoom('bath', 3.0, 4.5, 'Full Bath', 'tile'),
		makeRoom('studio', 12.0, 13.0, 'Studio Living & Kitchen', 'hardwood')
	];

	plan.dimensions = [
		makeDim('dim_n', 0, 0, 20, 0, -2.0),
		makeDim('dim_w', 0, 22, 0, 0, -2.0)
	];

	return plan;
}

// ======================== TEMPLATE 9: 2-BEDROOM BACKYARD ADU (960 SQ FT) ========================

function buildAdu2BR960(): FloorPlan {
	const plan = createBlankPlan('2-Bedroom Backyard ADU');
	plan.id = 'tpl_adu_2br_960';
	plan.projectMeta.sheetNumber = 'A1.9';
	plan.projectMeta.notes = '2-Bedroom Detached Backyard ADU (32ft x 30ft, approx. 960 sq ft) with central living core & split bedrooms.';

	plan.walls = [
		// Exterior perimeter (32' x 30')
		makeWall('w_ext_n', 0, 0, 32, 0, true),
		makeWall('w_ext_e', 32, 0, 32, 30, true),
		makeWall('w_ext_s', 32, 30, 0, 30, true),
		makeWall('w_ext_w', 0, 30, 0, 0, true),
		// Left wing: Primary Bedroom (11' x 14'), Walk-In Closet (11' x 4'), Full Bath (9' x 8')
		makeWall('w_int_pb_e', 11, 0, 11, 18, false),
		makeWall('w_int_pb_s', 0, 14, 11, 14, false),
		makeWall('w_int_cl_s', 0, 18, 11, 18, false),
		makeWall('w_int_bath_n', 0, 22, 9, 22, false),
		makeWall('w_int_bath_e', 9, 22, 9, 30, false),
		// Right wing: Bedroom 2 (11' x 12'), Laundry / Utility Alcove (9' x 6'), Entry
		makeWall('w_int_b2_w', 21, 0, 21, 12, false),
		makeWall('w_int_b2_s', 21, 12, 32, 12, false),
		makeWall('w_int_lau_n', 23, 18, 32, 18, false),
		makeWall('w_int_lau_w', 23, 18, 23, 24, false),
		makeWall('w_int_lau_s', 23, 24, 32, 24, false)
	];

	plan.openings = [
		// Patio slider & front entry
		makeOpening('op_d1', 'w_ext_n', 'door_sliding', 0.5, 6.0, { tag: 'D1' }),
		makeOpening('op_d2', 'w_ext_s', 'door_single', 0.15, 3.0, { tag: 'D2' }),
		// Interior doors
		makeOpening('op_d3', 'w_int_pb_e', 'door_single', 0.65, 2.67, { tag: 'D3' }),
		makeOpening('op_d4', 'w_int_pb_s', 'door_bifold', 0.5, 5.0, { tag: 'D4' }),
		makeOpening('op_d5', 'w_int_bath_e', 'door_single', 0.3, 2.5, { tag: 'D5' }),
		makeOpening('op_d6', 'w_int_b2_w', 'door_single', 0.78, 2.67, { tag: 'D6' }),
		makeOpening('op_d7', 'w_int_lau_w', 'door_bifold', 0.5, 4.0, { tag: 'D7' }),
		// Exterior windows
		makeOpening('op_w1', 'w_ext_n', 'window_double', 0.17, 4.0, { tag: 'W1' }),
		makeOpening('op_w2', 'w_ext_n', 'window_double', 0.83, 4.0, { tag: 'W2' }),
		makeOpening('op_w3', 'w_ext_w', 'window_double', 0.77, 4.0, { tag: 'W3' }),
		makeOpening('op_w4', 'w_ext_e', 'window_double', 0.2, 4.0, { tag: 'W4' }),
		makeOpening('op_w5', 'w_ext_s', 'window_picture', 0.5, 5.0, { tag: 'W5' })
	];

	plan.fixtures = [
		// Central Kitchen / Living / Dining Core
		makeFixture('fx_fridge', 'fridge_30', 12.6, 5.5, 270),
		makeFixture('fx_ksink', 'kitchen_sink_double', 12.4, 8.8, 270),
		makeFixture('fx_krange', 'range_30', 12.5, 11.8, 270),
		makeFixture('fx_island', 'island_6ft', 16.5, 8.8, 90),
		makeFixture('fx_dining', 'dining_table_6', 16.0, 16.5, 0),
		makeFixture('fx_sofa', 'sofa_3seat', 16.0, 23.5, 0),
		makeFixture('fx_ct', 'coffee_table', 16.0, 26.2, 0),
		makeFixture('fx_media', 'media_console', 16.0, 28.8, 180),
		// Primary Bedroom
		makeFixture('fx_bed1', 'bed_queen', 4.5, 6.5, 90),
		makeFixture('fx_ns1', 'nightstand', 1.5, 3.0, 90),
		makeFixture('fx_ns2', 'nightstand', 1.5, 10.0, 90),
		makeFixture('fx_dresser', 'dresser_6drawer', 9.6, 4.5, 270),
		// Full Bath
		makeFixture('fx_tub', 'bathtub_60', 3.0, 28.5, 180),
		makeFixture('fx_van', 'vanity_single_36', 4.0, 23.3, 0),
		makeFixture('fx_wc', 'toilet', 7.3, 28.0, 180),
		// Bedroom 2
		makeFixture('fx_bed2', 'bed_full', 27.5, 5.5, 270),
		makeFixture('fx_ns3', 'nightstand', 30.5, 2.2, 270),
		makeFixture('fx_desk', 'desk_60', 25.0, 10.6, 180),
		// Laundry & Utility Alcove
		makeFixture('fx_wash', 'washer', 26.0, 19.6, 0),
		makeFixture('fx_dry', 'dryer', 28.8, 19.6, 0),
		makeFixture('fx_wh', 'mep_water_heater', 30.6, 22.5, 0),
		makeFixture('fx_panel', 'elec_panel_200a', 31.3, 19.5, 270)
	];

	plan.rooms = [
		makeRoom('core', 16.0, 20.0, 'Kitchen / Living / Dining', 'hardwood'),
		makeRoom('primary_bed', 5.5, 7.0, 'Primary Bedroom', 'carpet'),
		makeRoom('primary_closet', 5.5, 16.0, 'Walk-In Closet', 'carpet'),
		makeRoom('full_bath', 4.5, 26.0, 'Full Bath', 'tile'),
		makeRoom('bed2', 26.5, 6.0, 'Bedroom 2', 'carpet'),
		makeRoom('laundry', 27.5, 21.0, 'Laundry & Utility', 'tile')
	];

	plan.dimensions = [
		makeDim('dim_n', 0, 0, 32, 0, -2.5),
		makeDim('dim_w', 0, 30, 0, 0, -2.5)
	];

	return plan;
}

// ======================== TEMPLATE 10: 2-STORY MODERN HOUSE — 1,840 SQ FT ========================

function buildTwoStoryHouse1840(): FloorPlan {
	const plan = createBlankPlan('2-Story Modern House — 1,904 sq ft');
	plan.id = 'tpl_two_story_house_1840';
	plan.sheetSize = 'tabloid';
	plan.projectMeta.sheetNumber = 'A1.1';
	plan.projectMeta.notes =
		'2-Story Modern House (34\'-0" x 28\'-0" footprint) — 1,904 sq ft combined net living area across 2 stories.';

	// ---- LEVEL 1 · GROUND (elevation 0.00m) ----
	const l1Walls: Wall[] = [
		// Exterior shell: 34'-0" x 28'-0" (10.3632m x 8.5344m)
		makeWall('l1_ext_n', 0, 0, 34, 0, true),
		makeWall('l1_ext_e', 34, 0, 34, 28, true),
		makeWall('l1_ext_s', 34, 28, 0, 28, true),
		makeWall('l1_ext_w', 0, 28, 0, 0, true),
		// Interior partitions
		makeWall('l1_int_core_w', 15, 0, 15, 28, false),
		makeWall('l1_int_mid', 15, 16, 34, 16, false),
		makeWall('l1_int_bath', 26, 16, 26, 28, false)
	];

	const l1Openings: Opening[] = [
		// Exterior doors
		makeOpening('l1_d1', 'l1_ext_s', 'door_single', 0.36, 3.0, { tag: 'D1', swingSide: -1 }),
		makeOpening('l1_d2', 'l1_ext_n', 'door_sliding', 0.72, 6.0, { tag: 'D2' }),
		// Interior doors / cased openings
		makeOpening('l1_d3', 'l1_int_core_w', 'opening_arch', 0.32, 8.0, { tag: 'D3' }),
		makeOpening('l1_d4', 'l1_int_core_w', 'opening_arch', 0.78, 4.0, { tag: 'D4' }),
		makeOpening('l1_d5', 'l1_int_mid', 'opening_arch', 0.32, 5.0, { tag: 'D5' }),
		makeOpening('l1_d6', 'l1_int_bath', 'door_single', 0.5, 2.5, { tag: 'D6', swingSide: 1 }),
		// Exterior windows
		makeOpening('l1_w1', 'l1_ext_n', 'window_picture', 0.22, 6.0, { tag: 'W1' }),
		makeOpening('l1_w2', 'l1_ext_w', 'window_double', 0.3, 4.0, { tag: 'W2' }),
		makeOpening('l1_w3', 'l1_ext_w', 'window_double', 0.72, 4.0, { tag: 'W3' }),
		makeOpening('l1_w4', 'l1_ext_e', 'window_double', 0.28, 4.0, { tag: 'W4' }),
		makeOpening('l1_w5', 'l1_ext_s', 'window_double', 0.78, 4.0, { tag: 'W5' }),
		makeOpening('l1_w6', 'l1_ext_e', 'window_single', 0.78, 2.5, { tag: 'W6' })
	];

	const l1Fixtures: Fixture[] = [
		// Living Room
		makeFixture('l1_sofa', 'sofa_sectional_l', 6.5, 12, 0),
		makeFixture('l1_ctable', 'coffee_table', 7.5, 16.5, 0),
		makeFixture('l1_media', 'media_console', 7.5, 25.5, 0),
		makeFixture('l1_fp', 'fireplace', 7.5, 1.4, 0),
		makeFixture('l1_chair', 'armchair', 3, 20.5, 90),
		// Kitchen & Dining
		makeFixture('l1_fridge', 'fridge_36', 17.5, 1.6, 0),
		makeFixture('l1_range', 'range_30', 21.5, 1.4, 0),
		makeFixture('l1_sink', 'kitchen_sink_double', 29.5, 1.4, 0),
		makeFixture('l1_dw', 'dishwasher', 32, 1.4, 0),
		makeFixture('l1_island', 'island_6ft', 22.5, 7, 0),
		makeFixture('l1_dining', 'dining_table_6', 29.5, 10.5, 90),
		// Entry / Stair Hall (staircase aligned with Level 2)
		makeFixture('l1_stairs', 'stairs_straight', 18.5, 22, 0),
		// Half Bath
		makeFixture('l1_wc', 'toilet', 31.8, 20.5, 270),
		makeFixture('l1_vanity', 'pedestal_sink', 28.5, 26, 180),
		// Electrical & MEP
		makeFixture('l1_smoke', 'elec_smoke_detector', 20.5, 18, 0),
		makeFixture('l1_panel', 'elec_panel_200a', 16, 26.8, 0)
	];

	const l1Rooms: RoomOverride[] = [
		makeRoom('l1_living', 7.5, 14, 'Living Room', 'hardwood'),
		makeRoom('l1_kitchen', 24.5, 8, 'Kitchen & Dining', 'hardwood'),
		makeRoom('l1_entry', 20.5, 22, 'Entry & Stair Hall', 'tile'),
		makeRoom('l1_half_bath', 30, 22, 'Half Bath', 'tile')
	];

	const l1Dimensions: CustomDimension[] = [
		makeDim('l1_dim_n', 0, 0, 34, 0, -2.5),
		makeDim('l1_dim_e', 34, 0, 34, 28, -2.5),
		makeDim('l1_dim_s', 34, 28, 0, 28, -2.5),
		makeDim('l1_dim_w', 0, 28, 0, 0, -2.5)
	];

	const level1: FloorLevel = {
		id: 'level_1',
		name: 'Level 1 · Ground',
		elevationM: 0,
		slabThicknessM: DEFAULT_SLAB_THICKNESS_M,
		ceilingHeightM: DEFAULT_CEILING_HEIGHT_M,
		walls: l1Walls,
		openings: l1Openings,
		fixtures: l1Fixtures,
		rooms: l1Rooms,
		dimensions: l1Dimensions,
		annotations: [],
		underlay: null
	};

	// ---- LEVEL 2 · UPPER (elevation 2.9972m = 9'-0" ceiling + 10" floor slab) ----
	const l2Walls: Wall[] = [
		// Identical 34'-0" x 28'-0" exterior shell
		makeWall('l2_ext_n', 0, 0, 34, 0, true),
		makeWall('l2_ext_e', 34, 0, 34, 28, true),
		makeWall('l2_ext_s', 34, 28, 0, 28, true),
		makeWall('l2_ext_w', 0, 28, 0, 0, true),
		// Interior partitions (6 enclosed rooms)
		makeWall('l2_int_west', 15, 0, 15, 28, false),
		makeWall('l2_int_pbath', 0, 18, 15, 18, false),
		makeWall('l2_int_hall_n', 15, 12, 34, 12, false),
		makeWall('l2_int_bed_div', 24, 0, 24, 12, false),
		makeWall('l2_int_hbath', 26, 12, 26, 28, false)
	];

	const l2Openings: Opening[] = [
		// Interior doors
		makeOpening('l2_d1', 'l2_int_west', 'door_single', 0.54, 2.67, { tag: 'D7', swingSide: 1 }),
		makeOpening('l2_d2', 'l2_int_pbath', 'door_pocket', 0.72, 2.5, { tag: 'D8' }),
		makeOpening('l2_d3', 'l2_int_hall_n', 'door_single', 0.24, 2.67, { tag: 'D9', swingSide: -1 }),
		makeOpening('l2_d4', 'l2_int_hall_n', 'door_single', 0.62, 2.67, { tag: 'D10', swingSide: -1 }),
		makeOpening('l2_d5', 'l2_int_hbath', 'door_single', 0.3, 2.5, { tag: 'D11', swingSide: 1 }),
		// Exterior windows
		makeOpening('l2_w1', 'l2_ext_n', 'window_double', 0.22, 5.0, { tag: 'W7' }),
		makeOpening('l2_w2', 'l2_ext_n', 'window_double', 0.57, 4.0, { tag: 'W8' }),
		makeOpening('l2_w3', 'l2_ext_n', 'window_double', 0.85, 4.0, { tag: 'W9' }),
		makeOpening('l2_w4', 'l2_ext_w', 'window_double', 0.32, 4.0, { tag: 'W10' }),
		makeOpening('l2_w5', 'l2_ext_s', 'window_double', 0.78, 3.5, { tag: 'W11' }),
		makeOpening('l2_w6', 'l2_ext_e', 'window_single', 0.72, 2.5, { tag: 'W12' })
	];

	const l2Fixtures: Fixture[] = [
		// Primary Bedroom
		makeFixture('l2_bed_king', 'bed_king', 6.5, 8.5, 90),
		makeFixture('l2_ns1', 'nightstand', 2.2, 4, 90),
		makeFixture('l2_ns2', 'nightstand', 2.2, 13, 90),
		makeFixture('l2_dresser', 'dresser_6drawer', 13, 8.5, 270),
		// Primary Bath
		makeFixture('l2_vanity_p', 'vanity_double_60', 6.5, 26.2, 180),
		makeFixture('l2_shower_p', 'shower_60x36', 3, 20.5, 0),
		makeFixture('l2_wc_p', 'toilet', 12.8, 25.5, 270),
		// Bedroom 2
		makeFixture('l2_bed2', 'bed_queen', 19.5, 5, 0),
		makeFixture('l2_desk2', 'desk_60', 19.5, 10.5, 180),
		// Bedroom 3
		makeFixture('l2_bed3', 'bed_full', 29.5, 5, 0),
		makeFixture('l2_dress3', 'dresser_6drawer', 32, 10, 270),
		// Stair Landing (aligned right above Level 1 staircase)
		makeFixture('l2_stairs', 'stairs_straight', 18.5, 22, 0),
		// Hall Bath
		makeFixture('l2_tub_h', 'bathtub_60', 30, 26, 0),
		makeFixture('l2_vanity_h', 'vanity_single_36', 28.5, 14, 0),
		makeFixture('l2_wc_h', 'toilet', 32, 18.5, 270),
		// Electrical & MEP
		makeFixture('l2_smoke_hall', 'elec_smoke_detector', 21, 15, 0),
		makeFixture('l2_fan_p', 'elec_ceiling_fan', 7.5, 9, 0)
	];

	const l2Rooms: RoomOverride[] = [
		makeRoom('l2_primary_bed', 7.5, 9, 'Primary Bedroom', 'carpet'),
		makeRoom('l2_primary_bath', 7.5, 23, 'Primary Bath', 'tile'),
		makeRoom('l2_bed2', 19.5, 6, 'Bedroom 2', 'carpet'),
		makeRoom('l2_bed3', 29, 6, 'Bedroom 3', 'carpet'),
		makeRoom('l2_landing', 20.5, 20, 'Stair Landing', 'hardwood'),
		makeRoom('l2_hall_bath', 30, 20, 'Hall Bath', 'tile')
	];

	const l2Dimensions: CustomDimension[] = [
		makeDim('l2_dim_n', 0, 0, 34, 0, -2.5),
		makeDim('l2_dim_e', 34, 0, 34, 28, -2.5),
		makeDim('l2_dim_s', 34, 28, 0, 28, -2.5),
		makeDim('l2_dim_w', 0, 28, 0, 0, -2.5)
	];

	const level2: FloorLevel = {
		id: 'level_2',
		name: 'Level 2 · Upper',
		elevationM: Math.round((DEFAULT_CEILING_HEIGHT_M + DEFAULT_SLAB_THICKNESS_M) * 1e6) / 1e6,
		slabThicknessM: DEFAULT_SLAB_THICKNESS_M,
		ceilingHeightM: DEFAULT_CEILING_HEIGHT_M,
		walls: l2Walls,
		openings: l2Openings,
		fixtures: l2Fixtures,
		rooms: l2Rooms,
		dimensions: l2Dimensions,
		annotations: [],
		underlay: null
	};

	plan.levels = [level1, level2];
	plan.activeLevelId = level1.id;
	plan.walls = level1.walls;
	plan.openings = level1.openings;
	plan.fixtures = level1.fixtures;
	plan.rooms = level1.rooms;
	plan.dimensions = level1.dimensions;
	plan.annotations = level1.annotations;
	plan.underlay = level1.underlay;

	return plan;
}

// ======================== TEMPLATE 11: FINISHED BASEMENT SUITE ========================

function buildFinishedBasementSuite(): FloorPlan {
	const plan = createBlankPlan('Finished Basement Suite (1BR + Wet Bar)');
	plan.id = 'tpl_finished_basement_suite';
	plan.projectMeta.sheetNumber = 'B1.0';
	plan.projectMeta.notes =
		'Finished Basement Suite (36ft x 26ft, Level B1) with recreation lounge, wet bar, egress bedroom, full bath, mechanical room & stair hall.';

	const b1Walls: Wall[] = [
		// Exterior concrete foundation shell: 36'-0" x 26'-0"
		makeWall('b1_ext_n', 0, 0, 36, 0, true),
		makeWall('b1_ext_e', 36, 0, 36, 26, true),
		makeWall('b1_ext_s', 36, 26, 0, 26, true),
		makeWall('b1_ext_w', 0, 26, 0, 0, true),
		// Main interior north-south partition separating rec/utility from bedroom/bath wing (x = 21)
		makeWall('b1_int_main', 21, 0, 21, 26, false),
		// Horizontal partition separating rec lounge from mechanical + stair hall (y = 17, x: 0..21)
		makeWall('b1_int_lower_n', 0, 17, 21, 17, false),
		// Mechanical / Stair Hall divider (x = 9, y: 17..26)
		makeWall('b1_int_mech_e', 9, 17, 9, 26, false),
		// Bedroom / Bath horizontal divider (y = 17, x: 21..36)
		makeWall('b1_int_bed_s', 21, 17, 36, 17, false),
		// Bedroom walk-in closet (x: 21..26, y: 0..5)
		makeWall('b1_int_cl_e', 26, 0, 26, 5, false),
		makeWall('b1_int_cl_s', 21, 5, 26, 5, false),
		// Full Bath / Storage divider (x = 31, y: 17..26)
		makeWall('b1_int_bath_e', 31, 17, 31, 26, false)
	];

	const b1Openings: Opening[] = [
		// Interior doors & cased openings
		makeOpening('b1_d1', 'b1_int_lower_n', 'door_single', 0.24, 2.67, { tag: 'D1', swingSide: 1 }),
		makeOpening('b1_d2', 'b1_int_lower_n', 'opening_arch', 0.71, 5.0, { tag: 'D2' }),
		makeOpening('b1_d3', 'b1_int_main', 'door_single', 0.46, 2.67, { tag: 'D3', swingSide: 1 }),
		makeOpening('b1_d4', 'b1_int_main', 'door_single', 0.83, 2.5, { tag: 'D4', swingSide: 1 }),
		makeOpening('b1_d5', 'b1_int_cl_s', 'door_bifold', 0.5, 3.0, { tag: 'D5' }),
		makeOpening('b1_d6', 'b1_int_bed_s', 'door_single', 0.83, 2.5, { tag: 'D6', swingSide: 1 }),
		// Egress & hopper basement windows
		makeOpening('b1_w1', 'b1_ext_e', 'window_casement', 0.33, 4.0, {
			heightFt: 4.0,
			sillFt: 3.5,
			tag: 'W1'
		}),
		makeOpening('b1_w2', 'b1_ext_n', 'window_double', 0.19, 4.0, {
			heightFt: 2.5,
			sillFt: 4.5,
			tag: 'W2'
		}),
		makeOpening('b1_w3', 'b1_ext_n', 'window_double', 0.85, 4.0, {
			heightFt: 2.5,
			sillFt: 4.5,
			tag: 'W3'
		}),
		makeOpening('b1_w4', 'b1_ext_w', 'window_double', 0.67, 4.0, {
			heightFt: 2.5,
			sillFt: 4.5,
			tag: 'W4'
		})
	];

	const b1Fixtures: Fixture[] = [
		// Recreation Lounge
		makeFixture('b1_sofa', 'sofa_sectional_l', 5.8, 10.2, 0),
		makeFixture('b1_ctable', 'coffee_table', 6.5, 14.0, 0),
		makeFixture('b1_media', 'media_console', 6.5, 1.4, 0),
		// Wet Bar
		makeFixture('b1_bar_cab', 'cabinet_base_36', 12.2, 1.4, 0),
		makeFixture('b1_bar_sink', 'kitchen_sink_single', 15.2, 1.4, 0),
		makeFixture('b1_bar_fridge', 'fridge_30', 19.0, 1.8, 0),
		makeFixture('b1_bar_counter', 'island_6ft', 16.0, 6.2, 0),
		makeFixture('b1_stool1', 'bar_stool', 14.2, 8.6, 0),
		makeFixture('b1_stool2', 'bar_stool', 16.0, 8.6, 0),
		makeFixture('b1_stool3', 'bar_stool', 17.8, 8.6, 0),
		// Egress Bedroom & Closet
		makeFixture('b1_bed', 'bed_queen', 31.2, 8.5, 270),
		makeFixture('b1_ns1', 'nightstand', 34.4, 4.6, 270),
		makeFixture('b1_ns2', 'nightstand', 34.4, 12.4, 270),
		makeFixture('b1_dresser', 'dresser_6drawer', 22.8, 10.5, 90),
		makeFixture('b1_wardrobe', 'wardrobe', 23.5, 1.4, 0),
		// Full Bath
		makeFixture('b1_tub', 'bathtub_60', 26.0, 24.2, 0),
		makeFixture('b1_vanity', 'vanity_single_36', 25.0, 18.4, 0),
		makeFixture('b1_wc', 'toilet', 29.2, 18.8, 0),
		// Stair Hall (stairs up)
		makeFixture('b1_stairs', 'stairs_straight', 15.0, 23.5, 90),
		// Mechanical & Utility
		makeFixture('b1_hvac', 'hvac_unit', 2.2, 23.5, 0),
		makeFixture('b1_wh', 'water_heater', 5.2, 23.8, 0),
		makeFixture('b1_panel', 'elec_panel_200a', 1.2, 19.5, 90),
		makeFixture('b1_washer', 'washer', 7.2, 23.8, 0),
		makeFixture('b1_smoke', 'elec_smoke_detector', 15.0, 19.0, 0)
	];

	const b1Rooms: RoomOverride[] = [
		makeRoom('b1_rec', 10.5, 9.0, 'Rec Lounge & Wet Bar', 'hardwood'),
		makeRoom('b1_mech', 4.5, 21.5, 'Mechanical / Utility', 'concrete'),
		makeRoom('b1_stairs', 15.0, 20.5, 'Stair Hall', 'hardwood'),
		makeRoom('b1_bed', 29.5, 10.5, 'Egress Bedroom', 'carpet'),
		makeRoom('b1_closet', 23.5, 2.5, 'Closet', 'carpet'),
		makeRoom('b1_bath', 26.0, 21.5, 'Full Bath', 'tile'),
		makeRoom('b1_storage', 33.5, 21.5, 'Storage', 'concrete')
	];

	const b1Dimensions: CustomDimension[] = [
		makeDim('b1_dim_n', 0, 0, 36, 0, -2.5),
		makeDim('b1_dim_e', 36, 0, 36, 26, -2.5),
		makeDim('b1_dim_s', 36, 26, 0, 26, -2.5),
		makeDim('b1_dim_w', 0, 26, 0, 0, -2.5)
	];

	const basementLevel: FloorLevel = {
		id: 'level_b1',
		name: 'Level B1 · Basement',
		elevationM:
			Math.round(-(DEFAULT_CEILING_HEIGHT_M + DEFAULT_SLAB_THICKNESS_M) * 1e6) / 1e6,
		slabThicknessM: DEFAULT_SLAB_THICKNESS_M,
		ceilingHeightM: DEFAULT_CEILING_HEIGHT_M,
		walls: b1Walls,
		openings: b1Openings,
		fixtures: b1Fixtures,
		rooms: b1Rooms,
		dimensions: b1Dimensions,
		annotations: [],
		underlay: null
	};

	plan.levels = [basementLevel];
	plan.activeLevelId = basementLevel.id;
	plan.walls = basementLevel.walls;
	plan.openings = basementLevel.openings;
	plan.fixtures = basementLevel.fixtures;
	plan.rooms = basementLevel.rooms;
	plan.dimensions = basementLevel.dimensions;
	plan.annotations = basementLevel.annotations;
	plan.underlay = basementLevel.underlay;

	return plan;
}

// ======================== TEMPLATE 12: DETACHED 2-CAR GARAGE & WORKSHOP ========================

function buildDetachedGarageWorkshop(): FloorPlan {
	const plan = createBlankPlan('Detached 2-Car Garage & Workshop');
	plan.id = 'tpl_detached_garage_workshop';
	plan.projectMeta.sheetNumber = 'A1.11';
	plan.projectMeta.notes =
		'Detached 2-Car Garage & Workshop (28ft x 24ft) with two 9ft overhead bays, dedicated workshop zone & utility closet.';

	plan.walls = [
		// Exterior perimeter: 28'-0" x 24'-0"
		makeWall('gar_ext_n', 0, 0, 28, 0, true),
		makeWall('gar_ext_e', 28, 0, 28, 24, true),
		makeWall('gar_ext_s', 28, 24, 0, 24, true),
		makeWall('gar_ext_w', 0, 24, 0, 0, true),
		// Interior wall separating 2-car garage bay (21' wide) from workshop & utility (7' wide)
		makeWall('gar_int_shop_w', 21, 0, 21, 24, false),
		// Utility / compressor closet divider (x: 21..28, y = 17)
		makeWall('gar_int_util_n', 21, 17, 28, 17, false)
	];

	plan.openings = [
		// Two 9'-0" overhead garage door bays on south wall (x=5.5 and x=15.5)
		makeOpening('gar_d1', 'gar_ext_s', 'opening_arch', 0.8036, 9.0, {
			heightFt: 7.0,
			tag: 'G1'
		}),
		makeOpening('gar_d2', 'gar_ext_s', 'opening_arch', 0.4464, 9.0, {
			heightFt: 7.0,
			tag: 'G2'
		}),
		// Side entry door on east wall into workshop
		makeOpening('gar_d3', 'gar_ext_e', 'door_single', 0.5625, 3.0, {
			tag: 'D1',
			swingSide: 1
		}),
		// Wide opening between garage bay and workshop
		makeOpening('gar_d4', 'gar_int_shop_w', 'opening_arch', 0.35, 6.0, { tag: 'D2' }),
		// Utility closet door
		makeOpening('gar_d5', 'gar_int_util_n', 'door_single', 0.45, 2.67, {
			tag: 'D3',
			swingSide: -1
		}),
		// Windows
		makeOpening('gar_w1', 'gar_ext_n', 'window_double', 0.375, 4.0, { tag: 'W1' }),
		makeOpening('gar_w2', 'gar_ext_n', 'window_double', 0.875, 4.0, { tag: 'W2' }),
		makeOpening('gar_w3', 'gar_ext_w', 'window_double', 0.58, 4.0, { tag: 'W3' }),
		makeOpening('gar_w4', 'gar_ext_e', 'window_double', 0.25, 4.0, { tag: 'W4' })
	];

	plan.fixtures = [
		// 2-Car Garage Bay
		makeFixture('gar_suv', 'car_suv', 5.5, 12.8, 0),
		makeFixture('gar_sedan', 'car_sedan', 15.5, 12.8, 0),
		makeFixture('gar_drain', 'mep_floor_drain', 10.5, 12.0, 0),
		// Workshop Bench & Tool Storage
		makeFixture('gar_bench1', 'workbench', 26.2, 5.2, 90),
		makeFixture('gar_bench2', 'workbench', 26.2, 11.4, 90),
		makeFixture('gar_tool_cab', 'cabinet_base_36', 24.5, 1.5, 0),
		// Utility / Compressor Closet
		makeFixture('gar_panel', 'elec_panel_200a', 21.8, 19.2, 90),
		makeFixture('gar_comp', 'hvac_unit', 25.5, 21.5, 0),
		makeFixture('gar_wh', 'water_heater', 22.8, 21.8, 0)
	];

	plan.rooms = [
		makeRoom('gar_bay', 10.5, 12.0, '2-Car Garage Bay', 'concrete'),
		makeRoom('gar_workshop', 24.5, 8.5, 'Workshop', 'concrete'),
		makeRoom('gar_utility', 24.5, 20.5, 'Utility Closet', 'concrete')
	];

	plan.dimensions = [
		makeDim('gar_dim_n', 0, 0, 28, 0, -2.5),
		makeDim('gar_dim_e', 28, 0, 28, 24, -2.5),
		makeDim('gar_dim_s', 28, 24, 0, 24, -2.5),
		makeDim('gar_dim_w', 0, 24, 0, 0, -2.5)
	];

	return plan;
}

// ======================== TEMPLATE 13: BARNDOMINIUM — 3-BED + HIGH-BAY SHOP ========================

function buildBarndominium3BR(): FloorPlan {
	const plan = createBlankPlan('Barndominium 3-Bed + High-Bay Shop');
	plan.id = 'tpl_barndominium_3br';
	plan.projectMeta.sheetNumber = 'A1.12';
	plan.projectMeta.notes =
		'Barndominium 3-Bed + High-Bay Shop (60ft x 40ft, 2,400 sq ft) with 24ft x 40ft attached shop, open great room, primary suite, 2 bedrooms & mudroom.';

	plan.walls = [
		// Exterior perimeter: 60'-0" x 40'-0"
		makeWall('barn_ext_n', 0, 0, 60, 0, true),
		makeWall('barn_ext_e', 60, 0, 60, 40, true),
		makeWall('barn_ext_s', 60, 40, 0, 40, true),
		makeWall('barn_ext_w', 0, 40, 0, 0, true),
		// Fire-rated shop / house separation wall (x = 24, y: 0..40)
		makeWall('barn_int_shop_e', 24, 0, 24, 40, true),
		// North suite / mudroom south wall (y = 14, x: 24..60)
		makeWall('barn_int_north_s', 24, 14, 60, 14, false),
		// Mudroom / Primary Bedroom divider (x = 34, y: 0..14)
		makeWall('barn_int_mud_e', 34, 0, 34, 14, false),
		// Primary Bedroom / Primary Bath divider (x = 48, y: 0..14)
		makeWall('barn_int_pbath_w', 48, 0, 48, 14, false),
		// East bedroom wing west wall (x = 48, y: 14..40)
		makeWall('barn_int_east_w', 48, 14, 48, 40, false),
		// Bedroom 2 / Hall Bath divider (y = 23, x: 48..60)
		makeWall('barn_int_bed2_s', 48, 23, 60, 23, false),
		// Hall Bath / Bedroom 3 divider (y = 30, x: 48..60)
		makeWall('barn_int_hbath_s', 48, 30, 60, 30, false)
	];

	plan.openings = [
		// Shop overhead doors on south wall (x=6.5 and x=17.5)
		makeOpening('barn_g1', 'barn_ext_s', 'opening_arch', 0.8917, 10.0, {
			heightFt: 10.0,
			tag: 'G1'
		}),
		makeOpening('barn_g2', 'barn_ext_s', 'opening_arch', 0.7083, 10.0, {
			heightFt: 10.0,
			tag: 'G2'
		}),
		// Front entry door on south wall into Great Room (x=36)
		makeOpening('barn_d1', 'barn_ext_s', 'door_single', 0.4, 3.0, {
			tag: 'D1',
			swingSide: -1
		}),
		// Rear shop man door on north wall (x=12)
		makeOpening('barn_d2', 'barn_ext_n', 'door_single', 0.2, 3.0, {
			tag: 'D2',
			swingSide: 1
		}),
		// Shop-to-mudroom door
		makeOpening('barn_d3', 'barn_int_shop_e', 'door_single', 0.175, 3.0, {
			tag: 'D3',
			swingSide: 1
		}),
		// Mudroom-to-Great Room door
		makeOpening('barn_d4', 'barn_int_north_s', 'door_single', 0.14, 2.67, {
			tag: 'D4',
			swingSide: 1
		}),
		// Primary Bedroom door from Great Room
		makeOpening('barn_d5', 'barn_int_north_s', 'door_single', 0.47, 2.67, {
			tag: 'D5',
			swingSide: -1
		}),
		// Primary Bath pocket door
		makeOpening('barn_d6', 'barn_int_pbath_w', 'door_pocket', 0.5, 2.5, { tag: 'D6' }),
		// Bedroom 2, Hall Bath, Bedroom 3 doors along east wing wall (y: 14..40, len 26)
		makeOpening('barn_d7', 'barn_int_east_w', 'door_single', 0.17, 2.67, {
			tag: 'D7',
			swingSide: 1
		}),
		makeOpening('barn_d8', 'barn_int_east_w', 'door_single', 0.48, 2.5, {
			tag: 'D8',
			swingSide: 1
		}),
		makeOpening('barn_d9', 'barn_int_east_w', 'door_single', 0.81, 2.67, {
			tag: 'D9',
			swingSide: 1
		}),
		// Exterior windows
		makeOpening('barn_w1', 'barn_ext_n', 'window_double', 0.68, 5.0, { tag: 'W1' }),
		makeOpening('barn_w2', 'barn_ext_n', 'window_single', 0.9, 3.0, { tag: 'W2' }),
		makeOpening('barn_w3', 'barn_ext_e', 'window_double', 0.46, 4.0, { tag: 'W3' }),
		makeOpening('barn_w4', 'barn_ext_e', 'window_single', 0.66, 2.5, { tag: 'W4' }),
		makeOpening('barn_w5', 'barn_ext_e', 'window_double', 0.87, 4.0, { tag: 'W5' }),
		makeOpening('barn_w6', 'barn_ext_s', 'window_picture', 0.28, 6.0, { tag: 'W6' }),
		makeOpening('barn_w7', 'barn_ext_w', 'window_double', 0.5, 4.5, { tag: 'W7' })
	];

	plan.fixtures = [
		// High-Bay Shop (x: 0..24, y: 0..40)
		makeFixture('barn_suv', 'car_suv', 6.5, 26.0, 0),
		makeFixture('barn_sedan', 'car_sedan', 17.5, 26.0, 0),
		makeFixture('barn_bench1', 'workbench', 1.8, 12.0, 270),
		makeFixture('barn_bench2', 'workbench', 1.8, 20.0, 270),
		makeFixture('barn_panel', 'elec_panel_200a', 22.8, 12.0, 270),
		makeFixture('barn_drain', 'mep_floor_drain', 12.0, 24.0, 0),
		// Mudroom & Laundry (x: 24..34, y: 0..14)
		makeFixture('barn_washer', 'washer', 27.5, 1.8, 0),
		makeFixture('barn_dryer', 'dryer', 30.8, 1.8, 0),
		makeFixture('barn_wh', 'water_heater', 32.2, 11.8, 0),
		// Primary Bedroom (x: 34..48, y: 0..14)
		makeFixture('barn_king', 'bed_king', 41.0, 5.2, 0),
		makeFixture('barn_ns1', 'nightstand', 36.2, 2.2, 0),
		makeFixture('barn_ns2', 'nightstand', 45.8, 2.2, 0),
		// Primary Bath (x: 48..60, y: 0..14)
		makeFixture('barn_pvan', 'vanity_double_60', 54.0, 12.2, 180),
		makeFixture('barn_pshw', 'shower_60x36', 51.5, 2.2, 0),
		makeFixture('barn_ptub', 'freestanding_tub', 56.8, 3.0, 0),
		makeFixture('barn_pwc', 'toilet', 58.0, 10.5, 270),
		// Great Room & Kitchen (x: 24..48, y: 14..40)
		makeFixture('barn_fridge', 'fridge_36', 26.2, 16.2, 90),
		makeFixture('barn_range', 'range_30', 26.0, 20.2, 90),
		makeFixture('barn_sink', 'kitchen_sink_double', 26.0, 24.5, 90),
		makeFixture('barn_dw', 'dishwasher', 26.0, 27.2, 90),
		makeFixture('barn_island', 'island_8ft', 31.8, 22.0, 90),
		makeFixture('barn_dining', 'dining_table_6', 41.5, 21.0, 0),
		makeFixture('barn_sofa', 'sofa_sectional_l', 33.0, 32.5, 0),
		makeFixture('barn_ctable', 'coffee_table', 34.0, 36.0, 0),
		makeFixture('barn_fp', 'fireplace', 25.4, 34.0, 90),
		// Bedroom 2 (x: 48..60, y: 14..23)
		makeFixture('barn_bed2', 'bed_queen', 55.2, 18.5, 270),
		// Hall Bath (x: 48..60, y: 23..30)
		makeFixture('barn_htub', 'bathtub_60', 56.5, 28.2, 0),
		makeFixture('barn_hvan', 'vanity_single_36', 53.0, 24.4, 0),
		makeFixture('barn_hwc', 'toilet', 58.2, 24.8, 0),
		// Bedroom 3 (x: 48..60, y: 30..40)
		makeFixture('barn_bed3', 'bed_full', 55.2, 35.0, 270)
	];

	plan.rooms = [
		makeRoom('barn_shop', 12.0, 20.0, 'High-Bay Shop', 'concrete'),
		makeRoom('barn_mud', 29.0, 7.0, 'Mudroom / Laundry', 'tile'),
		makeRoom('barn_pbed', 41.0, 7.0, 'Primary Suite', 'carpet'),
		makeRoom('barn_pbath', 54.0, 7.0, 'Primary Bath', 'tile'),
		makeRoom('barn_great', 36.0, 27.0, 'Great Room & Kitchen', 'hardwood'),
		makeRoom('barn_bed2', 54.0, 18.5, 'Bedroom 2', 'carpet'),
		makeRoom('barn_hbath', 54.0, 26.5, 'Hall Bath', 'tile'),
		makeRoom('barn_bed3', 54.0, 35.0, 'Bedroom 3', 'carpet')
	];

	plan.dimensions = [
		makeDim('barn_dim_n', 0, 0, 60, 0, -2.5),
		makeDim('barn_dim_e', 60, 0, 60, 40, -2.5),
		makeDim('barn_dim_s', 60, 40, 0, 40, -2.5),
		makeDim('barn_dim_w', 0, 40, 0, 0, -2.5)
	];

	return plan;
}

// ======================== TEMPLATE 14: SIDE-BY-SIDE 2-UNIT DUPLEX ========================

function buildDuplexTwoUnit(): FloorPlan {
	const plan = createBlankPlan('Side-by-Side 2-Unit Duplex');
	plan.id = 'tpl_duplex_two_unit';
	plan.projectMeta.sheetNumber = 'A1.13';
	plan.projectMeta.notes =
		'Side-by-Side 2-Unit Duplex (52ft x 30ft, 1,560 sq ft) with shared center party wall, two mirrored 1BR suites, full kitchens, baths & separate entries.';

	plan.walls = [
		// Exterior perimeter: 52'-0" x 30'-0"
		makeWall('dup_ext_n', 0, 0, 52, 0, true),
		makeWall('dup_ext_e', 52, 0, 52, 30, true),
		makeWall('dup_ext_s', 52, 30, 0, 30, true),
		makeWall('dup_ext_w', 0, 30, 0, 0, true),
		// Shared center fire / party wall (x = 26, exterior thickness)
		makeWall('dup_party_wall', 26, 0, 26, 30, true),
		// Unit A partitions (x: 0..26)
		makeWall('dup_a_div', 14, 0, 14, 30, false),
		makeWall('dup_a_bath_n', 14, 16, 26, 16, false),
		makeWall('dup_a_util_n', 14, 24, 26, 24, false),
		// Unit B partitions (x: 26..52, mirrored)
		makeWall('dup_b_div', 38, 0, 38, 30, false),
		makeWall('dup_b_bath_n', 26, 16, 38, 16, false),
		makeWall('dup_b_util_n', 26, 24, 38, 24, false)
	];

	plan.openings = [
		// Separate front entries on south wall (x=7 and x=45)
		makeOpening('dup_da1', 'dup_ext_s', 'door_single', 0.865, 3.0, {
			tag: 'D1',
			swingSide: -1
		}),
		makeOpening('dup_db1', 'dup_ext_s', 'door_single', 0.135, 3.0, {
			tag: 'D2',
			swingSide: -1
		}),
		// Rear patio sliders on north wall (x=7 and x=45)
		makeOpening('dup_da2', 'dup_ext_n', 'door_sliding', 0.135, 6.0, { tag: 'D3' }),
		makeOpening('dup_db2', 'dup_ext_n', 'door_sliding', 0.865, 6.0, { tag: 'D4' }),
		// Unit A interior doors
		makeOpening('dup_da3', 'dup_a_div', 'door_single', 0.4, 2.67, { tag: 'D5', swingSide: 1 }),
		makeOpening('dup_da4', 'dup_a_div', 'door_single', 0.67, 2.5, { tag: 'D6', swingSide: 1 }),
		makeOpening('dup_da5', 'dup_a_div', 'door_bifold', 0.9, 3.0, { tag: 'D7' }),
		// Unit B interior doors
		makeOpening('dup_db3', 'dup_b_div', 'door_single', 0.4, 2.67, { tag: 'D8', swingSide: -1 }),
		makeOpening('dup_db4', 'dup_b_div', 'door_single', 0.67, 2.5, { tag: 'D9', swingSide: -1 }),
		makeOpening('dup_db5', 'dup_b_div', 'door_bifold', 0.9, 3.0, { tag: 'D10' }),
		// Exterior windows
		makeOpening('dup_w1', 'dup_ext_n', 'window_double', 0.385, 4.5, { tag: 'W1' }),
		makeOpening('dup_w2', 'dup_ext_n', 'window_double', 0.615, 4.5, { tag: 'W2' }),
		makeOpening('dup_w3', 'dup_ext_w', 'window_double', 0.3, 4.0, { tag: 'W3' }),
		makeOpening('dup_w4', 'dup_ext_w', 'window_double', 0.7, 4.0, { tag: 'W4' }),
		makeOpening('dup_w5', 'dup_ext_e', 'window_double', 0.3, 4.0, { tag: 'W5' }),
		makeOpening('dup_w6', 'dup_ext_e', 'window_double', 0.7, 4.0, { tag: 'W6' })
	];

	plan.fixtures = [
		// Unit A Living & Kitchen
		makeFixture('dup_a_fridge', 'fridge_30', 2.0, 2.0, 90),
		makeFixture('dup_a_range', 'range_30', 1.8, 6.0, 90),
		makeFixture('dup_a_sink', 'kitchen_sink_single', 1.8, 10.0, 90),
		makeFixture('dup_a_dining', 'dining_table_round', 9.5, 6.5, 0),
		makeFixture('dup_a_sofa', 'sofa_3seat', 3.0, 20.5, 90),
		makeFixture('dup_a_ctable', 'coffee_table', 6.5, 20.5, 90),
		makeFixture('dup_a_media', 'media_console', 12.6, 20.5, 270),
		// Unit A Bedroom, Bath & Laundry
		makeFixture('dup_a_bed', 'bed_queen', 21.2, 6.5, 270),
		makeFixture('dup_a_dresser', 'dresser_6drawer', 15.8, 6.5, 90),
		makeFixture('dup_a_tub', 'bathtub_60', 23.8, 20.0, 90),
		makeFixture('dup_a_vanity', 'vanity_single_36', 18.5, 17.4, 0),
		makeFixture('dup_a_wc', 'toilet', 18.5, 22.2, 180),
		makeFixture('dup_a_washer', 'washer', 20.0, 28.0, 180),
		makeFixture('dup_a_dryer', 'dryer', 23.2, 28.0, 180),
		// Unit B Living & Kitchen (mirrored)
		makeFixture('dup_b_fridge', 'fridge_30', 50.0, 2.0, 270),
		makeFixture('dup_b_range', 'range_30', 50.2, 6.0, 270),
		makeFixture('dup_b_sink', 'kitchen_sink_single', 50.2, 10.0, 270),
		makeFixture('dup_b_dining', 'dining_table_round', 42.5, 6.5, 0),
		makeFixture('dup_b_sofa', 'sofa_3seat', 49.0, 20.5, 270),
		makeFixture('dup_b_ctable', 'coffee_table', 45.5, 20.5, 270),
		makeFixture('dup_b_media', 'media_console', 39.4, 20.5, 90),
		// Unit B Bedroom, Bath & Laundry (mirrored, back-to-back wet wall)
		makeFixture('dup_b_bed', 'bed_queen', 30.8, 6.5, 90),
		makeFixture('dup_b_dresser', 'dresser_6drawer', 36.2, 6.5, 270),
		makeFixture('dup_b_tub', 'bathtub_60', 28.2, 20.0, 270),
		makeFixture('dup_b_vanity', 'vanity_single_36', 33.5, 17.4, 0),
		makeFixture('dup_b_wc', 'toilet', 33.5, 22.2, 180),
		makeFixture('dup_b_washer', 'washer', 32.0, 28.0, 180),
		makeFixture('dup_b_dryer', 'dryer', 28.8, 28.0, 180)
	];

	plan.rooms = [
		makeRoom('dup_a_living', 7.0, 15.0, 'Unit A Living & Kitchen', 'hardwood'),
		makeRoom('dup_a_bed', 20.0, 8.0, 'Unit A Bedroom', 'carpet'),
		makeRoom('dup_a_bath', 20.0, 20.0, 'Unit A Bath', 'tile'),
		makeRoom('dup_a_laundry', 20.0, 27.0, 'Unit A Laundry', 'tile'),
		makeRoom('dup_b_living', 45.0, 15.0, 'Unit B Living & Kitchen', 'hardwood'),
		makeRoom('dup_b_bed', 32.0, 8.0, 'Unit B Bedroom', 'carpet'),
		makeRoom('dup_b_bath', 32.0, 20.0, 'Unit B Bath', 'tile'),
		makeRoom('dup_b_laundry', 32.0, 27.0, 'Unit B Laundry', 'tile')
	];

	plan.dimensions = [
		makeDim('dup_dim_n', 0, 0, 52, 0, -2.5),
		makeDim('dup_dim_e', 52, 0, 52, 30, -2.5),
		makeDim('dup_dim_s', 52, 30, 0, 30, -2.5),
		makeDim('dup_dim_w', 0, 30, 0, 0, -2.5)
	];

	return plan;
}

export const STARTER_TEMPLATES: Array<{
	id: string;
	name: string;
	subtitle: string;
	approxSqFt: number;
	category: string;
	build: () => FloorPlan;
}> = [
	{
		id: 'craftsman-2br',
		name: '2-Bedroom Craftsman Cottage',
		subtitle: 'Open living/kitchen, 2 full baths, walk-in closet & patio slider',
		approxSqFt: 1180,
		category: 'Residential',
		build: buildCraftsman2BR
	},
	{
		id: 'kitchen-remodel',
		name: 'Modern Kitchen & Island Remodel',
		subtitle: '8ft island, walk-in pantry, butler bar & breakfast nook',
		approxSqFt: 340,
		category: 'Remodel',
		build: buildKitchenRemodel
	},
	{
		id: 'primary-bath',
		name: 'Primary Bathroom Suite',
		subtitle: 'Double vanity, freestanding tub, walk-in shower & private WC',
		approxSqFt: 165,
		category: 'Remodel',
		build: buildPrimaryBath
	},
	{
		id: 'backyard-adu',
		name: 'Backyard ADU Studio',
		subtitle: 'Efficient studio layout with full kitchen, bath & laundry closet',
		approxSqFt: 540,
		category: 'ADU',
		build: buildBackyardADU
	},
	{
		id: 'garage-conversion-adu',
		name: '2-Car Garage Conversion ADU',
		subtitle: '20ft x 22ft studio ADU with full bath, galley kitchen & front windows',
		approxSqFt: 440,
		category: 'ADU',
		build: buildGarageConversionADU
	},
	{
		id: 'adu-2br-960',
		name: '2-Bedroom Backyard ADU',
		subtitle: '32ft x 30ft detached 2BR ADU with central living core, bath & laundry',
		approxSqFt: 960,
		category: 'ADU',
		build: buildAdu2BR960
	},
	{
		id: 'ranch-3br',
		name: '3-Bedroom Ranch Home',
		subtitle: 'Single-story split-bedroom plan with great room & 2-car garage',
		approxSqFt: 1740,
		category: 'Residential',
		build: buildRanch3BR
	},
	{
		id: 'studio-office',
		name: 'Open Studio / Small Office',
		subtitle: 'Open desk bays, glass conference room, reception & kitchenette',
		approxSqFt: 1250,
		category: 'Commercial',
		build: buildStudioOffice
	},
	{
		id: 'living-room',
		name: 'Living & Dining Room Layout',
		subtitle: '22ft x 16ft open living and dining plan with sectional, media console & patio slider',
		approxSqFt: 352,
		category: 'Room Layout',
		build: buildLivingRoom
	},
	{
		id: 'two-story-house-1840',
		name: '2-Story Modern House — 1,904 sq ft',
		subtitle: '34ft x 28ft 2-story residence with aligned stairs, 3 bedrooms, 2.5 baths & full ground floor',
		approxSqFt: 1904,
		category: 'Multi-Story',
		build: buildTwoStoryHouse1840
	},
	{
		id: 'finished-basement-suite',
		name: 'Finished Basement Suite (1BR + Wet Bar)',
		subtitle: '36ft x 26ft lower-level suite (Level B1) with rec lounge, wet bar, egress bedroom, full bath & utility room',
		approxSqFt: 936,
		category: 'Basement & Garage',
		build: buildFinishedBasementSuite
	},
	{
		id: 'detached-garage-workshop',
		name: 'Detached 2-Car Garage & Workshop',
		subtitle: '28ft x 24ft detached 2-car garage with two 9ft overhead bays, dedicated workshop zone & utility closet',
		approxSqFt: 672,
		category: 'Basement & Garage',
		build: buildDetachedGarageWorkshop
	},
	{
		id: 'barndominium-3br',
		name: 'Barndominium 3-Bed + High-Bay Shop',
		subtitle: '60ft x 40ft barndominium with 24ft x 40ft shop bay, open great room, primary suite, 2 bedrooms & mudroom',
		approxSqFt: 2400,
		category: 'Residential',
		build: buildBarndominium3BR
	},
	{
		id: 'duplex-two-unit',
		name: 'Side-by-Side 2-Unit Duplex',
		subtitle: '52ft x 30ft two-unit duplex with shared center party wall, mirrored 1-bed suites & separate front entries',
		approxSqFt: 1560,
		category: 'Multi-Family',
		build: buildDuplexTwoUnit
	}
];
