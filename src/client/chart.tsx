// SVG column chart: totals as bars, an optional rolling-average line, and optional limit and goal
// lines (only over the columns where each applied). Tap or arrow-key a column to read its values.
// With what 1 costs, a second axis on the right reads the same gridlines in dollars.

import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { formatAmount, formatMoney } from "./stats";

export interface ChartPoint {
  /** Short axis label. Empty for none. */
  label: string;
  /** Full description for the readout, e.g. "Mon, Nov 30". */
  title: string;
  total: number;
  avg: number | null;
  limit: number | null;
  goal: number | null;
  /** Shown after the total in the readout, e.g. the count behind a dollar total. */
  note?: string;
}

interface Props {
  points: ChartPoint[];
  totalLabel: string;
  avgLabel?: string;
  /** Show an axis label every `labelEvery` columns, counted back from the last. */
  labelEvery: number;
  /** Called on a swipe (right for earlier, left for later), or arrowing past the first or last column. */
  onPage?: (direction: "back" | "forward") => void;
  /** Which way the chart was paged to show these columns, so it slides in from that side. */
  entered?: "back" | "forward" | null;
  /** Columns over their limit show red, for a chart of how close each came to it. */
  flagOver?: boolean;
  /** The limit line's name in the legend and readout. */
  limitLabel?: string;
  /** What 1 costs, in dollars: adds a dollar axis on the right, and the selected column's total in dollars. */
  rate?: number | null;
  /** The totals are dollars: the axis and readout show them as money. */
  money?: boolean;
  /** Draw the totals as a filled line instead of columns, for a running total. */
  area?: boolean;
}

/** How far a swipe goes, in px, before it pages: far enough not to be a tap, and mostly sideways. */
const SWIPE = 40;

const HEIGHT = 200;
const PAD = { top: 12, right: 6, bottom: 22, left: 34 };
/** The right padding with a dollar axis: room for labels like "$12.50". */
const MONEY_AXIS = 46;
/**
 * The lowest the axis's top goes: small amounts fill the chart, but ticks stay 0.001 apart or more,
 * the precision amounts are shown at. (With nothing to show, the axis is 0 to 1.)
 */
const MIN_TOP = 0.003;

