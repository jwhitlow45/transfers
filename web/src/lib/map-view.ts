import { useEffect, useId, useRef, useState } from 'preact/hooks';
import { motionOff } from '../gestures.ts';
import { readStored, writeStored } from '../storage.ts';

// A map's picture as an SVG viewBox: where its middle is, and how far in it is zoomed from the
// whole picture (`zoom` 1).
export type View = { x: number; y: number; zoom: number };
export type Box = { left: number; top: number; width: number; height: number };

// A tap this soon after another lifts, this near it, zooms in, as phones' own maps do. A tap is
// one finger alone, lifted this soon and this near where it went down, so a finger that pans the
// map or pinches it never starts a double tap.
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_PX = 24;
const TAP_MS = 250;
const TAP_PX = 10;
// A button's zoom, or going back to the whole picture, eases there over this long.
const EASE_MS = 200;
// Zoomed out all the way, within rounding.
const WHOLE = 1.001;
// A trackpad's pinch comes as a scroll with Ctrl held: this much of its scroll doubles the zoom.
const WHEEL_DOUBLING = 100;
// An arrow key moves the map this share of what it shows.
const KEY_PAN_SHARE = 0.2;
const KEY_PAN: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

// The view zoomed between the whole picture and `maxZoom`, its middle kept where the zoomed
// picture stays inside the whole one.
export function keepIn({ x, y, zoom }: View, whole: Box, maxZoom: number): View {
  const z = Math.min(maxZoom, Math.max(1, zoom));
  const [w, h] = [whole.width / z, whole.height / z];
  return {
    zoom: z,
    x: Math.min(whole.left + whole.width - w / 2, Math.max(whole.left + w / 2, x)),
    y: Math.min(whole.top + whole.height - h / 2, Math.max(whole.top + h / 2, y)),
  };
}

// The view zoomed to `zoom` about a point on screen, which stays where it is: `offset` is that
// point from the map's middle, in screen pixels, and `scale` is screen pixels per map unit at the
// view's own zoom.
export function zoomAbout(view: View, offset: { x: number; y: number }, scale: number, zoom: number): View {
  const k = zoom / view.zoom;
  const point = { x: view.x + offset.x / scale, y: view.y + offset.y / scale };
  return { zoom, x: point.x - offset.x / (scale * k), y: point.y - offset.y / (scale * k) };
}

// The view a key asks for: the next one, null for the whole picture as the page frames it, or
// undefined for a key the map leaves to the page, as zoomed out, the arrows scroll the page as they
// would anywhere else. Keys zoom about the middle, as the buttons the map once had did.
export function keyView(view: View, event: { key: string; altKey: boolean; ctrlKey: boolean; metaKey: boolean }, whole: Box, keep: (view: View) => View): View | null | undefined {
  if (event.altKey || event.ctrlKey || event.metaKey) return undefined;
  const pan = KEY_PAN[event.key];
  let next: View;
  if (pan) {
    if (view.zoom <= WHOLE) return undefined;
    next = { ...view, x: view.x + (pan[0] * KEY_PAN_SHARE * whole.width) / view.zoom, y: view.y + (pan[1] * KEY_PAN_SHARE * whole.height) / view.zoom };
  } else if (event.key === '+' || event.key === '=') next = { ...view, zoom: view.zoom * 2 };
  else if (event.key === '-' || event.key === '_') next = { ...view, zoom: view.zoom / 2 };
  else return undefined;
  const kept = keep(next);
  return kept.zoom <= WHOLE ? null : kept;
}

