import { deepStrictEqual, strictEqual } from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mock, test } from 'node:test';
import { encodeFeed } from './feed.ts';
import { KeyPool } from './keys.ts';
import { Realtime } from './manager.ts';

test('during a 511 outage, page requests retry no sooner than the timer', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1_791_000_000_000 });
  try {
    let tripRequests = 0;
    let vehicleRequests = 0;
    const down = (async (url: string | URL | Request) => {
      if (String(url).includes('tripupdates')) tripRequests++;
      if (String(url).includes('vehiclepositions')) vehicleRequests++;
      return new Response('down', { status: 503 });
    }) as typeof fetch;
    const realtime = new Realtime(new KeyPool(['a', 'b', 'c'], join(mkdtempSync(join(tmpdir(), 'manager-')), 'usage.json'), down), down);
    await realtime.current();
    deepStrictEqual([tripRequests, vehicleRequests], [1, 1]);
    // Pages keep asking. Each failure still costs a request against the keys.
    mock.timers.tick(11_000);
    await realtime.current();
    deepStrictEqual([tripRequests, vehicleRequests], [1, 1]);
    mock.timers.tick(realtime.tripSeconds * 1000);
    await realtime.current();
    deepStrictEqual([tripRequests, vehicleRequests], [2, 2]);
  } finally {
    mock.timers.reset();
  }
});

test('how full a vehicle is comes from the last vehicle positions, and from none once they are three intervals old', async () => {
  mock.timers.enable({ apis: ['Date'], now: 1_791_000_000_000 });
  try {
    const at = 1_791_000_000;
    let vehiclesUp = true;
    const feed = encodeFeed({
      header: { gtfsRealtimeVersion: '2.0', timestamp: at },
      entity: [{ id: 'v1', vehicle: { trip: { tripId: 'SF:t1', routeId: 'SF:14' }, position: { latitude: 37.76, longitude: -122.42 }, timestamp: at, occupancyStatus: 'FEW_SEATS_AVAILABLE' } }],
    });
    const fake = (async (url: string | URL | Request) => {
      if (String(url).includes('vehiclepositions') && vehiclesUp) return new Response(feed);
      return new Response('down', { status: 503 });
    }) as typeof fetch;
    const realtime = new Realtime(new KeyPool(['a', 'b', 'c'], join(mkdtempSync(join(tmpdir(), 'manager-')), 'usage.json'), fake), fake);
    await realtime.vehiclePositions();
    deepStrictEqual([(await realtime.current()).crowding('SF:t1'), (await realtime.current()).crowding('SF:t2')], ['few', null]);
    // Through a vehicle feed outage, the last positions say how full a vehicle is for three intervals.
    vehiclesUp = false;
    mock.timers.tick(realtime.tripSeconds * 3 * 1000);
    strictEqual((await realtime.current()).crowding('SF:t1'), 'few');
    mock.timers.tick(1000);
    strictEqual((await realtime.current()).crowding('SF:t1'), null);
  } finally {
    mock.timers.reset();
  }
});

test("bart.gov's elevator table, answering in an unknown shape, falls back to BART's advisory without failing", async () => {
  const fake = (async (url: string | URL | Request) => {
    const address = String(url);
    if (address.includes('bsa.aspx')) {
      return Response.json({ root: { bsa: [{ description: { '#cdata-section': 'There are 1 elevators out of service at this time: CIVC: Station' } }] } });
    }
    if (address.includes('elevator_service')) return Response.json({});
    return Response.json({ html: 42 });
  }) as typeof fetch;
  const realtime = new Realtime(new KeyPool(['a'], join(mkdtempSync(join(tmpdir(), 'manager-')), 'usage.json'), fake), fake);
  deepStrictEqual(await realtime.accessOutages(), [{ station: 'civc', kind: 'elevator', location: 'Station', reason: null, returns: null }]);
});

test("an elevator table listing none is not believed over BART's advisory listing some", async () => {
  const fake = (async (url: string | URL | Request) => {
    const address = String(url);
    if (address.includes('bsa.aspx')) return Response.json({ root: { bsa: [{ description: { '#cdata-section': 'There are 1 elevators out of service at this time: 24TH: Station' } }] } });
    return Response.json({ html: '<div class="alerts-container"><table class="alerts-table"><tbody></tbody></table></div>' });
  }) as typeof fetch;
  const realtime = new Realtime(new KeyPool(['a'], join(mkdtempSync(join(tmpdir(), 'manager-')), 'usage.json'), fake), fake);
  deepStrictEqual(await realtime.accessOutages(), [{ station: '24th', kind: 'elevator', location: 'Station', reason: null, returns: null }]);
});

test("bart.gov's elevator table adds reasons, and BART's advisory fills in a station the table leaves out", async () => {
  const fake = (async (url: string | URL | Request) => {
    const address = String(url);
    if (address.includes('bsa.aspx')) return Response.json({ root: { bsa: [{ description: { '#cdata-section': 'There are 2 elevators out of service at this time: 24TH: Station; CIVC: Station' } }] } });
    if (address.includes('elevator_service')) {
      return Response.json({ html: '<div class="alerts-container"><table class="alerts-table"><tbody><tr><td><a href="/stations/24TH/accessible">24th</a></td><td>Station</td><td>Modernization</td><td>10/23/2026</td></tr></tbody></table></div>' });
    }
    return Response.json({ html: '<div class="alerts-container"></div>' });
  }) as typeof fetch;
  const realtime = new Realtime(new KeyPool(['a'], join(mkdtempSync(join(tmpdir(), 'manager-')), 'usage.json'), fake), fake);
  deepStrictEqual(await realtime.accessOutages(), [
    { station: '24th', kind: 'elevator', location: 'Station', reason: 'Modernization', returns: '10/23/2026' },
    { station: 'civc', kind: 'elevator', location: 'Station', reason: null, returns: null },
  ]);
});
