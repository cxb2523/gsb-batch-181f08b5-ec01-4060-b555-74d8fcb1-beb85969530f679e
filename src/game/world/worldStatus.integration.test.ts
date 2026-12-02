import { beforeEach, describe, expect, test, vi } from 'vitest';
import { refreshWorldStatus } from './worldStatus';
import createWorldPlayer from './worldPlayer';
import state from '../../state/state';
import { START_DATE } from '../../constants';
import * as utils from '../../utils';

/*
  Integration test: the real wind/current data lookup, the real ship speed
  formula and the real world player run together. Only the binary game assets
  and the DOM-based interface are mocked.
 */

const data: Record<number, number> = {
  // area 0: summer wind direction/speed
  0: 0,
  450: 3,
  // area 0: winter wind direction/speed
  900: 6,
  1350: 4,
  // area 1: summer wind direction/speed, deliberately different
  1: 2,
  451: 5,
  // area 0 current direction/speed
  1800: 1,
  2250: 2,
};

vi.mock('../../assets', () => ({
  default: {
    data: () => data,
  },
}));

const indicatorSpies = vi.hoisted(() => ({
  indicators: vi.fn(),
  playerFleetDirection: vi.fn(),
  playerFleetSpeed: vi.fn(),
}));

vi.mock('../../state/updateInterface', () => ({
  default: indicatorSpies,
}));

vi.mock('../../state/selectors', () => ({
  getCaptain: () => ({
    navigationLevel: 1,
    stats: { seamanship: 80 },
  }),
}));

const setupPlayer = () => {
  state.fleets['1'] = {
    position: { x: 0, y: 0 },
    ships: [{ id: '1', name: 'ship', crew: 5, cargo: [], durability: 100 }],
  };
  state.timePassed = 0;
  state.seaArea = undefined;
  state.isSummer = undefined;
  state.wind = { direction: 0, speed: 0 };
  state.current = { direction: 0, speed: 0 };

  return createWorldPlayer({ x: 0, y: 0 }, 0, 'n');
};

describe('sailing environment refresh (integration)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(Math, 'random').mockReturnValue(0.4);
  });

  test('wind, current and speed stay in sync after entering a new sea area', () => {
    const player = setupPlayer();
    player.setHeading('n');

    // area 0, summer: wind direction 0, speed 3; current direction 1, speed 2
    refreshWorldStatus(player);

    expect(state.wind).toEqual({ direction: 0, speed: 3 });
    expect(state.current).toEqual({ direction: 1, speed: 2 });

    const firstSpeed = player.speed();
    expect(firstSpeed).toBeGreaterThan(0);
    expect(indicatorSpies.playerFleetSpeed).toHaveBeenLastCalledWith(
      firstSpeed,
    );
    expect(indicatorSpies.indicators).toHaveBeenLastCalledWith({
      wind: state.wind,
      current: state.current,
    });

    // sail into area 1 (x = 72): the new area's wind and current are fetched
    state.fleets['1'].position = { x: 72, y: 0 };
    refreshWorldStatus(player);

    expect(state.seaArea).toEqual(1);
    expect(state.wind).toEqual({ direction: 2, speed: 5 });
    expect(indicatorSpies.indicators).toHaveBeenLastCalledWith({
      wind: state.wind,
      current: state.current,
    });

    const secondSpeed = player.speed();
    expect(indicatorSpies.playerFleetSpeed).toHaveBeenLastCalledWith(
      secondSpeed,
    );
  });

  test('an empty heading results in a speed of 0', () => {
    const player = setupPlayer();

    expect(player.heading()).toEqual('');

    refreshWorldStatus(player);

    expect(player.speed()).toEqual(0);
    expect(indicatorSpies.playerFleetSpeed).toHaveBeenCalledWith(0);
    // the environment is still refreshed even though the ship is stationary
    expect(state.wind).toEqual({ direction: 0, speed: 3 });
  });

  test('repeated refreshes in the same area and season do not re-roll the wind', () => {
    const player = setupPlayer();
    const randomSpy = vi.spyOn(utils, 'random');

    refreshWorldStatus(player);

    const windAfterFirstRefresh = { ...state.wind };
    const randomCallsAfterFirstRefresh = randomSpy.mock.calls.length;

    refreshWorldStatus(player);
    refreshWorldStatus(player);
    refreshWorldStatus(player);

    expect(state.wind).toEqual(windAfterFirstRefresh);
    expect(randomSpy.mock.calls.length).toEqual(randomCallsAfterFirstRefresh);
  });

  test('a season change fetches different wind data', () => {
    const player = setupPlayer();

    // START_DATE is in May (summer)
    expect(getIsSummerAt(0)).toEqual(true);

    refreshWorldStatus(player);

    expect(state.wind).toEqual({ direction: 0, speed: 3 });
    expect(state.isSummer).toEqual(true);

    // advance by half a year so winter begins
    state.timePassed = 60 * 24 * 180;
    expect(getIsSummerAt(state.timePassed)).toEqual(false);

    refreshWorldStatus(player);

    expect(state.isSummer).toEqual(false);
    expect(state.wind).toEqual({ direction: 6, speed: 4 });
  });

  test('the speed indicator always matches the internal speed', () => {
    const player = setupPlayer();

    player.setHeading('e');
    refreshWorldStatus(player);

    expect(indicatorSpies.playerFleetSpeed).toHaveBeenLastCalledWith(
      player.speed(),
    );

    player.setHeading('');

    expect(player.speed()).toEqual(0);
    expect(indicatorSpies.playerFleetSpeed).toHaveBeenLastCalledWith(0);
  });
});

const getIsSummerAt = (timePassed: number) => {
  const date = new Date(START_DATE);
  date.setMinutes(date.getMinutes() + timePassed);
  const month = date.getMonth();

  return month >= 3 && month < 9;
};
