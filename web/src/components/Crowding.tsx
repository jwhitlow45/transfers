import type { ComponentChildren } from 'preact';
import { useId } from 'preact/hooks';
import type { Crowding as Level } from '../../../shared/api.ts';
import { CROWDING_WORDS } from '../view.ts';

// How many people each level draws, one more for each step fuller. Nearly empty draws one person
// in outline, as few or no riders on board.
const PEOPLE: Record<Level, number> = { empty: 0, seats: 1, few: 2, standing: 3, full: 4 };

// One person, 12 wide and 19 tall, standing in the middle of `x`, at the foot of a 24 tall box.
const Person = ({ x }: { x: number }) => (
  <>
    <circle cx={x} cy="6.5" r="3.5" />
    <path d={`M${x - 6} 22v-3a6 6 0 0 1 12 0v3z`} />
  </>
);
// The same person in outline, its stroke inside the solid one's edge, so both are one size.
const Outline = () => (
  <g fill="none" stroke="currentColor" stroke-width="1.75">
    <circle cx="6" cy="6.5" r="2.625" />
    <path d="M0.875 21.125v-2.125a5.125 5.125 0 0 1 10.25 0v2.125z" />
  </g>
);

// How full a vehicle is, as Muni's signs at its stops show it: a person for each step, side by side,
// each a third behind the one on its left and cut away around it, which keeps them apart on any
// background. Full, four people, is the caution color as well, not the late color, as a late time's
// red often stands just before it.
//
// It follows the words before it, a title line's gap on, joined to their last word so it never
// takes a line of its own. `place` says which of a row's two lines it is on (see .tf-crowd--by-time):
// after the time where there is room, or after the status on a narrow phone or at large text,
// where it would push the time under its chip. It is hidden from screen readers, as a row's spoken
// summary says it (see spokenCrowding).
export function Crowding({ level, place }: { level: Level; place?: 'time' | 'status' }) {
  const id = useId();
  const count = PEOPLE[level];
  const places = Array.from({ length: count }, (_, index) => 6 + 8 * index);
  const width = count === 0 ? 12 : 12 + 8 * (count - 1);
  return (
    <>
      {/* A word joiner: no line break between the words before and the people. */}
      {'\u2060'}
      <span class={`tf-crowd tf-crowd--${level}${place ? ` tf-crowd--by-${place}` : ''}`} aria-hidden="true">
        <svg class="tf-crowd__people" viewBox={`0 0 ${width} 24`} style={{ width: `${(width / 24) * 0.9}em` }} fill="currentColor" aria-hidden="true">
          {/* Not for hover, which a row's content does not take. In the text, so a part measured
              to fit a line (see Whole) measures again when the people come, go, or change. */}
          <title>{CROWDING_WORDS[level]}</title>
          {count === 0 ? (
            <Outline />
          ) : (
            <>
              <defs>
                {places.slice(0, -1).map((x, index) => (
                  <mask key={x} id={`${id}-${index}`} maskUnits="userSpaceOnUse" x="0" y="0" width={width} height="24">
                    <rect width={width} height="24" fill="#fff" />
                    <g fill="#000" stroke="#000" stroke-width="3" stroke-linejoin="round">
                      <Person x={x} />
                    </g>
                  </mask>
                ))}
              </defs>
              {/* From the back, so each is cut around the one in front of it, on its left. */}
              {places
                .map((x, index) => ({ x, index }))
                .reverse()
                .map(({ x, index }) => (
                  <g key={x} mask={index > 0 ? `url(#${id}-${index - 1})` : undefined}>
                    <Person x={x} />
                  </g>
                ))}
            </>
          )}
        </svg>
      </span>
    </>
  );
}

// A time with how full its vehicle is after it, on one line together, for a time that is not a
// link to the vehicle's map (a time link holds the people itself, so a tap on them opens the map).
// Where the two do not fit beside a route's chip, they go under it together, as a time alone does.
export function WithCrowding({ level, children }: { level: Level | undefined; children: ComponentChildren }) {
  if (!level) return <>{children}</>;
  return (
    <span class="tf-timed">
      {children}
      <Crowding level={level} place="time" />
    </span>
  );
}
