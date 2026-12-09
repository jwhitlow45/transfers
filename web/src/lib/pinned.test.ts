import { deepStrictEqual, strictEqual } from 'node:assert/strict';
import { test } from 'node:test';
import type { Connection, Departure, PinnedTrip, TripResponse } from '../../../shared/api.ts';
import { LONG_ENDED_MS, longEnded, pinOf, pinToastText, pinnedDestination, pinnedEnd, pinnedFor, pinnedNow, pinnedPhase, pinnedTransfer, samePin, scheduledAt, steadyPinned, unpinTiming } from './pinned.ts';

// BART from Montgomery at 8:00, off at 24th St at 8:08, then the 48 there at 8:17 to Potrero at 8:27.
const trip: PinnedTrip = {
  first: { trip: 'BA:b3', route: 'BA:Yellow', on: { stop: 'BA:901209', at: 800, delay: 0 }, off: { stop: 'BA:901609', at: 808, delay: 0 }, live: true },
  second: { trip: 'SF:m3', route: 'SF:48', on: { stop: 'SF:13477', at: 817, delay: null }, off: { stop: 'SF:13500', at: 827, delay: null }, live: false },
};
const minutes = (pinned: PinnedTrip) => ({ ...pinned, first: { ...pinned.first!, on: { ...pinned.first!.on!, at: 800 * 60 }, off: { ...pinned.first!.off!, at: 808 * 60 } }, second: { ...pinned.second!, on: { ...pinned.second!.on!, at: 817 * 60 }, off: pinned.second!.off && { ...pinned.second!.off, at: 827 * 60 } } });

test('a pinned trip goes from waiting, to riding, to changing, to riding again, to done', () => {
  deepStrictEqual(
    [799, 800, 807, 808, 816, 817, 826, 827].map((at) => pinnedPhase(trip, at)),
    ['wait', 'ride', 'ride', 'change', 'change', 'ride-second', 'ride-second', 'done'],
  );
});

test('a pinned vehicle yet to leave the first stop of its trip is still to come, whatever its times', () => {
  const waiting = { ...trip, second: { ...trip.second!, notStarted: true as const } };
  deepStrictEqual([817, 830].map((at) => pinnedPhase(waiting, at)), ['change', 'change']);
  const firstWaiting = { ...trip, first: { ...trip.first!, notStarted: true as const } };
  strictEqual(pinnedPhase(firstWaiting, 805), 'wait');
});

test('a pinned trip with no destination ends once the second vehicle leaves, and one with no first vehicle starts by waiting for the second', () => {
  const noDestination = { ...trip, second: { ...trip.second!, off: null } };
  strictEqual(pinnedPhase(noDestination, 817), 'done');
  strictEqual(pinnedEnd(noDestination), 817);
  strictEqual(pinnedEnd(trip), 827);
  strictEqual(pinnedPhase({ second: trip.second }, 700), 'change');
});

test('a pinned transfer counts whole minutes and goes negative once missed', () => {
  strictEqual(pinnedTransfer(minutes(trip)), 9);
  const late = minutes(trip);
  late.first!.off!.at = 818 * 60;
  strictEqual(pinnedTransfer(late), -1);
  strictEqual(pinnedTransfer({ second: trip.second }), null);
});

test('until the answer for a new pin arrives, the results it was pinned from stand in', () => {
  const data = {
    from: 'BA:901209',
    groups: [
      {
        alight: 'BA:901609',
        board: 'SF:13477',
        departures: [
          {
            trip: 'SF:m3',
            route: 'SF:48',
            at: 817,
            delay: 60,
            live: true,
            destination: 827,
            connections: [{ trip: 'BA:b3', route: 'BA:Yellow', departs: 800, departDelay: 0, arrives: 808, arriveDelay: 0, live: true, transfer: 9 }],
          },
        ],
      },
    ],
  } as unknown as TripResponse;
  const pin = { first: { trip: 'BA:b3', alight: 'BA:901609' }, second: { trip: 'SF:m3', board: 'SF:13477' }, at: 817, ends: 827 };
  deepStrictEqual(pinnedFor(pin, data, 'SF:13500'), {
    first: { trip: 'BA:b3', route: 'BA:Yellow', on: { stop: 'BA:901209', at: 800, delay: 0 }, off: { stop: 'BA:901609', at: 808, delay: 0 }, live: true },
    second: { trip: 'SF:m3', route: 'SF:48', on: { stop: 'SF:13477', at: 817, delay: 60 }, off: { stop: 'SF:13500', at: 827, delay: null }, live: true },
  });
  // A first vehicle the schedule lacks says so, so its map is not asked for.
  const added = { ...data, groups: data.groups.map((group) => ({ ...group, departures: group.departures.map((d) => ({ ...d, connections: d.connections.map((c) => ({ ...c, added: true as const })) })) })) };
  strictEqual(pinnedFor(pin, added, 'SF:13500')?.first?.added, true);
  // How full each vehicle is comes with it, where the results say.
  const crowded = { ...data, groups: data.groups.map((group) => ({ ...group, departures: group.departures.map((d) => ({ ...d, crowding: 'few' as const })) })) };
  const withCrowding = pinnedFor(pin, crowded, 'SF:13500')!;
  deepStrictEqual([withCrowding.first?.crowding, withCrowding.second?.crowding], [undefined, 'few']);
  // The server's answer wins once it is for this pin.
  const { ends: _, ...asked } = pin;
  strictEqual(pinnedFor(pin, { ...data, pinned: trip, pin: asked }, 'SF:13500'), trip);
  // An answer for a pin since replaced does not.
  strictEqual(pinnedFor({ ...pin, second: { ...pin.second, trip: 'SF:m4' } }, { ...data, pinned: trip, pin: asked }, undefined), null);
});