export function Chart({ points, totalLabel, avgLabel, labelEvery, onPage, entered, flagOver, limitLabel = "Limit", rate, money, area }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(320);
  const [selected, setSelected] = useState(points.length - 1);
  const swipe = useRef<{ id: number; x: number; y: number } | null>(null);

  useLayoutEffect(() => {
    const el = ref.current!;
    setWidth(el.clientWidth);
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => setSelected(points.length - 1), [points.length, labelEvery]);

  const hasAvg = points.some((p) => p.avg !== null);
  const hasLimit = points.some((p) => p.limit !== null);
  const hasGoal = points.some((p) => p.goal !== null);
  const peak = Math.max(0, ...points.map((p) => Math.max(p.total, p.avg ?? 0, p.limit ?? 0, p.goal ?? 0)));
  // Dollar ticks stay a cent apart or more.
  const ticks = niceTicks(peak === 0 ? 1 : Math.max(money ? 0.03 : MIN_TOP, peak));
  const top = ticks[ticks.length - 1];
  const moneyTicks = rate ? formatMoneyTicks(ticks.map((t) => t * rate)) : null;
  const right = moneyTicks ? MONEY_AXIS : PAD.right;
  const tickLabels = money ? formatMoneyTicks(ticks) : ticks.map(formatTick);
  const left = money ? MONEY_AXIS : PAD.left;
  const format = money ? formatMoney : formatAmount;

  const plotW = Math.max(1, width - left - right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const slot = plotW / points.length;
  // A 2px gap between columns, until they're too narrow for one (e.g. 168 hours on a phone).
  const barW = slot >= 4 ? Math.min(24, slot - 2) : Math.max(1, slot * 0.75);
  const x = (i: number) => left + slot * i + slot / 2;
  const y = (v: number) => PAD.top + plotH - (v / top) * plotH;
  const baseline = y(0);

  const avgPath = linePath(points.map((p, i) => (p.avg === null ? null : [x(i), y(p.avg)])));
  const limitPath = stepPath(points.map((p) => p.limit), (i) => left + slot * i, y);
  const goalPath = stepPath(points.map((p) => p.goal), (i) => left + slot * i, y);
  const areaLine = area ? linePath(points.map((p, i) => [x(i), y(p.total)])) : "";
  const lastAvg = [...points.keys()].reverse().find((i) => points[i].avg !== null);

  const point = points[Math.min(selected, points.length - 1)];
  const select = (i: number) => setSelected(Math.max(0, Math.min(points.length - 1, i)));

  return (
    <div class="chart-card">
      <div class="readout" aria-live="polite">
        <span class="when">{point?.title}</span>
        <span>
          {totalLabel} <b>{format(point?.total ?? 0)}</b>
          {rate ? <span class="money">{formatMoney((point?.total ?? 0) * rate)}</span> : null}
          {point?.note && <span class="money">{point.note}</span>}
        </span>
        {point?.avg !== null && point?.avg !== undefined && (
          <span>
            {avgLabel} <b>{formatAmount(point.avg)}</b>
          </span>
        )}
        {point?.limit !== null && point?.limit !== undefined && (
          <span>
            {limitLabel} <b>{formatAmount(point.limit)}</b>
          </span>
        )}
        {point?.goal !== null && point?.goal !== undefined && (
          <span>
            Goal <b>{formatAmount(point.goal)}</b>
          </span>
        )}
      </div>
      <div
        class={`chart${entered ? ` entered-${entered}` : ""}`}
        ref={ref}
        tabIndex={0}
        role="group"
        aria-label={`${totalLabel} chart. Use left and right arrow keys to inspect values${onPage ? ", or swipe for earlier and later ones" : ""}.`}
        onKeyDown={(e) => {
          if (e.key === "ArrowLeft") selected === 0 && onPage ? onPage("back") : select(selected - 1);
          else if (e.key === "ArrowRight") selected === points.length - 1 && onPage ? onPage("forward") : select(selected + 1);
          else return;
          e.preventDefault();
        }}
        onPointerDown={(e) => {
          if (e.isPrimary) swipe.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
        }}
        onPointerUp={(e) => {
          const start = swipe.current;
          swipe.current = null;
          if (!start || start.id !== e.pointerId || !onPage) return;
          const dx = e.clientX - start.x;
          const dy = e.clientY - start.y;
          if (Math.abs(dx) >= SWIPE && Math.abs(dx) > Math.abs(dy) * 1.5) onPage(dx > 0 ? "back" : "forward");
        }}
        onPointerCancel={() => (swipe.current = null)}
      >
        <svg width={width} height={HEIGHT} aria-hidden="true">
          {ticks.map((t, i) => (
            <g key={t}>
              <line x1={left} x2={width - right} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--axis)" : "var(--grid)"} stroke-width="1" />
              <text x={left - 6} y={y(t)} dy="0.32em" text-anchor="end">
                {tickLabels[i]}
              </text>
              {moneyTicks && (
                <text x={width - right + 6} y={y(t)} dy="0.32em" text-anchor="start">
                  {moneyTicks[i]}
                </text>
              )}
            </g>
          ))}
          <rect x={left + slot * selected} y={PAD.top} width={slot} height={plotH} rx="4" fill="var(--surface-2)" />
          {area && areaLine && (
            <>
              <path d={`${areaLine} V${baseline} H${x(0)} Z`} fill="var(--accent)" opacity="0.16" />
              <path d={areaLine} fill="none" stroke="var(--accent)" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
              {point && <circle cx={x(Math.min(selected, points.length - 1))} cy={y(point.total)} r="4.5" fill="var(--accent)" stroke="var(--surface)" stroke-width="2" />}
            </>
          )}
          {points.map((p, i) =>
            !area && p.total > 0 ? <path
                key={i}
                d={columnPath(x(i) - barW / 2, baseline, barW, baseline - y(p.total))}
                fill={flagOver && p.limit !== null && p.total > p.limit ? "var(--critical)" : "var(--accent)"}
              /> : null,
          )}
          {limitPath && <path d={limitPath} fill="none" stroke="var(--critical)" stroke-width="1.5" stroke-dasharray="5 4" />}
          {/* Dotted, not dashed, so it's told from the limit by more than its color. */}
          {goalPath && <path d={goalPath} fill="none" stroke="var(--good)" stroke-width="2" stroke-dasharray="0 4" stroke-linecap="round" />}
          {avgPath && <path d={avgPath} fill="none" stroke="var(--series-2)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />}
          {lastAvg !== undefined && (
            <circle cx={x(lastAvg)} cy={y(points[lastAvg].avg!)} r="4" fill="var(--series-2)" stroke="var(--surface)" stroke-width="2" />
          )}
          {points.map((p, i) =>
            p.label && (points.length - 1 - i) % labelEvery === 0 ? (
              <text key={i} x={x(i)} y={HEIGHT - 6} text-anchor="middle">
                {p.label}
              </text>
            ) : null,
          )}
          {points.map((_, i) => (
            <rect key={i} x={left + slot * i} y={0} width={slot} height={HEIGHT} fill="transparent" onPointerDown={() => select(i)} />
          ))}
        </svg>
      </div>
      <div class="legend">
        <span>
          <i class={`key ${area ? "key-area" : "key-bar"}`} /> {totalLabel}
        </span>
        {hasAvg && avgLabel && (
          <span>
            <i class="key key-line" /> {avgLabel}
          </span>
        )}
        {hasLimit && (
          <span>
            <i class="key key-limit" /> {limitLabel}
          </span>
        )}
        {hasGoal && (
          <span>
            <i class="key key-goal" /> Goal
          </span>
        )}
      </div>
    </div>
  );
}

/** A column with 4px rounded corners at the data end and a square baseline. */
function columnPath(x: number, base: number, w: number, h: number): string {
  const r = Math.min(4, w / 2, h);
  return `M${x},${base} V${base - h + r} Q${x},${base - h} ${x + r},${base - h} H${x + w - r} Q${x + w},${base - h} ${x + w},${base - h + r} V${base} Z`;
}

function linePath(points: ([number, number] | null)[]): string {
  let d = "";
  let pen = false;
  for (const p of points) {
    if (!p) {
      pen = false;
      continue;
    }
    d += `${pen ? "L" : "M"}${p[0]},${p[1]} `;
    pen = true;
  }
  return d.trim();
}

/** Horizontal segment across each column's slot, joined by vertical steps where the value changes. */
function stepPath(values: (number | null)[], slotStart: (i: number) => number, y: (v: number) => number): string {
  let d = "";
  let prev: number | null = null;
  values.forEach((v, i) => {
    if (v === null) {
      prev = null;
      return;
    }
    d += prev === null ? `M${slotStart(i)},${y(v)} ` : `V${y(v)} `;
    d += `H${slotStart(i + 1)} `;
    prev = v;
  });
  return d.trim();
}

function niceTicks(max: number): number[] {
  const rough = max / 3;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * magnitude).find((s) => s >= rough) ?? 10 * magnitude;
  const ticks: number[] = [];
  for (let t = 0; t < max + step * 0.999; t += step) ticks.push(Math.round(t * 1e6) / 1e6);
  return ticks;
}

/**
 * Dollar labels for an axis's ticks, all to the same precision: cents only when a tick needs them
 * and they'd fit (under $100), and thousands as "$1.5K".
 */
function formatMoneyTicks(values: number[]): string[] {
  const top = values[values.length - 1];
  if (top >= 1000) return values.map((v) => `$${v.toLocaleString(undefined, { notation: "compact", maximumFractionDigits: 1 })}`);
  const cents = top < 100 && values.some((v) => Math.abs(v - Math.round(v)) >= 0.005);
  const digits = cents ? 2 : 0;
  return values.map((v) => `$${v.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits })}`);
}

function formatTick(value: number): string {
  if (value >= 10_000) return `${Math.round(value / 1000)}K`;
  return value.toLocaleString(undefined, { maximumFractionDigits: 3 }); // "0.5", not formatAmount's "0.500".
}
