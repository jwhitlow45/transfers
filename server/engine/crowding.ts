import type { Crowding, NearbyResponse, StopResponse, TrackResponse, TripResponse } from '../../shared/api.ts';
import type { JourneysResponse } from '../../shared/journeys.ts';

// How full a trip's vehicle is now, by trip key, or null where the feed does not say (see
// Realtime.crowding in realtime/manager.ts).
export type CrowdingOf = (trip: string) => Crowding | null;

// Each answer is built first and told how full its vehicles are after, from one lookup by trip,
// so the planners stay as they are. Only a live trip that has left its first stop is asked: one the
// schedule alone knows has no vehicle on it yet, and a vehicle yet to start the trip reports the
// load of its layover or its last trip, which says nothing of this one.
const add = (item: { trip: string; live: boolean; canceled?: boolean; notStarted?: true; crowding?: Crowding } | null | undefined, of: CrowdingOf) => {
  if (!item?.live || item.canceled || item.notStarted) return;
  const crowding = of(item.trip);
  if (crowding) item.crowding = crowding;
};

export function tripCrowding(response: TripResponse, of: CrowdingOf) {
  for (const group of response.groups) {
    for (const departure of group.departures) {
      add(departure, of);
      for (const connection of departure.connections) add(connection, of);
    }
  }
  add(response.pinned?.first, of);
  add(response.pinned?.second, of);
  return response;
}

export function stopCrowding(response: StopResponse, of: CrowdingOf) {
  for (const row of response.rows) for (const arrival of row.arrivals) add(arrival, of);
  add(response.pinned?.first, of);
  add(response.pinned?.second, of);
  return response;
}

export function nearbyCrowding(response: NearbyResponse, of: CrowdingOf) {
  for (const stop of response.nearby) for (const arrival of stop.arrivals) add(arrival, of);
  return response;
}

export function journeysCrowding(response: JourneysResponse, of: CrowdingOf) {
  for (const journey of response.journeys) for (const leg of journey.legs) if (leg.kind === 'ride') add(leg, of);
  return response;
}

// A map's vehicle, where it is reported rather than estimated, and its transfer's, each once it has
// started its trip.
export function trackCrowding(response: TrackResponse, of: CrowdingOf, trip: string, transferTrip: string | null) {
  const set = (leg: Pick<TrackResponse, 'vehicle' | 'notStarted'> | undefined, key: string | null) => {
    const vehicle = leg?.vehicle;
    const crowding = vehicle && !vehicle.estimate && !leg.notStarted && key ? of(key) : null;
    if (vehicle && crowding) vehicle.crowding = crowding;
  };
  set(response, trip);
  set(response.transfer, transferTrip);
  return response;
}