// Tells a double tap from the fingers that pan and pinch the map, which also go down and up, often
// in quick turns and in about the same place.
export function doubleTaps() {
  // The finger down that may yet be a tap, and when and where the last tap was.
  let tapping: { id: number; at: number; x: number; y: number } | null = null;
  let last = { at: -Infinity, x: 0, y: 0 };
  return {
    // Whether a finger put down, with `fingers` down now in all, is a double tap's second. Any finger
    // put down ends the wait for one, so a pan or a pinch between two taps parts them.
    down(id: number, at: number, x: number, y: number, fingers: number) {
      const second = fingers === 1 && at - last.at < DOUBLE_TAP_MS && Math.hypot(x - last.x, y - last.y) < DOUBLE_TAP_PX;
      last = { at: -Infinity, x: 0, y: 0 };
      tapping = fingers === 1 && !second ? { id, at, x, y } : null;
      return second;
    },
    move(id: number, x: number, y: number) {
      if (tapping?.id === id && Math.hypot(x - tapping.x, y - tapping.y) > TAP_PX) tapping = null;
    },
    // `lifted` is false for a finger the browser took over, as to scroll the page. Where it lifts
    // counts too, as a browser can hold back a short stroke's moves.
    up(id: number, at: number, x: number, y: number, lifted: boolean) {
      if (tapping?.id === id && lifted && at - tapping.at < TAP_MS && Math.hypot(x - tapping.x, y - tapping.y) <= TAP_PX) last = { at, x: tapping.x, y: tapping.y };
      tapping = null;
    },
  };
}

// The fingers that started on the map, its lines and markers included: a touch belongs to whatever
// it started on, so targetTouches would count only those on one line or marker.
export const fingersOn = (map: { contains: (node: Node | null) => boolean }, touches: Iterable<{ target: EventTarget | null }>) =>
  [...touches].filter(({ target }) => map.contains(target as Node | null)).length;

// Whether the rider has zoomed a map on this device, after which no map says it can (see
// MapHint, which then shows its keys alone). Every map showing hears when one first zooms.
let zoomedOnce = readStored('mapZoomed', false);
const zoomListeners = new Set<() => void>();
function markZoomed() {
  if (zoomedOnce) return;
  zoomedOnce = true;
  writeStored('mapZoomed', true);
  for (const listener of zoomListeners) listener();
}
function useZoomedOnce() {
  const [, heard] = useState(0);
  useEffect(() => {
    const listener = () => heard((count) => count + 1);
    zoomListeners.add(listener);
    return () => void zoomListeners.delete(listener);
  }, []);
  return zoomedOnce;
}

