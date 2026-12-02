import state from '../../state/state';
import updateInterface from '../../state/updateInterface';
import { START_DATE } from '../../constants';
import { getCurrent, getIsSummer, getSeaArea, getWind } from './windCurrent';
import type { WorldPlayer } from './worldPlayer';

/*
  Single entry point for the sailing environment.

  Wind and currents are looked up by sea area and season. The latest data is
  only fetched when the ship enters a new sea area or the season changes, so
  repeating the refresh within the same area and season never re-rolls the
  random wind variation and the displayed speed never jitters.

  After the environment has been brought up to date, the ship speed is always
  recomputed from the refreshed wind and the current heading, keeping the
  speed indicator in sync with the internal state. An empty heading means the
  ship is stationary, so the speed is 0.
 */
export const refreshWindCurrent = () => {
  const { position } = state.fleets['1'];

  if (!position) {
    throw Error('Player fleet position is not set');
  }

  const seaArea = getSeaArea(position);
  const isSummer = getIsSummer(START_DATE, state.timePassed);

  if (state.seaArea === seaArea && state.isSummer === isSummer) {
    return;
  }

  state.seaArea = seaArea;
  state.isSummer = isSummer;

  const wind = getWind(seaArea, isSummer);
  const current = getCurrent(seaArea);

  state.wind = wind;
  state.current = current;

  updateInterface.indicators({
    wind,
    current,
  });
};

export const refreshWorldStatus = (player: WorldPlayer) => {
  refreshWindCurrent();
  player.updateSpeed();
};