test("until the answer comes, a live vehicle's time from the schedule alone stays marked as such", () => {
  const data = {
    from: 'BA:901209',
    groups: [
      {
        alight: 'BA:901609',
        board: 'SF:13477',
        departures: [
          {
            trip: 'SF:m3',
            route: 'SF:48',
            at: 817,
            delay: 60,
            live: true,
            destination: 827,
            destinationScheduled: true,
            notStarted: true,
            connections: [{ trip: 'BA:b3', route: 'BA:Yellow', departs: 800, departDelay: 0, arrives: 808, arriveDelay: null, live: true, arrivesScheduled: true, notStarted: true, transfer: 9 }],
          },
        ],
      },
    ],
  } as unknown as TripResponse;
  const pinned = pinnedFor({ first: { trip: 'BA:b3', alight: 'BA:901609' }, second: { trip: 'SF:m3', board: 'SF:13477' }, at: 817, ends: 827 }, data, 'SF:13500')!;
  deepStrictEqual([pinned.first!.off, pinned.second!.off], [
    { stop: 'BA:901609', at: 808, delay: null, scheduled: true },
    { stop: 'SF:13500', at: 827, delay: null, scheduled: true },
  ]);
  deepStrictEqual([scheduledAt(pinned.first!, pinned.first!.on!), scheduledAt(pinned.first!, pinned.first!.off!), scheduledAt({ ...pinned.second!, live: false }, pinned.second!.on!)], [false, true, true]);
  // As does a vehicle yet to leave the first stop of its trip.
  deepStrictEqual([pinned.first!.notStarted, pinned.second!.notStarted], [true, true]);
});

test("an answer for the same vehicles on another day's run, or at another stop, is not this pin's, however little of the trip it knows", () => {
  const pin = { first: { trip: 'BA:b3', alight: 'BA:901609', at: 808 }, second: { trip: 'SF:m3', board: 'SF:13477' }, at: 817, ends: 827 };
  const { ends: _, ...asked } = pin;
  const data = { from: 'BA:901209', groups: [], pinned: trip, pin: asked } as unknown as TripResponse;
  strictEqual(pinnedFor(pin, data, undefined), trip);
  strictEqual(pinnedFor({ ...pin, at: 817 + 86_400 }, data, undefined), null);
  strictEqual(pinnedFor({ ...pin, second: { ...pin.second, board: 'SF:13478' } }, data, undefined), null);
  strictEqual(pinnedFor({ ...pin, first: { ...pin.first, alight: 'BA:901601' } }, data, undefined), null);
  // Feed-only vehicles that have passed the rider's stops leave no times to tell the run by.
  const passed = { ...data, pinned: { first: null, second: { ...trip.second!, on: null } } };
  strictEqual(pinnedFor({ ...pin, at: 817 + 86_400 }, passed, undefined), null);
  // Nor is an answer that names no pin, as from before the server named them.
  strictEqual(pinnedFor(pin, { ...data, pin: undefined }, undefined), null);
  strictEqual(samePin(pin, { ...pin, at: 817 + 86_400 }), false);
  strictEqual(samePin(pin, { ...pin, ends: 900 }), true);
});