// Pinching zooms a map, a finger moves it once zoomed in, and a double tap zooms in where it lands
// (J, 2026-10-09). A trackpad's pinch zooms it too, as the map has no zoom buttons, and with the map
// focused, plus and minus zoom it and the arrow keys move it once zoomed in. Until the rider
// moves it, the map follows `whole`, the picture as its page frames it, so a refresh that grows the
// picture still shows all of it, and it follows again once the rider zooms all the way back out.
// `ref` is the map's SVG, which the map draws whenever it draws. Zoomed out all the way, one finger
// scrolls the page as it did, and the map keeps to the picture's bounds however it is moved.
export function useMapView(whole: Box, maxZoom: number) {
  const ref = useRef<SVGSVGElement>(null);
  const middle = { x: whole.left + whole.width / 2, y: whole.top + whole.height / 2 };
  const [moved, setMoved] = useState<View | null>(null);
  const zoomedBefore = useZoomedOnce();
  const keysId = useId();
  const view = moved ?? { ...middle, zoom: 1 };
  const width = whole.width / view.zoom;
  const height = whole.height / view.zoom;
  const keep = (next: View) => keepIn(next, whole, maxZoom);
  // The gestures read the picture as it is now, as it moves with the vehicles and the rider while
  // a finger is down.
  const latest = useRef({ view, whole, keep });
  latest.current = { view, whole, keep };

  // Eases to a view, or with null, back to the whole picture, which then follows the page again.
  const easing = useRef(0);
  const easeTo = (target: View | null) => {
    cancelAnimationFrame(easing.current);
    const from = latest.current.view;
    const { whole: now } = latest.current;
    const to = target ?? { x: now.left + now.width / 2, y: now.top + now.height / 2, zoom: 1 };
    if (motionOff()) return setMoved(target);
    const start = performance.now();
    const step = (time: number) => {
      const t = Math.max(0, Math.min(1, (time - start) / EASE_MS));
      const eased = 1 - (1 - t) ** 3;
      if (t < 1) {
        // Zoom in log scale, so every doubling takes the same time.
        setMoved({ x: from.x + (to.x - from.x) * eased, y: from.y + (to.y - from.y) * eased, zoom: from.zoom * (to.zoom / from.zoom) ** eased });
        easing.current = requestAnimationFrame(step);
      } else setMoved(target);
    };
    easing.current = requestAnimationFrame(step);
  };
  const latestEase = useRef(easeTo);
  latestEase.current = easeTo;

  useEffect(() => {
    const svg = ref.current;
    if (!svg) return;
    const touching = new Map<number, { x: number; y: number }>();
    // The gesture under way: the view it started from, the point it holds under the fingers, and
    // their spread, in screen pixels.
    let gesture: { from: View; spread: number; held: { x: number; y: number }; scale: number } | null = null;
    const taps = doubleTaps();
    // The view the fingers last moved the map to, through every finger lifted and put down until
    // the last is lifted, or null when they have not moved it.
    let shown: View | null = null;
    // Screen pixels per map unit, and the screen point the picture's middle sits at.
    const frame = () => {
      const rect = svg.getBoundingClientRect();
      const { view: current, whole: box } = latest.current;
      const scale = Math.min(rect.width / (box.width / current.zoom), rect.height / (box.height / current.zoom));
      return { scale, mid: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } };
    };
    const fingers = () => {
      const points = [...touching.values()];
      const at = points.length === 1 ? points[0]! : { x: (points[0]!.x + points[1]!.x) / 2, y: (points[0]!.y + points[1]!.y) / 2 };
      const spread = points.length === 1 ? 0 : Math.hypot(points[0]!.x - points[1]!.x, points[0]!.y - points[1]!.y);
      return { at, spread };
    };
    const begin = () => {
      const { view: current } = latest.current;
      const { scale, mid } = frame();
      const { at, spread } = fingers();
      gesture = { from: current, spread, scale, held: { x: current.x + (at.x - mid.x) / scale, y: current.y + (at.y - mid.y) / scale } };
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (touching.size >= 2) return;
      touching.set(event.pointerId, { x: event.clientX, y: event.clientY });
      // A mouse let go outside the map still ends its drag here, as a finger always does.
      svg.setPointerCapture?.(event.pointerId);
      cancelAnimationFrame(easing.current);
      // A second tap in the same place zooms in there. Timed from when the finger went down rather
      // than when this runs, which a long frame can hold back.
      if (taps.down(event.pointerId, event.timeStamp, event.clientX, event.clientY, touching.size)) {
        gesture = null;
        const { view: current, keep } = latest.current;
        const zoom = keep({ ...current, zoom: current.zoom * 2 }).zoom;
        if (zoom <= current.zoom * WHOLE) return;
        const { scale, mid } = frame();
        latestEase.current(keep(zoomAbout(current, { x: event.clientX - mid.x, y: event.clientY - mid.y }, scale, zoom)));
        return;
      }
      begin();
    };
    const up = (event: PointerEvent) => {
      if (!touching.delete(event.pointerId)) return;
      taps.up(event.pointerId, event.timeStamp, event.clientX, event.clientY, event.type === 'pointerup');
      // The finger still down carries on from where the map is.
      if (touching.size > 0) return begin();
      if (shown && shown.zoom <= WHOLE) setMoved(null);
      shown = null;
      gesture = null;
    };
    const move = (event: PointerEvent) => {
      if (!touching.has(event.pointerId) || !gesture) return;
      if (event.pointerType === 'mouse' && event.buttons === 0) return up(event);
      touching.set(event.pointerId, { x: event.clientX, y: event.clientY });
      taps.move(event.pointerId, event.clientX, event.clientY);
      const { at, spread } = fingers();
      const { from } = gesture;
      // One finger moves only a zoomed map: zoomed out, it scrolls the page.
      if (touching.size === 1 && from.zoom <= 1) return;
      const { keep } = latest.current;
      // Held to the zoom's limits first, so a pinch past them leaves the point under the fingers
      // where it is, rather than sliding the map.
      const zoom = keep({ ...from, zoom: gesture.spread > 0 && spread > 0 ? from.zoom * (spread / gesture.spread) : from.zoom }).zoom;
      const scale = gesture.scale * (zoom / from.zoom);
      const { mid } = frame();
      // The point that was under the fingers stays under them.
      shown = keep({ zoom, x: gesture.held.x - (at.x - mid.x) / scale, y: gesture.held.y - (at.y - mid.y) / scale });
      setMoved(shown);
      event.preventDefault();
    };
    // Two fingers on the map are always the map's. Zoomed out, the map leaves one finger to scroll
    // the page (pan-y), and the browser would take two the same way, scrolling the page with the
    // first pinch (J, 2026-10-09). Cancelled before any scroll starts, the pinch stays the map's.
    const hold = (event: TouchEvent) => {
      if (fingersOn(svg, event.touches) >= 2 && event.cancelable) event.preventDefault();
    };
    svg.addEventListener('pointerdown', down);
    svg.addEventListener('pointermove', move);
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', up);
    svg.addEventListener('lostpointercapture', up);
    // A trackpad's pinch, about the pointer, as a phone's is about the fingers.
    const wheel = (event: WheelEvent) => {
      if (!event.ctrlKey) return;
      event.preventDefault();
      const { view: current, keep } = latest.current;
      const { scale, mid } = frame();
      const zoom = keep({ ...current, zoom: current.zoom * 2 ** (-event.deltaY / WHEEL_DOUBLING) }).zoom;
      cancelAnimationFrame(easing.current);
      setMoved(zoom <= WHOLE ? null : keep(zoomAbout(current, { x: event.clientX - mid.x, y: event.clientY - mid.y }, scale, zoom)));
    };
    const key = (event: KeyboardEvent) => {
      const { view: current, whole: box, keep } = latest.current;
      const next = keyView(current, event, box, keep);
      if (next === undefined) return;
      event.preventDefault();
      latestEase.current(next);
    };
    svg.addEventListener('keydown', key);
    svg.addEventListener('touchstart', hold, { passive: false });
    svg.addEventListener('touchmove', hold, { passive: false });
    svg.addEventListener('wheel', wheel, { passive: false });
    return () => {
      svg.removeEventListener('pointerdown', down);
      svg.removeEventListener('pointermove', move);
      svg.removeEventListener('pointerup', up);
      svg.removeEventListener('pointercancel', up);
      svg.removeEventListener('lostpointercapture', up);
      svg.removeEventListener('touchstart', hold);
      svg.removeEventListener('touchmove', hold);
      svg.removeEventListener('wheel', wheel);
      svg.removeEventListener('keydown', key);
      cancelAnimationFrame(easing.current);
    };
  }, []);

  const zoomed = view.zoom > WHOLE;
  useEffect(() => void (zoomed && markZoomed()), [zoomed]);
  return {
    ref,
    box: { left: view.x - width / 2, top: view.y - height / 2, width, height },
    // Moved from the picture as the page frames it, which the Recenter button goes back to.
    moved: moved !== null && (zoomed || Math.hypot(view.x - middle.x, view.y - middle.y) > 1),
    zoomed,
    // Until the rider first zooms a map, the maps say they can pinch (see MapHint).
    hint: !zoomedBefore,
    // What makes the map's SVG one widget that takes its own keys, rather than a picture: a screen
    // reader passes it the arrows and plus and minus, and says how to use it from `keysId`. The
    // drawing inside is hidden from screen readers, as the map's label says what it shows.
    keysId,
    widget: { tabindex: 0, role: 'application', 'aria-roledescription': 'map', 'aria-describedby': keysId } as const,
    // Zoomed out, a finger scrolls the page past the map, and pinches are the map's. Zoomed in,
    // every gesture on the map is the map's.
    touchAction: zoomed ? 'none' : 'pan-y',
    recenter: () => moved !== null && easeTo(null),
  };
}
