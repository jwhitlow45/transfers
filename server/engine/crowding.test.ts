import { deepStrictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import type { Departure, StopResponse, TrackResponse, TripResponse } from '../../shared/api.ts';
import { stopCrowding, trackCrowding, tripCrowding } from './crowding.ts';

const of = (trip: string) => (({ 'SF:on': 'few', 'SF:first': 'standing', 'SF:map': 'full', 'SF:sched': 'seats', 'SF:gone': 'full' }) as const)[trip as 'SF:on'] ?? null;

test('every live vehicle of an answer is told how full it is, but not one the schedule alone knows, a canceled one, or one yet to start its trip', () => {
  const departure = (trip: string, live: boolean, more: Partial<Departure> = {}): Departure => ({ trip, route: 'SF:48', at: 1, delay: null, live, connections: [], ...more });
  const response = {
    groups: [
      {
        departures: [
          departure('SF:on', true, { connections: [{ trip: 'SF:first', route: 'SF:14', departs: 0, departDelay: null, arrives: 1, arriveDelay: null, live: true, transfer: 3 }] }),
          departure('SF:sched', false),
          departure('SF:gone', true, { canceled: true }),
          departure('SF:first', true, { notStarted: true }),
        ],
      },
    ],
    pinned: { first: null, second: { trip: 'SF:on', route: 'SF:48', on: null, off: null, live: true } },
  } as unknown as TripResponse;
  const [on, sched, gone, waiting] = tripCrowding(response, of).groups[0]!.departures;
  deepStrictEqual([on!.crowding, on!.connections[0]!.crowding, sched!.crowding, gone!.crowding, waiting!.crowding, response.pinned?.second?.crowding], ['few', 'standing', undefined, undefined, undefined, 'few']);
  const stop = stopCrowding({ rows: [{ arrivals: [{ trip: 'SF:on', route: 'SF:48', at: 1, delay: null, live: true }] }] } as unknown as StopResponse, of);
  deepStrictEqual(stop.rows[0]!.arrivals[0]!.crowding, 'few');
});

test("a map's vehicle is told how full it is where the feed reports it, not where it is estimated", () => {
  const vehicle = (estimate?: 'predicted') => ({ x: 0, y: 0, bearing: null, at: null, ...(estimate ? { estimate } : {}) });
  const reported = trackCrowding({ vehicle: vehicle(), transfer: { vehicle: vehicle('predicted') } } as unknown as TrackResponse, of, 'SF:map', 'SF:on');
  deepStrictEqual([reported.vehicle?.crowding, reported.transfer?.vehicle?.crowding], ['full', undefined]);
  // A vehicle yet to start the trip reports its layover's load, not the trip's.
  const waiting = trackCrowding({ vehicle: vehicle(), notStarted: true, transfer: { vehicle: vehicle() } } as unknown as TrackResponse, of, 'SF:map', 'SF:on');
  deepStrictEqual([waiting.vehicle?.crowding, waiting.transfer?.vehicle?.crowding], [undefined, 'few']);
});
