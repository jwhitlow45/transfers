import { deepStrictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import { CrowdingTrust, crowdingOf } from './crowding.ts';
import type { RtVehicle, VehicleSnapshot } from './snapshot.ts';

const NOW = 1_796_777_235;
const vehicle = (route: string, occupancy: RtVehicle['occupancy'], at: number | null = NOW - 30): RtVehicle => ({ lat: 37.78, lon: -122.41, bearing: null, at, stopId: null, sequence: null, route, occupancy });
const snapshot = (fetchedAt: number, vehicles: [string, RtVehicle][]): VehicleSnapshot => ({ fetchedAt, byTrip: new Map(vehicles) });

test("each of the feed's occupancy values is read as the level it says, and those that say nothing as none", () => {
  deepStrictEqual(
    (['EMPTY', 'MANY_SEATS_AVAILABLE', 'FEW_SEATS_AVAILABLE', 'STANDING_ROOM_ONLY', 'CRUSHED_STANDING_ROOM_ONLY', 'FULL', 'NOT_ACCEPTING_PASSENGERS', 'NO_DATA_AVAILABLE', 'NOT_BOARDABLE', null] as const).map(crowdingOf),
    ['seats', 'seats', 'few', 'standing', 'full', 'full', 'full', null, null, null],
  );
});

test('EMPTY counts only on a route that has reported another level within a week, and an old report not at all', () => {
  const trust = new CrowdingTrust();
  // Every cable car says EMPTY at rush hour, while the 14's buses say more.
  trust.note(snapshot(NOW, [['SF:c1', vehicle('SF:PH', 'EMPTY')], ['SF:b1', vehicle('SF:14', 'STANDING_ROOM_ONLY')], ['SF:b2', vehicle('SF:14', 'EMPTY')]]));
  deepStrictEqual(trust.crowding(vehicle('SF:PH', 'EMPTY'), NOW), null);
  deepStrictEqual(trust.crowding(vehicle('SF:14', 'EMPTY'), NOW), 'seats');
  // Any other level is believed on any route.
  deepStrictEqual(trust.crowding(vehicle('SF:PH', 'FEW_SEATS_AVAILABLE'), NOW), 'few');
  // A week on with no other level since, the 14's EMPTY is not believed either.
  deepStrictEqual(trust.crowding(vehicle('SF:14', 'EMPTY', NOW + 8 * 86_400 - 30), NOW + 8 * 86_400), null);
  // A vehicle's report from over ten minutes ago says nothing of now.
  deepStrictEqual(trust.crowding(vehicle('SF:14', 'FULL', NOW - 11 * 60), NOW), null);
  deepStrictEqual(trust.crowding(vehicle('SF:14', 'FULL', null), NOW), 'full');
});

test('only a report fresh enough to show earns a route trust, dated when the vehicle made it', () => {
  const trust = new CrowdingTrust();
  // A vehicle whose last word, eight days old, is still in every fetch never earns its route trust.
  const ghost = vehicle('SF:PH', 'STANDING_ROOM_ONLY', NOW - 8 * 86_400);
  trust.note(snapshot(NOW - 60, [['SF:c1', ghost]]));
  trust.note(snapshot(NOW, [['SF:c1', ghost]]));
  deepStrictEqual(trust.crowding(vehicle('SF:PH', 'EMPTY'), NOW), null);
  // Trust runs a week from the report, not from the fetch that carried it.
  trust.note(snapshot(NOW, [['SF:b1', vehicle('SF:14', 'FEW_SEATS_AVAILABLE', NOW - 5 * 60)]]));
  deepStrictEqual(trust.crowding(vehicle('SF:14', 'EMPTY', NOW + 7 * 86_400 - 6 * 60), NOW + 7 * 86_400 - 6 * 60), 'seats');
  deepStrictEqual(trust.crowding(vehicle('SF:14', 'EMPTY', NOW + 7 * 86_400 - 4 * 60), NOW + 7 * 86_400 - 4 * 60), null);
});
