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
// them apart on any background. Full is the late color as well, so it stands apart from standing
// room, which has as many people. `words` says what it means beside it, which screen readers read.
// Without them it is hidden from screen readers, as a row's spoken summary says it (see
// spokenCrowding).
export function Crowding({ level, words = false }: { level: Level; words?: boolean }) {
  const id = useId();
  const solid = SOLID[level];
  return (
    <span class={`tf-crowd tf-crowd--${level}`} aria-hidden={words ? undefined : 'true'}>
      <svg class="tf-crowd__people" viewBox="0 0 28 24" fill="currentColor" aria-hidden="true">
        {/* Its words on hover, where there is one. In the text too, so a name measured to fit a
            line (see Whole) measures again when the people come, go, or change. */}
        {!words && <title>{CROWDING_WORDS[level]}</title>}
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
      {words && <span class="tf-crowd__words">{CROWDING_WORDS[level]}</span>}
    </span>
  );
}

// A time, or a vehicle's status, with how full its vehicle is after it, kept on one line together
// so the people never wrap onto a line of their own. Where the two do not fit beside a route's
// chip, they go under it together, as a time alone does. Without a level, just the time.
export function WithCrowding({ level, children }: { level: Level | undefined; children: ComponentChildren }) {
  if (!level) return <>{children}</>;
  return (
    <span class="tf-timed">
      {children}
      <Crowding level={level} />
    </span>
  );
}