test('a pin names each vehicle by when it was scheduled where the rider changes, which stays put as predictions move', () => {
  const departure = { trip: 'SF:m3', route: 'SF:48', at: 1000, delay: 480, live: true, destination: 1600, connections: [] } as unknown as Departure;
  const connection = { trip: 'BA:b3', route: 'BA:Yellow', departs: 400, departDelay: 60, arrives: 900, arriveDelay: 60, live: true, transfer: 1 } as Connection;
  deepStrictEqual(pinOf(departure, 'SF:13477', { connection, alight: 'BA:901609' }), {
    first: { trip: 'BA:b3', alight: 'BA:901609', at: 840 },
    second: { trip: 'SF:m3', board: 'SF:13477' },
    at: 520,
    ends: 1600,
  });
  deepStrictEqual(pinOf({ ...departure, delay: null, destination: undefined }, 'SF:13477'), { second: { trip: 'SF:m3', board: 'SF:13477' }, at: 1000, ends: 1000 });
});

test('a trip the schedule lacks keeps a stop the feed dropped once passed, and its arrival only while it is still the destination', () => {
  const pin = { second: { trip: 'BA:extra', board: 'BA:901201' }, at: 800, ends: 830 };
  const before = { second: { trip: 'BA:extra', route: 'BA:Yellow', on: { stop: 'BA:901201', at: 800, delay: 0 }, off: { stop: 'BA:901601', at: 830, delay: 0 }, live: true, added: true } };
  const boarded = { second: { ...before.second, on: null } };
  deepStrictEqual(steadyPinned(boarded, before, pin, 'BA:901601'), before);
  // A new destination does not take the old one's arrival.
  strictEqual(steadyPinned({ second: { ...boarded.second, off: null } }, before, pin, 'BA:902101').second?.off, null);
  // Gone from the feed once it ends, it stays as last seen.
  deepStrictEqual(steadyPinned({ second: null }, before, pin, 'BA:901601'), before);
  // A scheduled trip's stop the feed says it skips is not filled in.
  const scheduled = { second: { ...before.second, added: undefined } };
  strictEqual(steadyPinned({ second: { ...scheduled.second, on: null } }, scheduled, pin, 'BA:901601').second?.on, null);
});

test('an answer for a trip whose added first vehicle has ended still moves the second, and keeps the first as last seen', () => {
  const pin = { first: { trip: 'BA:extra', alight: 'BA:901609', at: 808 }, second: { trip: 'SF:m3', board: 'SF:13477' }, at: 817, ends: 827 };
  const { ends: _, ...asked } = pin;
  const last = { ...trip, first: { ...trip.first!, trip: 'BA:extra', added: true } };
  const later = { ...trip.second!, off: { ...trip.second!.off!, at: 840 } };
  const data = { from: 'BA:901209', to: { stop: 'SF:13477' }, groups: [], pinned: { first: null, second: later }, pin: asked } as unknown as TripResponse;
  deepStrictEqual(pinnedNow({ ...pin, last }, data, 'SF:13500'), { pinned: { first: last.first, second: later }, fresh: true });
  // A new destination, with both vehicles gone from the feed, does not take the old one's arrival.
  const ended = { ...data, pinned: { first: null, second: null } };
  const lastAdded = { ...last, second: { ...trip.second!, added: true } };
  strictEqual(pinnedNow({ ...pin, last: lastAdded }, ended, 'SF:13600').pinned?.second?.off, null);
});

test("a trip pinned from the results before the server's first answer keeps those times once the feed drops the stop", () => {
  const pin = { second: { trip: 'BA:extra', board: 'BA:901201' }, at: 800, ends: 830 };
  const { ends: _, ...asked } = pin;
  // Taken from the results, which do not say the trip is added.
  const last = { second: { trip: 'BA:extra', route: 'BA:Yellow', on: { stop: 'BA:901201', at: 800, delay: 0 }, off: null, live: true } };
  const boarded = { trip: 'BA:extra', route: 'BA:Yellow', on: null, off: null, live: true, added: true };
  const data = { from: 'BA:901201', to: { route: 'BA:Yellow' }, groups: [], pinned: { second: boarded }, pin: asked } as unknown as TripResponse;
  deepStrictEqual(pinnedNow({ ...pin, last }, data, undefined).pinned?.second?.on, last.second.on);
});

test('a pinned trip shown from its last answer keeps its times but not how full its vehicles were', () => {
  const pin = { first: { trip: 'SF:a', alight: 'SF:off' }, second: { trip: 'SF:b', board: 'SF:13477' }, at: 800, ends: 830 };
  const leg = (trip: string) => ({ trip, route: 'SF:48', on: { stop: 'SF:13477', at: 800, delay: 0 }, off: null, live: true, crowding: 'standing' as const });
  const shown = pinnedNow({ ...pin, last: { first: leg('SF:a'), second: leg('SF:b') } }, null, undefined).pinned!;
  deepStrictEqual([shown.first?.crowding, shown.second?.crowding, shown.second?.on?.at], [undefined, undefined, 800]);
});

