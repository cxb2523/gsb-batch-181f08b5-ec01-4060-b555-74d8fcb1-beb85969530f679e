import { beforeEach, describe, expect, test, vi } from 'vitest';
import { refreshWindCurrent, refreshWorldStatus } from './worldStatus';
import type { WorldPlayer } from './worldPlayer';

interface MockState {
  fleets: {
    '1': { position: { x: number; y: number } | undefined };
  };
  timePassed: number;
  seaArea: number | undefined;
  isSummer: boolean | undefined;
  wind: { direction: number; speed: number };
  current: { direction: number; speed: number };
}

const mocks = vi.hoisted(() => {
  const state: MockState = {
    fleets: {
      '1': { position: { x: 0, y: 0 } },
    },
    timePassed: 0,
    seaArea: undefined,
    isSummer: undefined,
    wind: { direction: 0, speed: 0 },
    current: { direction: 0, speed: 0 },
  };

  return {
    state,
    indicators: vi.fn(),
    getSeaArea: vi.fn(),
    getIsSummer: vi.fn(),
    getWind: vi.fn(),
    getCurrent: vi.fn(),
    updateSpeed: vi.fn(),
  };
});

vi.mock('../../state/state', () => ({ default: mocks.state }));

vi.mock('../../state/updateInterface', () => ({
  default: {
    indicators: mocks.indicators,
  },
}));

vi.mock('./windCurrent', () => ({
  getSeaArea: mocks.getSeaArea,
  getIsSummer: mocks.getIsSummer,
  getWind: mocks.getWind,
  getCurrent: mocks.getCurrent,
}));

const createPlayer = (): WorldPlayer =>
  ({ updateSpeed: mocks.updateSpeed }) as unknown as WorldPlayer;

const windA = { direction: 2, speed: 3 };
const windB = { direction: 5, speed: 6 };
const currentA = { direction: 1, speed: 2 };
const currentB = { direction: 4, speed: 5 };

const resetState = () => {
  mocks.state.fleets['1'].position = { x: 0, y: 0 };
  mocks.state.timePassed = 0;
  mocks.state.seaArea = undefined;
  mocks.state.isSummer = undefined;
  mocks.state.wind = { direction: 0, speed: 0 };
  mocks.state.current = { direction: 0, speed: 0 };

  mocks.getIsSummer.mockReturnValue(true);
};

describe('refreshWindCurrent', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetState();
  });

  test('entering a new sea area fetches the wind and current of that area', () => {
    mocks.getSeaArea.mockReturnValue(0);
    mocks.getWind.mockReturnValue(windA);
    mocks.getCurrent.mockReturnValue(currentA);

    refreshWindCurrent();

    expect(mocks.getWind).toHaveBeenCalledWith(0, true);
    expect(mocks.getCurrent).toHaveBeenCalledWith(0);
    expect(mocks.state.seaArea).toEqual(0);
    expect(mocks.state.wind).toEqual(windA);
    expect(mocks.state.current).toEqual(currentA);
  });

  test('the wind and current indicators are refreshed together with the state', () => {
    mocks.getSeaArea.mockReturnValue(0);
    mocks.getWind.mockReturnValue(windA);
    mocks.getCurrent.mockReturnValue(currentA);

    refreshWindCurrent();

    expect(mocks.indicators).toHaveBeenCalledWith({
      wind: windA,
      current: currentA,
    });
  });

  test('repeating the refresh within the same sea area and season is stable', () => {
    mocks.getSeaArea.mockReturnValue(0);
    mocks.getWind.mockReturnValue(windA);
    mocks.getCurrent.mockReturnValue(currentA);

    refreshWindCurrent();
    refreshWindCurrent();
    refreshWindCurrent();

    expect(mocks.getWind).toHaveBeenCalledTimes(1);
    expect(mocks.getCurrent).toHaveBeenCalledTimes(1);
    expect(mocks.indicators).toHaveBeenCalledTimes(1);
    expect(mocks.state.wind).toEqual(windA);
    expect(mocks.state.current).toEqual(currentA);
  });

  test('entering another sea area fetches new wind and current data', () => {
    mocks.getSeaArea.mockReturnValueOnce(0).mockReturnValueOnce(1);
    mocks.getWind.mockReturnValueOnce(windA).mockReturnValueOnce(windB);
    mocks.getCurrent
      .mockReturnValueOnce(currentA)
      .mockReturnValueOnce(currentB);

    refreshWindCurrent();
    refreshWindCurrent();

    expect(mocks.getWind).toHaveBeenLastCalledWith(1, true);
    expect(mocks.getCurrent).toHaveBeenLastCalledWith(1);
    expect(mocks.state.seaArea).toEqual(1);
    expect(mocks.state.wind).toEqual(windB);
    expect(mocks.state.current).toEqual(currentB);
  });

  test('a season change refetches the wind data for the current sea area', () => {
    mocks.getSeaArea.mockReturnValue(0);
    mocks.getIsSummer
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(true)
      .mockReturnValueOnce(false);
    mocks.getWind.mockReturnValueOnce(windA).mockReturnValueOnce(windB);
    mocks.getCurrent.mockReturnValue(currentA);

    refreshWindCurrent();
    refreshWindCurrent();

    // still summer: no refetch
    expect(mocks.getWind).toHaveBeenCalledTimes(1);

    refreshWindCurrent();

    expect(mocks.getWind).toHaveBeenLastCalledWith(0, false);
    expect(mocks.state.isSummer).toEqual(false);
    expect(mocks.state.wind).toEqual(windB);
  });

  test('throws when the player fleet has no position', () => {
    mocks.state.fleets['1'].position = undefined;

    expect(() => refreshWindCurrent()).toThrow(
      'Player fleet position is not set',
    );
  });
});

describe('refreshWorldStatus', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetState();
  });

  test('wind, current and speed are refreshed together in the right order', () => {
    const player = createPlayer();
    const callOrder: string[] = [];

    mocks.getSeaArea.mockReturnValue(0);
    mocks.getWind.mockImplementation(() => {
      callOrder.push('wind');
      return windA;
    });
    mocks.getCurrent.mockImplementation(() => {
      callOrder.push('current');
      return currentA;
    });
    mocks.updateSpeed.mockImplementation(() => {
      callOrder.push('speed');
    });

    refreshWorldStatus(player);

    expect(callOrder).toEqual(['wind', 'current', 'speed']);
    expect(mocks.updateSpeed).toHaveBeenCalledOnce();
  });

  test('the speed is always recomputed, even when the environment is unchanged', () => {
    const player = createPlayer();

    mocks.getSeaArea.mockReturnValue(0);
    mocks.getWind.mockReturnValue(windA);
    mocks.getCurrent.mockReturnValue(currentA);

    refreshWorldStatus(player);
    refreshWorldStatus(player);

    expect(mocks.getWind).toHaveBeenCalledTimes(1);
    expect(mocks.getCurrent).toHaveBeenCalledTimes(1);
    expect(mocks.updateSpeed).toHaveBeenCalledTimes(2);
  });
});
