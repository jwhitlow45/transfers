import type { Crowding } from '../../shared/api.ts';
import type { OccupancyStatus } from './feed.ts';
import type { RtVehicle, VehicleSnapshot } from './snapshot.ts';

// A level other than EMPTY makes a route's EMPTY believable for this long (see CrowdingTrust).
const TRUSTED_SECONDS = 7 * 86_400;
// A vehicle's own report this old says nothing about how full it is now.
const REPORT_SECONDS = 10 * 60;

// The feed's occupancy in the app's four levels. The spec says its values need not form a scale,
// so each is read as what it says: EMPTY and MANY_SEATS_AVAILABLE both leave seats free, and every
// value past standing room is full. NO_DATA_AVAILABLE and NOT_BOARDABLE say nothing.
export function crowdingOf(status: OccupancyStatus | null): Crowding | null {
  switch (status) {
    case 'EMPTY':
    case 'MANY_SEATS_AVAILABLE':
      return 'seats';
    case 'FEW_SEATS_AVAILABLE':
      return 'few';
    case 'STANDING_ROOM_ONLY':
      return 'standing';
    case 'CRUSHED_STANDING_ROOM_ONLY':
    case 'FULL':
    case 'NOT_ACCEPTING_PASSENGERS':
      return 'full';
    default:
      return null;
  }
}

// Which routes' EMPTY to believe. Some vehicles send EMPTY whatever is on board: at 4:47 PM on a
// weekday (2026-12-08) every Muni cable car and F line streetcar said EMPTY, while the routes
// around them reported every level. EMPTY counts only on a route whose vehicles have reported
// another level within a week, so a counter that never says more is taken as saying nothing.
// It starts empty, so after a restart a route's EMPTY waits for one of its vehicles to say more.
// Only a report fresh enough to show counts, dated when the vehicle made it, so a vehicle whose
// last word is old cannot keep renewing its route's trust.
export class CrowdingTrust {
  private readonly reported = new Map<string, number>();

  note(snapshot: VehicleSnapshot) {
    for (const { route, occupancy, at } of snapshot.byTrip.values()) {
      const madeAt = at ?? snapshot.fetchedAt;
      if (!route || occupancy === 'EMPTY' || !crowdingOf(occupancy) || snapshot.fetchedAt - madeAt > REPORT_SECONDS) continue;
      if (madeAt > (this.reported.get(route) ?? -Infinity)) this.reported.set(route, madeAt);
    }
  }

  // How full `vehicle` is, or null when its report is old or not to be believed.
  crowding(vehicle: RtVehicle, now: number): Crowding | null {
    if (vehicle.at !== null && now - vehicle.at > REPORT_SECONDS) return null;
    if (vehicle.occupancy === 'EMPTY') {
      const reported = vehicle.route ? this.reported.get(vehicle.route) : undefined;
      if (reported === undefined || now - reported > TRUSTED_SECONDS) return null;
    }
    return crowdingOf(vehicle.occupancy);
  }
}