test('pinning says so, and that it replaced what was pinned before, by kind', () => {
  const pinnedTrip = { second: { trip: 'SF:m3', board: 'SF:13477' }, at: 817, ends: 827, last: trip };
  const arrival = { second: { trip: 'SF:m4', board: 'SF:13477' }, at: 900, ends: 960, arrival: { route: 'SF:48', headsign: 'Potrero' } };
  // A plain pin has no toast: the pin bar appearing is the feedback.
  strictEqual(pinToastText(null, pinnedTrip), null);
  // A cable car's bell is the one thing a plain pin says.
  strictEqual(pinToastText(null, pinnedTrip, true), 'Ding ding!');
  strictEqual(pinToastText(pinnedTrip, pinnedTrip, true), null);
  strictEqual(pinToastText(pinnedTrip, pinnedTrip), null);
  strictEqual(pinToastText(pinnedTrip, null), 'Unpinned');
  strictEqual(pinToastText(null, null), null);
  strictEqual(pinToastText(pinnedTrip, arrival, true), 'Ding ding! Replaced pinned trip');
  strictEqual(pinToastText(arrival, pinnedTrip), 'Replaced pinned arrival');
});

test("a trip pinned on a stop's trips tab ends at the stop, whatever destination was sent along", () => {
  const pin = { second: { trip: 'SF:m3', board: 'SF:13477' }, first: { trip: 'BA:b2', alight: 'BA:901609', at: 100 }, at: 200, ends: 300 };
  const answer = (view: 'trips' | 'transfers') => ({ view, to: { stop: 'SF:13500' } }) as unknown as TripResponse;
  deepStrictEqual([pinnedDestination(pin, answer('trips'), 'BA:902109'), pinnedDestination(pin, answer('transfers'), 'BA:902109'), pinnedDestination(pin, answer('transfers'), undefined)], ['SF:13500', 'BA:902109', undefined]);
});

test('a trip pinned from a row that boards across the street starts there until the server answers', () => {
  const data = {
    from: 'SF:14269',
    groups: [
      {
        alight: 'SF:15565',
        board: 'SF:15566',
        departures: [
          {
            trip: 'SF:t1',
            route: 'SF:49',
            at: 830,
            delay: 0,
            live: true,
            connections: [{ trip: 'SF:t0', route: 'SF:38', departs: 800, departDelay: 0, arrives: 825, arriveDelay: 0, live: true, transfer: 5, board: 'SF:14270' }],
          },
        ],
      },
    ],
  } as unknown as TripResponse;
  const pin = { first: { trip: 'SF:t0', alight: 'SF:15565' }, second: { trip: 'SF:t1', board: 'SF:15566' }, at: 830, ends: 830 };
  strictEqual(pinnedFor(pin, data, undefined)?.first?.on?.stop, 'SF:14270');
});

test('a pin unpins the set time after it ends, but never while a vehicle of it has yet to leave the first stop of its trip, even set to unpin at once', () => {
  const setting = { autoUnpin: true, unpinAfter: 0 };
  deepStrictEqual(unpinTiming(1000, setting, { answered: true, waiting: false, now: 1_000_000 }), { unpinAt: 1_000_000, expired: true });
  deepStrictEqual(unpinTiming(1000, setting, { answered: true, waiting: true, now: 2_000_000 }), { unpinAt: null, expired: false });
  deepStrictEqual(unpinTiming(1000, { autoUnpin: true, unpinAfter: 5 }, { answered: true, waiting: false, now: 1_200_000 }), { unpinAt: 1_300_000, expired: false });
  // Times from before an answer came never unpin.
  deepStrictEqual(unpinTiming(1000, setting, { answered: false, waiting: false, now: 2_000_000 }).expired, false);
});

test('a pin long past its unpin time goes before any answer comes, but not while the trip could still be running late, nor with unpinning off', () => {
  // Ends at 1000 s, unpins half an hour later.
  const pin = { second: { trip: 'SF:m3', board: 'SF:13477' }, at: 900, ends: 1000 };
  const setting = { autoUnpin: true, unpinAfter: 30 };
  const unpinAt = (1000 + 30 * 60) * 1000;
  strictEqual(longEnded(pin, setting, unpinAt), false);
  strictEqual(longEnded(pin, setting, unpinAt + LONG_ENDED_MS - 1), false);
  strictEqual(longEnded(pin, setting, unpinAt + LONG_ENDED_MS), true);
  strictEqual(longEnded(pin, { autoUnpin: false, unpinAfter: 30 }, unpinAt + 10 * LONG_ENDED_MS), false);
});
