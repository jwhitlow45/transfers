import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';
import type { Crowding as Level } from '../../../shared/api.ts';
import { CROWDING_WORDS } from '../view.ts';

// How many of the three people are drawn solid for each level.
const SOLID: Record<Level, number> = { seats: 1, few: 2, standing: 3, full: 3 };

// One person, 12 wide and 19 tall, standing in the middle of `x`, at the foot of a 24 tall box.
const Person = ({ x }: { x: number }) => (
  <>
    <circle cx={x} cy="6.5" r="3.5" />
    <path d={`M${x - 6} 22v-3a6 6 0 0 1 12 0v3z`} />
  </>
);
// Their middles: each stands a third behind the one on its left.
const PLACES = [6, 14, 22];

// How full a vehicle is, as Muni's signs at its stops show it: three people side by side, as many
// of them solid as the vehicle is full and the rest faint, so the three read as a scale and the
// mark keeps one width in every row. A person behind another is cut away around it, which keeps
// them apart on any background. Full, with as many people as standing room, also says "Full" in
// the late color, so it never rests on color alone.
//
// It follows the words before it, a title line's gap on, joined to their last word so it never
// takes a line of its own. `place` says which of a row's two lines it is on (see .tf-crowd--by-time):
// after the time where there is room, or after the status on a narrow phone or at large text,
// where it would push the time under its chip. `words` says what it means beside it, starting its
// own line, as on a vehicle's map, where screen readers read the words. Otherwise it is hidden
// from screen readers, as a row's spoken summary says it (see spokenCrowding).
export function Crowding({ level, words = false, place }: { level: Level; words?: boolean; place?: 'time' | 'status' }) {
  const id = useId();
  const solid = SOLID[level];
  return (
    <>
      {/* A word joiner: no line break between the words before and the people. */}
      {!words && '\u2060'}
      <span class={`tf-crowd tf-crowd--${level}${words ? ' tf-crowd--labeled' : ''}${place ? ` tf-crowd--by-${place}` : ''}`} aria-hidden={words ? undefined : 'true'}>
        <svg class="tf-crowd__people" viewBox="0 0 28 24" fill="currentColor" aria-hidden="true">
          {/* Not for hover, which a row's content does not take. In the text, so a part measured
              to fit a line (see Whole) measures again when the people come, go, or change. */}
          <title>{CROWDING_WORDS[level]}</title>
          <defs>
            {PLACES.slice(0, -1).map((x, index) => (
              <mask key={x} id={`${id}-${index}`} maskUnits="userSpaceOnUse" x="0" y="0" width="28" height="24">
                <rect width="28" height="24" fill="#fff" />
                <g fill="#000" stroke="#000" stroke-width="3" stroke-linejoin="round">
                  <Person x={x} />
                </g>
              </mask>
            ))}
          </defs>
          {/* From the back, so each is cut around the one in front of it, on its left. */}
          {PLACES.map((x, index) => ({ x, index }))
            .reverse()
            .map(({ x, index }) => (
              <g key={x} class={index < solid ? undefined : 'tf-crowd__faint'} mask={index > 0 ? `url(#${id}-${index - 1})` : undefined}>
                <Person x={x} />
              </g>
            ))}
        </svg>
        {(words || level === 'full') && <span class="tf-crowd__words">{CROWDING_WORDS[level]}</span>}
      </span>
    </>
  );
}

// A time with how full its vehicle is after it, on one line together, for a time that is not a
// link to the vehicle's map (a time link holds the people itself, so a tap on them opens the map,
// which says what they mean). Where the two do not fit beside a route's chip, they go under it
// together, as a time alone does.
export function WithCrowding({ level, children }: { level: Level | undefined; children: ComponentChildren }) {
  if (!level) return <>{children}</>;
  return (
    <span class="tf-timed">
      {children}
      <Crowding level={level} place="time" />
    </span>
  );
}
