import { Fragment } from "preact";
import { useEffect, useMemo, useState } from "preact/hooks";
import { Chart, type ChartPoint } from "./chart";
import { isSpan, settingsAt, type Rolling, type Tracker, type UsageEvent } from "./model";
import { deleteEvent, eventsFor, logEvent, trackers, type WithId } from "./store";
import {
  addPeriods,
  addUnits,
  bucketize,
  bucketizeEvery,
  costOf,
  crossings,
  dayStart,
  dayStartHour,
  daysBetween,
  firstMoment,
  formatAmount,
  formatMoney,
  historyDay,
  goalMilestones,
  goalStatus,
  hourOfDay,
  isNight,
  lastLogged,
  inventoryLeft,
  limitMilestones,
  peakRollingTotal,
  limitStatus,
  periodStart,
  rollingAverage,
  roundAmount,
  startOf,
  sumSince,
  toDateInput,
  toDateTimeInput,
  fromDateInput,
  fromDateTimeInput,
  totalSoFar,
  unitCost,
  usualByTimeOfDay,
  windowMs,
  type Bucket,
  type Milestone,
  type Unit,
} from "./stats";
import {
  GoalMeter,
  Icon,
  LimitMeter,
  Timers,
  TopBar,
  announceEntry,
  entryHaptic,
  HapticTap,
  Money,
  haptic,
  formatDate,
  formatEntryTime,
  formatTime,
  goBack,
  navigate,
  now,
  timeAgo,
  useWakeAt,
  windowLabel,
} from "./ui";

type Tab = "log" | "trends" | "history";

export function TrackerScreen({ id, tab }: { id: string; tab: Tab }) {
  const tracker = trackers.value.find((t) => t.id === id);
  if (!tracker) {
    return (
      <div class="screen">
        <TopBar title="Not found" back={() => goBack()} />
        <main class="content">
          <p class="muted">This tracker doesn't exist. It may have been deleted on another device.</p>
        </main>
      </div>
    );
  }
  const events = eventsFor(id);
  const setTab = (next: Tab) => navigate(next === "log" ? `/t/${id}` : `/t/${id}/${next}`, true);

  return (
    <div class={`screen ${tab === "log" ? "log-screen" : ""}`}>
      <TopBar title={tracker.name} back={() => goBack()}>
        <button class="icon-btn" onClick={() => navigate(`/t/${id}/edit`)} aria-label="Edit tracker, limits and goals">
          <Icon name="gear" />
        </button>
      </TopBar>
      <div class="tabs" role="tablist">
        {(["log", "trends", "history"] as const).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>
            {t === "log" ? "Log" : t === "trends" ? "Trends" : "History"}
          </button>
        ))}
      </div>
      {tab === "log" && <LogTab tracker={tracker} events={events} />}
      {tab === "trends" && <TrendsTab tracker={tracker} events={events} />}
      {tab === "history" && <HistoryTab tracker={tracker} events={events} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Log

const MAX_DIGITS = 9;
const MAX_DECIMALS = 3;

function LogTab({ tracker, events }: { tracker: WithId<Tracker>; events: UsageEvent[] }) {
  const [entry, setEntry] = useState("1");
  // While "fresh", the display shows the default and the next digit replaces it.
  const [fresh, setFresh] = useState(true);
  const amount = Number(entry);
  const valid = Number.isFinite(amount) && amount > 0;

  const nowMs = now.value;
  const today = totalSoFar(events, dayStart(nowMs), nowMs);
  const todayNote = dayStartNote(nowMs);
  const limits = tracker.limits ?? [];
  const goals = tracker.goals ?? [];
  const change = valid ? crossings(tracker, events, events, { type: "event", trackerId: tracker.id, ts: nowMs, amount }, nowMs) : null;
  const wouldCross = !!change?.crossed;
  const wouldMeet = !wouldCross && !!change?.met;
  // For each limit with no room for the amount, how long until more room opens up (and until it's half and fully free).
  const limitTimers = limits.map((limit) => limitMilestones(events, limit, nowMs, valid ? amount : null));
  // For each goal that's met, when it won't be if nothing more is logged.
  const goalTimers = goals.map((goal) => goalMilestones(events, goal, nowMs));
  useWakeAt(soonest([...limitTimers, ...goalTimers]));
  const last = lastLogged(events, nowMs);
  const left = tracker.inventory ? inventoryLeft(events, tracker.inventory, nowMs) : null;
  const todayCost = costOf(tracker, today);

  function press(key: string) {
    haptic("tap");
    if (key === "back") {
      setEntry((fresh ? "" : entry.slice(0, -1)) || "0");
    } else if (key === ".") {
      if (fresh) setEntry("0.");
      else if (!entry.includes(".")) setEntry(entry + ".");
    } else if (fresh || entry === "0") {
      setEntry(key);
    } else {
      const decimals = entry.includes(".") ? entry.length - entry.indexOf(".") - 1 : 0;
      if (entry.replace(".", "").length < MAX_DIGITS && decimals < MAX_DECIMALS) setEntry(entry + key);
    }
    setFresh(false);
  }

  async function log() {
    if (!valid) return;
    const logged = roundAmount(amount);
    // Reset before saving, so digits typed while it saves aren't wiped afterwards.
    setEntry("1");
    setFresh(true);
    const ts = Date.now();
    now.value = ts; // So the meter and charts count it right away.
    // Read now, not from the last render: a quick second tap must count the first one.
    const current = eventsFor(tracker.id);
    const change = crossings(tracker, current, current, { type: "event", trackerId: tracker.id, ts, amount: logged }, ts);
    entryHaptic(change);
    const id = await logEvent(tracker.id, logged, ts);
    const cost = costOf(tracker, logged);
    announceEntry(`Logged ${formatAmount(logged)}${cost ? ` · ${cost}` : ""}`, change, () => void deleteEvent(id));
  }

  return (
    <main class="log">
      <div class="log-status">
        <div class="headline">
          <div class="today-total">
            <span class="big" aria-label={`${formatAmount(today)} today${todayCost ? `, ${todayCost}` : ""}${todayNote ? `, ${todayNote.toLowerCase()}` : ""}`}>
              {formatAmount(today)}
              <span class="today-label">
                {" "}
                today
                {todayCost && ` · ${todayCost}`}
              </span>
            </span>
            {todayNote && (
              <span class="muted small" aria-hidden="true">
                {todayNote}
              </span>
            )}
          </div>
          <span class="muted small">
            {last !== null ? `Last ${timeAgo(last, nowMs)}` : "Nothing logged yet"}
            {left !== null && ` · ${formatAmount(left)} left`}
          </span>
        </div>
        {limits.map((limit, i) => (
          <Fragment key={`l${i}`}>
            <LimitMeter status={limitStatus(events, limit, nowMs)!} label={windowLabel(limit)} />
            <Timers milestones={limitTimers[i]} nowMs={nowMs} label={`When your limit for the ${windowLabel(limit).toLowerCase()} frees up`} />
          </Fragment>
        ))}
        {goals.map((goal, i) => (
          <Fragment key={`g${i}`}>
            <GoalMeter status={goalStatus(events, goal, nowMs)!} label={windowLabel(goal)} />
            <Timers milestones={goalTimers[i]} nowMs={nowMs} label={`When to log again to keep your goal for the ${windowLabel(goal).toLowerCase()} met`} />
          </Fragment>
        ))}
      </div>

      <div class="amount">
        <span class="muted small amount-label">
          Amount
          {valid && <Money tracker={tracker} amount={amount} />}
        </span>
        <output class={`value ${fresh ? "fresh" : ""}`} aria-live="polite" aria-label={`Amount ${entry}`}>
          {entry}
        </output>
      </div>

      {wouldCross && (
        <div class="preview" role="status">
          <Icon name="alert" />
          This would put you over your limit
        </div>
      )}
      {wouldMeet && (
        <div class="preview good" role="status">
          <Icon name="check" />
          This would meet your goal
        </div>
      )}

      <div class="numpad">
        {["7", "8", "9", "4", "5", "6", "1", "2", "3", ".", "0", "back"].map((key) => (
          <button key={key} onClick={() => press(key)} aria-label={key === "back" ? "Backspace" : key === "." ? "Decimal point" : key}>
            {key === "back" ? <Icon name="backspace" /> : key}
            <HapticTap />
          </button>
        ))}
      </div>

      <div class="log-actions">
        {/* For an earlier time, or an amount spread over a period. Takes the amount typed so far. */}
        <button
          class="btn log-custom"
          onClick={() => navigate(`/t/${tracker.id}/custom${!fresh && valid ? `/${encodeURIComponent(entry)}` : ""}`)}
          aria-label="Custom log: at an earlier time, or spread over a period"
        >
          <Icon name="clock" />
          Custom
        </button>
        <button class={`btn primary block log-btn ${wouldCross ? "over" : ""}`} onClick={log} disabled={!valid}>
          Log {valid ? formatAmount(amount) : ""}
          {valid && <HapticTap />}
        </button>
      </div>
    </main>
  );
}

// ---------------------------------------------------------------------------------------------
// Trends

type Range = "1H" | "1D" | "1W" | "1M" | "3M" | "6M" | "1Y";
/** What each column covers: a number of minutes, or a calendar unit. */
type Grouping = "1m" | "5m" | "15m" | Unit;

const RANGES: Range[] = ["1H", "1D", "1W", "1M", "3M", "6M", "1Y"];
const RANGE_NAMES: Record<Range, string> = {
  "1H": "Last hour",
  "1D": "Last day",
  "1W": "Last week",
  "1M": "Last month",
  "3M": "Last 3 months",
  "6M": "Last 6 months",
  "1Y": "Last year",
};

const GROUPING_LABELS: Record<Grouping, string> = { "1m": "Minute", "5m": "5 min", "15m": "15 min", hour: "Hour", day: "Day", week: "Week", month: "Month" };
const GROUPING_NAMES: Record<Grouping, string> = { "1m": "Per minute", "5m": "Per 5 minutes", "15m": "Per 15 minutes", hour: "Per hour", day: "Per day", week: "Per week", month: "Per month" };
const MINUTES: Partial<Record<Grouping, number>> = { "1m": 1, "5m": 5, "15m": 15 };

/**
 * The groupings each range offers, finest first, with how many columns each makes (ending with the
 * current one). Each is enough columns to show a shape and few enough to read on a phone.
 */
const COLUMNS: Record<Range, Partial<Record<Grouping, number>>> = {
  "1H": { "1m": 60, "5m": 12 },
  "1D": { "15m": 96, hour: 24 },
  "1W": { hour: 168, day: 7 },
  "1M": { day: 30, week: 5 },
  "3M": { day: 91, week: 13, month: 3 },
  "6M": { day: 182, week: 26, month: 6 },
  "1Y": { week: 52, month: 12 },
};

/** What a range is grouped by on a tie in closestGrouping. */
const DEFAULT_GROUPING: Record<Range, Grouping> = { "1H": "1m", "1D": "hour", "1W": "day", "1M": "day", "3M": "week", "6M": "week", "1Y": "month" };

/**
 * The grouping of `range` whose column count is closest to `columns` (by ratio, so 12 is as far from
 * 24 as 48 is), keeping the bars about as wide as before. Ties go to the range's default.
 */
function closestGrouping(range: Range, columns: number): Grouping {
  let best = DEFAULT_GROUPING[range];
  let bestDistance = Math.abs(Math.log(COLUMNS[range][best]! / columns));
  for (const [g, count] of Object.entries(COLUMNS[range]) as [Grouping, number][]) {
    const distance = Math.abs(Math.log(count / columns));
    if (distance < bestDistance - 1e-9) [best, bestDistance] = [g, distance];
  }
  return best;
}

/** Periods in the rolling average and the tiles' comparison, per unit. */
const AVG_WINDOW: Record<Exclude<Unit, "hour">, number> = { day: 7, week: 4, month: 3 };

const DAY_MS = 86_400_000;

/** The stretches, in days back from now, that Cost over time totals (as well as all time). */
const COST_SPANS = [7, 30, 365];

/** How many of each period make a year, for what an average comes to in dollars. */
const PER_YEAR: Record<Exclude<Unit, "hour">, number> = { day: 365, week: 365 / 7, month: 12 };

/** An axis label every this many columns: the first choice that leaves at most 7 labels. */
const LABEL_STEPS: Record<Exclude<Unit, "hour">, number[]> = { day: [1, 7, 14, 28], week: [1, 2, 4, 8], month: [1, 2, 3] };

function labelEvery(unit: Exclude<Unit, "hour">, count: number): number {
  const steps = LABEL_STEPS[unit];
  return steps.find((s) => Math.ceil(count / s) <= 7) ?? steps[steps.length - 1];
}

const MINUTE_MS = 60_000;

/** Days of history behind what's "usual" on the hourly chart. */
const HOUR_DAYS = 30;

function TrendsTab({ tracker, events }: { tracker: WithId<Tracker>; events: UsageEvent[] }) {
  const [range, setRange] = useState<Range>("1M");
  const [grouping, setGrouping] = useState<Grouping>("day");
  /**
   * Where the chart starts, when it's been moved from the latest columns: back (by swiping, the arrows, or picking a
   * start), or ahead, to see what the limits would come to if nothing more is logged.
   */
  const [start, setStart] = useState<number | null>(null);
  const [startAhead, setStartAhead] = useState(false);
  /** Which way the chart last moved, so it slides in from that side. */
  const [moved, setMoved] = useState<"back" | "forward" | null>(null);
  const [editing, setEditing] = useState(false);
  const nowMs = now.value;
  const dataStart = Math.min(tracker.createdAt, firstMoment(events));
  const startHour = dayStartHour.value;
  const count = COLUMNS[range][grouping]!;
  const horizon = useMemo(() => {
    const last = events.reduce((latestTs, e) => Math.max(latestTs, e.ts), -Infinity);
    return last + Math.max(0, ...(tracker.limits ?? []).map(windowMs));
  }, [events, tracker.limits]);
  const shown = chartView(grouping, count, start, nowMs, startAhead);
  const expired = startAhead && (shown.chartNow < nowMs || shown.first >= horizon);
  useEffect(() => {
    if (!expired) return;
    setStart(null);
    setStartAhead(false);
  }, [expired]);
  const view = expired ? chartView(grouping, count, null, nowMs) : shown;
  const latest = view.chartNow === nowMs;
  const ahead = view.chartNow > nowMs;
  const canGoBack = view.first > dataStart;
  const canGoForward = view.chartNow < nowMs || shiftColumns(grouping, view.first, count) < horizon;
  const go = (direction: "back" | "forward") => {
    if (direction === "back" ? !canGoBack : !canGoForward) return;
    const next = shiftColumns(grouping, view.first, direction === "back" ? -count : count);
    const nextView = chartView(grouping, count, next, nowMs);
    setStart(nextView.chartNow === nowMs || (ahead && nextView.chartNow < nowMs) ? null : next);
    setStartAhead(nextView.chartNow > nowMs);
    setMoved(direction);
  };
  const regroup = (g: Grouping) => {
    setGrouping(g);
    if (ahead) setStart(shiftColumns(g, columnStart(g, nowMs), 1));
  };
  const pickRange = (r: Range) => {
    if (r === range) return;
    setRange(r);
    regroup(closestGrouping(r, COLUMNS[range][grouping]!));
    setMoved(null);
  };
  const pickStart = (value: number | null) => {
    setStart(value === null || chartView(grouping, count, value, nowMs).chartNow === nowMs ? null : value);
    setStartAhead(false);
    setMoved(null);
  };

  const data = useMemo(() => {
    // Days run from the day's start hour, like History's, so late at night "today" is still the evening's.
    const todayFrom = dayStart(nowMs);
    // "Usual" goes by the full days before today (or before the shown day, further back), back to when the tracker
    // started, so a day isn't compared with itself.
    const usualTo = latest || ahead ? todayFrom : dayStart(view.first);
    const days = Math.max(0, Math.min(HOUR_DAYS, daysBetween(historyDay(dataStart).getTime(), historyDay(usualTo).getTime())));
    const intraday = () => ({
      days,
      today: totalSoFar(events, todayFrom, nowMs),
      usual: usualByTimeOfDay(events, days, nowMs),
      todayNote: dayStartNote(nowMs),
    });
    const chartNow = view.chartNow;

    const minutes = MINUTES[grouping];
    if (minutes) {
      const points: ChartPoint[] = bucketizeEvery(events, minutes * MINUTE_MS, count, chartNow).map((b) => {
        const h = b.start.getHours();
        const m = b.start.getMinutes();
        // Within the hour, every quarter hour; over a day, every 6 hours.
        const label = count <= 60 ? (m % 15 ? "" : minuteLabel(b.start)) : m || h % 6 ? "" : hourLabel(b.start);
        const end = new Date(b.start.getTime() + minutes * MINUTE_MS);
        return {
          label,
          title: `${dayName(b.start, nowMs)}, ${formatTime(b.start.getTime())}${minutes > 1 ? ` – ${formatTime(end.getTime())}` : ""}`,
          total: roundAmount(b.total),
          avg: null,
          limit: null,
          goal: null,
        };
      });
      return { kind: "hour" as const, points, ...intraday() };
    }

    if (grouping === "hour") {
      const usual = days > 0 ? hourOfDay(events, addPeriods("day", new Date(usualTo), -days).getTime(), usualTo) : null;
      const points: ChartPoint[] = bucketize(events, "hour", count, chartNow).map((b) => {
        const h = b.start.getHours();
        return {
          // Over a day, every 6 hours; over longer, each day's name where it starts (at the day's start hour).
          label: count > 24 ? (b.start.getTime() === dayStart(b.start.getTime()) ? formatDate(b.start, { weekday: "short" }) : "") : h % 6 ? "" : hourLabel(b.start),
          title: `${dayName(b.start, nowMs)}, ${hourRange(b.start)}`,
          total: roundAmount(b.total),
          avg: usual ? roundAmount(usual[h] / days) : null,
          ...chartLines(tracker, "hour", addUnits("hour", b.start, 1).getTime(), nowMs),
        };
      });
      return { kind: "hour" as const, points, ...intraday() };
    }

    const unit = grouping as Exclude<Unit, "hour">; // The finer groupings returned above.
    const window = AVG_WINDOW[unit];
    const config = { window, per: unit, avgLabel: `${window}-${unit} avg`, labelEvery: labelEvery(unit, count) };
    const buckets = bucketize(events, unit, count, chartNow, window - 1);
    const startIndex = buckets.findIndex((b, i) => i === buckets.length - 1 || buckets[i + 1].start.getTime() > dataStart);
    const avg = rollingAverage(
      buckets.map((b) => b.total),
      window,
      Math.max(0, startIndex),
    );
    const lastIndex = buckets.length - 1;
    const points: ChartPoint[] = buckets.slice(window - 1).map((b, i) => ({
      ...bucketLabels(unit, b.start),
      total: roundAmount(b.total),
      // None for the current period: it isn't over, so it would drag the average down.
      avg: latest && i + window - 1 === lastIndex ? null : avg[i + window - 1],
      ...chartLines(tracker, unit, addPeriods(unit, b.start, 1).getTime(), nowMs),
    }));

    // Compare the last `window` full periods with the `window` before them. Periods before the
    // tracker existed don't count, so a new tracker's averages aren't dragged down by them.
    const full = bucketize(events, unit, window * 2 + 1, nowMs).slice(0, -1);
    const average = (bs: Bucket[]) => {
      const counted = bs.filter((b) => addPeriods(unit, b.start, 1).getTime() > dataStart);
      return counted.length ? counted.reduce((s, b) => s + b.total, 0) / counted.length : null;
    };
    return { kind: "period" as const, config, points, current: average(full.slice(window)), previous: average(full.slice(0, window)) };
  }, [range, grouping, view.first, view.chartNow, latest, ahead, events, nowMs, dataStart, tracker.limits, tracker.goals, tracker.history, startHour]);
  const chartKey = `${range}-${grouping}-${latest ? "latest" : view.first}`;

  // For each limit, the most there was within its window at any moment in each column, against the
  // limit then: how close it came, which a limit longer than the columns (e.g. 100 in 30 days on a
  // daily chart) can't show on the totals above.
  const limitCharts = useMemo(() => {
    const windows = [...new Map((tracker.limits ?? []).map((l) => [windowMs(l), l])).values()].sort((a, b) => windowMs(a) - windowMs(b));
    return windows.map((rolling) => {
      const span = windowMs(rolling);
      const points: ChartPoint[] = data.points.map((p, i) => {
        const from = shiftColumns(grouping, view.first, i);
        const to = Math.min(shiftColumns(grouping, view.first, i + 1) - 1, view.chartNow);
        const applied = settingsAt(tracker, to >= nowMs ? Infinity : to).limits.filter((l) => windowMs(l) === span);
        return {
          label: p.label,
          title: p.title,
          total: peakRollingTotal(events, rolling, from, to, Math.max(to, nowMs)) ?? 0,
          avg: null,
          limit: applied.length ? Math.min(...applied.map((l) => l.value)) : null,
          goal: null,
        };
      });
      const share = (p: ChartPoint) => (p.limit! > 0 ? p.total / p.limit! : p.total > 0 ? Infinity : 0);
      const closest = points.reduce<ChartPoint | null>((best, p) => (p.limit !== null && (!best || share(p) > share(best)) ? p : best), null);
      const over = points.filter((p) => p.limit !== null && p.total > p.limit).length;
      return { rolling, points, closest, over };
    });
  }, [data, grouping, view.first, view.chartNow, events, nowMs, tracker.limits, tracker.history]);

  // Away from the latest columns, the tiles compare what's shown with as long a stretch just before it.
  const page = useMemo(() => {
    if (latest || ahead) return null;
    const shown = roundAmount(data.points.reduce((sum, p) => sum + p.total, 0));
    const before = shiftColumns(grouping, view.first, -count);
    return { shown, previous: before < dataStart && view.first <= dataStart ? null : sumSince(events, before, view.first) };
  }, [latest, ahead, data, grouping, view.first, count, events, dataStart]);
  const end = view.chartNow + 1;
  // Less is better, as for cutting back, unless there are only goals to reach. With both, neither is.
  const better = tracker.goals?.length ? (tracker.limits?.length ? null : "more") : "less";
  const rate = unitCost(tracker);

  // What it has added up to: a running total over the columns shown, and totals over longer stretches
  // (the ones that don't reach back before the first entry, which would just repeat "all time").
  const cost = useMemo(() => {
    if (rate === null) return null;
    let running = 0;
    const points: ChartPoint[] = data.points.map((p) => {
      running = roundAmount(running + p.total);
      return { label: p.label, title: p.title, total: running * rate, avg: null, limit: null, goal: null, note: `for ${formatAmount(running)}` };
    });
    const totals: { label: string; since?: string; amount: number }[] = COST_SPANS.filter((days) => nowMs - days * DAY_MS > dataStart).map((days) => ({
      label: `Past ${days} days`,
      amount: totalSoFar(events, nowMs - days * DAY_MS, nowMs),
    }));
    const since = formatDate(new Date(dataStart), { month: "short", day: "numeric", year: "numeric" });
    totals.push({ label: "All time", since: `since ${since}`, amount: totalSoFar(events, dataStart, nowMs) });
    return { points, shown: running * rate, totals };
  }, [rate, data, events, nowMs, dataStart]);

  return (
    <main class="content tab-content">
      <div class="trend-controls">
        <span class="trend-control-label" id="trend-range">
          Range
        </span>
        <div class="segmented" role="group" aria-labelledby="trend-range">
          {RANGES.map((r) => (
            <button key={r} type="button" aria-pressed={range === r} aria-label={RANGE_NAMES[r]} onClick={() => pickRange(r)}>
              {r}
            </button>
          ))}
        </div>
        <span class="trend-control-label" id="trend-grouping">
          Per
        </span>
        <div class="segmented" role="group" aria-labelledby="trend-grouping">
          {(Object.keys(COLUMNS[range]) as Grouping[]).map((g) => (
            <button key={g} type="button" aria-pressed={grouping === g} aria-label={GROUPING_NAMES[g]} onClick={() => g !== grouping && regroup(g)}>
              {GROUPING_LABELS[g]}
            </button>
          ))}
        </div>
      </div>

      <div class="trend-nav">
        <button type="button" class="icon-btn" aria-label="Earlier" disabled={!canGoBack} onClick={() => go("back")}>
          <Icon name="back" />
        </button>
        <button type="button" class="trend-span" aria-expanded={editing} aria-label={`${latest ? RANGE_NAMES[range] : spanLabel(view.first, end, grouping)}. Pick when the chart starts`} onClick={() => setEditing(!editing)}>
          <span>{latest ? RANGE_NAMES[range] : spanLabel(view.first, end, grouping)}</span>
          <Icon name="edit" />
        </button>
        <button type="button" class="icon-btn" aria-label="Later" disabled={!canGoForward} onClick={() => go("forward")}>
          <Icon name="chevron" />
        </button>
      </div>
      {editing && (
        <div class="trend-start">
          <label class="field">
            Starting
            {range === "1H" ? (
              <input
                class="input"
                type="datetime-local"
                value={toDateTimeInput(new Date(view.first))}
                max={toDateTimeInput(new Date(nowMs))}
                onChange={(e) => {
                  const date = fromDateTimeInput(e.currentTarget.value);
                  if (date) pickStart(Math.min(date.getTime(), nowMs));
                }}
              />
            ) : (
              <input
                class="input"
                type="date"
                value={toDateInput(historyDay(view.first))}
                max={toDateInput(historyDay(nowMs))}
                onChange={(e) => {
                  if (!e.currentTarget.value) return;
                  const day = fromDateInput(e.currentTarget.value);
                  pickStart(Math.min(new Date(day.getFullYear(), day.getMonth(), day.getDate(), startHour).getTime(), nowMs));
                }}
              />
            )}
          </label>
          <button type="button" class="btn" disabled={latest} onClick={() => pickStart(null)}>
            Latest
          </button>
        </div>
      )}

      {ahead && (
        <p class="hint">
          {tracker.limits?.length
            ? "Looking ahead: what your limits would come to if you logged nothing more from now on."
            : "Looking ahead at what's logged ahead of time. Set a limit to see what it would come to if you logged nothing more."}
        </p>
      )}
      {page && (
        <div class="tiles">
          <div class="tile">
            <span class="label">Total shown</span>
            <span class="value">
              {formatAmount(page.shown)}
              <Money tracker={tracker} amount={page.shown} />
            </span>
            {page.previous !== null && <Delta current={page.shown} previous={page.previous} better={better} />}
          </div>
          <div class="tile">
            <span class="label">Previous {durationName(grouping, count)}</span>
            <span class="value">
              {page.previous === null ? "–" : formatAmount(page.previous)}
              {page.previous !== null && <Money tracker={tracker} amount={page.previous} />}
            </span>
          </div>
        </div>
      )}
      {!page && !ahead && data.kind === "period" && (
        <div class="tiles">
          <div class="tile">
            <span class="label">
              Avg per {data.config.per}, last {data.config.window} full {data.config.per}s
            </span>
            <span class="value">
              {data.current === null ? "–" : formatAmount(data.current)}
              {data.current !== null && <Money tracker={tracker} amount={data.current} />}
            </span>
            {data.current !== null && data.previous !== null && <Delta current={data.current} previous={data.previous} better={better} />}
            {rate !== null && data.current !== null && data.current > 0 && (
              <span class="note">About {formatMoney(data.current * PER_YEAR[data.config.per] * rate)} a year at this rate</span>
            )}
          </div>
          <div class="tile">
            <span class="label">
              Previous {data.config.window} {data.config.per}s
            </span>
            <span class="value">
              {data.previous === null ? "–" : formatAmount(data.previous)}
              {data.previous !== null && <Money tracker={tracker} amount={data.previous} />}
            </span>
          </div>
        </div>
      )}
      {!page && !ahead && data.kind === "hour" && (
        <div class="tiles">
          <div class="tile">
            <span class="label">Today so far</span>
            <span class="value">
              {formatAmount(data.today)}
              <Money tracker={tracker} amount={data.today} />
            </span>
            {data.usual !== null && <Delta current={data.today} previous={data.usual} better={better} />}
            {data.todayNote && <span class="note">{data.todayNote}</span>}
          </div>
          <div class="tile">
            <span class="label">
              Usual by {formatTime(nowMs)}, last {data.days} {data.days === 1 ? "day" : "days"}
            </span>
            <span class="value">
              {data.usual === null ? "–" : formatAmount(data.usual)}
              {data.usual !== null && <Money tracker={tracker} amount={data.usual} />}
            </span>
          </div>
        </div>
      )}
      <div class="card">
        {data.kind === "hour" ? (
          <Chart key={chartKey} points={data.points} totalLabel="Total" avgLabel="Usual" labelEvery={1} onPage={go} entered={moved} rate={rate} />
        ) : (
          <Chart
            key={chartKey}
            points={data.points}
            totalLabel="Total"
            avgLabel={data.config.avgLabel}
            labelEvery={data.config.labelEvery}
            onPage={go}
            entered={moved}
            rate={rate}
          />
        )}
      </div>
      {cost && rate !== null && !ahead && (
        <div class="card limit-chart">
          <div class="limit-chart-head">
            <strong>Cost over time</strong>
            <span class="small muted">
              {formatMoney(cost.shown)} {latest ? `in the ${RANGE_NAMES[range].toLowerCase()}` : "in what's shown"}
            </span>
          </div>
          <p class="muted small">What it adds up to, column by column.</p>
          <Chart
            key={`${chartKey}-cost`}
            points={cost.points}
            totalLabel="Running total"
            labelEvery={data.kind === "hour" ? 1 : data.config.labelEvery}
            onPage={go}
            entered={moved}
            money
            area
          />
          <dl class="cost-totals">
            {cost.totals.map((t) => (
              <div key={t.label}>
                <dt>
                  {t.label}
                  {t.since && <small>{t.since}</small>}
                </dt>
                <dd>
                  <span class="money">{formatAmount(t.amount)}</span>
                  <strong>{formatMoney(t.amount * rate)}</strong>
                </dd>
              </div>
            ))}
          </dl>
        </div>
      )}
      {limitCharts.map(({ rolling, points, closest, over }) => (
        <div class="card limit-chart" key={windowMs(rolling)}>
          <div class="limit-chart-head">
            <strong>Limit for the {windowLabel(rolling).toLowerCase()}</strong>
            {closest && (
              <span class={`small ${over ? "over" : "muted"}`}>
                {over
                  ? `Over in ${over} of ${points.length} ${COLUMN_NAMES[grouping]}`
                  : `Closest: ${formatAmount(closest.total)} of ${formatAmount(closest.limit!)}${closest.limit! > 0 ? ` (${Math.round((closest.total / closest.limit!) * 100)}%)` : ""}`}
              </span>
            )}
          </div>
          <p class="muted small">
            {ahead
              ? `Each column is the most there would be in any ${inWindow(rolling)} ending in it, if nothing more is logged.`
              : `Each column is the most there was in any ${inWindow(rolling)} ending in it.`}
          </p>
          <Chart
            key={`${chartKey}-${windowMs(rolling)}`}
            points={points}
            totalLabel={`${ahead ? "Most there would be" : "Most"} in any ${inWindow(rolling)}`}
            labelEvery={data.kind === "hour" ? 1 : data.config.labelEvery}
            onPage={go}
            entered={moved}
            flagOver
          />
        </div>
      ))}
    </main>
  );
}

/** What the chart's columns are, for "Over in 3 of 30 days". */
const COLUMN_NAMES: Record<Grouping, string> = { "1m": "minutes", "5m": "5-minute spans", "15m": "15-minute spans", hour: "hours", day: "days", week: "weeks", month: "months" };

/** "day", "24 hours", "30 days": a rolling window's length, as in "any 30 days". */
function inWindow(rolling: Rolling): string {
  return rolling.window === 1 ? rolling.unit : `${formatAmount(rolling.window)} ${rolling.unit}s`;
}

/** Moves a column's start by `n` columns of `grouping`. */
function shiftColumns(grouping: Grouping, ts: number, n: number): number {
  const minutes = MINUTES[grouping];
  return minutes ? ts + n * minutes * MINUTE_MS : addPeriods(grouping as Unit, new Date(ts), n).getTime();
}

/** The start of the column of `grouping` that `ts` is in. */
function columnStart(grouping: Grouping, ts: number): number {
  const step = (MINUTES[grouping] ?? 0) * MINUTE_MS;
  return step ? Math.floor(ts / step) * step : periodStart(grouping as Unit, ts).getTime();
}

/**
 * The `count` columns to chart: the latest, ending with the one `nowMs` is in (with `start` null), or
 * the ones from the column `start` is in, before the current one or all after it. `first` is the first
 * column's start and `chartNow` the moment the chart runs to: `nowMs` for the latest, otherwise the last
 * column's last moment. Columns from `start` that would include the current one are the latest, unless
 * `ahead`, for a page that was all ahead when it was picked and that now has come to.
 */
function chartView(grouping: Grouping, count: number, start: number | null, nowMs: number, ahead = false): { first: number; chartNow: number } {
  const current = columnStart(grouping, nowMs);
  if (start !== null) {
    const first = columnStart(grouping, start);
    if (ahead || shiftColumns(grouping, first, count - 1) < current || first > current) return { first, chartNow: shiftColumns(grouping, first, count) - 1 };
  }
  return { first: shiftColumns(grouping, current, -(count - 1)), chartNow: nowMs };
}

/** How long `count` columns of `grouping` are, for "Previous …": "hour", "24 hours", "7 days", "3 months". */
function durationName(grouping: Grouping, count: number): string {
  const minutes = MINUTES[grouping];
  if (minutes || grouping === "hour") {
    const total = (minutes ?? 60) * count;
    if (total < 60) return `${total} minutes`;
    if (total === 60) return "hour";
    if (total === 1440) return "day";
    return total % 1440 ? `${total / 60} hours` : `${total / 1440} days`;
  }
  return count === 1 ? grouping : `${count} ${grouping}s`;
}

/**
 * The stretch from `from` to `to` (exclusive), for the chart's heading: "Mon, Dec 8, 3 PM – 4 PM"
 * within a day, or the days it covers ("Dec 1 – 7, 2025" or "Mon, Dec 8"), as History counts them.
 */
function spanLabel(from: number, to: number, grouping: Grouping): string {
  const thisYear = new Date(now.value).getFullYear();
  const day = (d: Date, weekday: boolean, year = d.getFullYear() !== thisYear) =>
    formatDate(d, { weekday: weekday ? "short" : undefined, month: "short", day: "numeric", year: year ? "numeric" : undefined });
  // Exactly one of History's days, as from picking it.
  if (from === dayStart(from) && addPeriods("day", new Date(from), 1).getTime() === to) return day(historyDay(from), true);
  if (MINUTES[grouping] || grouping === "hour") {
    const first = new Date(from);
    const last = new Date(to);
    if (historyDay(from).getTime() === historyDay(to - 1).getTime() && to - from < 86_400_000) {
      return `${day(historyDay(from), true)}, ${formatTime(from)} – ${formatTime(to)}`;
    }
    return `${day(first, false)}, ${formatTime(from)} – ${day(last, false)}, ${formatTime(to)}`;
  }
  const firstDay = historyDay(from);
  const lastDay = historyDay(to - 1);
  if (firstDay.getTime() === lastDay.getTime()) return day(firstDay, true);
  const years = firstDay.getFullYear() !== thisYear || lastDay.getFullYear() !== thisYear;
  return `${day(firstDay, false, years)} – ${day(lastDay, false, years)}`;
}

/**
 * The limit and goal lines over a column ending at `end` (exclusive): the ones that applied at its
 * last moment (or the current ones, for the current column), from the tracker's history. So a past day is
 * compared with what was set then, and a limit turned on partway through a day shows from that day.
 */
function chartLines(tracker: Tracker, unit: Unit, end: number, nowMs: number): { limit: number | null; goal: number | null } {
  const { limits, goals } = settingsAt(tracker, end > nowMs ? Infinity : end - 1);
  return { limit: chartLine(limits, unit, Math.min)?.value ?? null, goal: chartLine(goals, unit, Math.max)?.value ?? null };
}

/**
 * The limit or goal to draw on a chart, when its window is exactly one of the chart's columns (1 hour
 * on the hourly chart, 24 hours on the daily one, 7 days on the weekly one). Staying under a rolling
 * limit keeps every column under it too, and a goal that was met as a column ended puts that column
 * on or over it, so the line is a fair comparison; other windows don't map onto columns, so draw
 * nothing. With more than one that fits, the strictest: `pick` is Math.min for limits, Math.max for goals.
 */
function chartLine(list: Rolling[] | undefined, unit: Unit, pick: (a: number, b: number) => number): Rolling | undefined {
  let line: Rolling | undefined;
  for (const rolling of list ?? []) {
    const hours = windowMs(rolling) / 3_600_000;
    const fits = (unit === "hour" && hours === 1) || (unit === "day" && hours === 24) || (unit === "week" && hours === 168);
    if (fits && (!line || pick(rolling.value, line.value) !== line.value)) line = rolling;
  }
  return line;
}

/** The soonest of the first moments in each list of milestones. */
function soonest(lists: Milestone[][]): number | undefined {
  const times = lists.flatMap((list) => (list.length ? [list[0].at] : []));
  return times.length ? Math.min(...times) : undefined;
}

/** "6am" (or "06" in 24-hour locales), for an axis. */
function hourLabel(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour: "numeric" }).replace(/\s/g, "").toLowerCase();
}

/** "3:15pm" (or "15:15" in 24-hour locales), for an axis. */
function minuteLabel(date: Date): string {
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }).replace(/\s/g, "").toLowerCase();
}

/** "3 PM – 4 PM". */
function hourRange(start: Date): string {
  const hour = (d: Date) => d.toLocaleTimeString(undefined, { hour: "numeric" });
  return `${hour(start)} – ${hour(addUnits("hour", start, 1))}`;
}

/**
 * The day a time counts toward, as History has it (days run from the day's start hour): "Today",
 * "Yesterday", "Tomorrow", the weekday, or a week or more away, the date. The hours after midnight, before
 * the day's start, are that day's night: "Tonight", "Last night", "Tomorrow night", "Thursday night".
 */
function dayName(date: Date, nowMs: number): string {
  const day = historyDay(date.getTime());
  const days = daysBetween(day.getTime(), historyDay(nowMs).getTime());
  const name = Math.abs(days) >= 7 ? formatDate(day, { weekday: "short", month: "short", day: "numeric" }) : formatDate(day, { weekday: "long" });
  if (isNight(date.getTime())) return days === 0 ? "Tonight" : days === 1 ? "Last night" : days === -1 ? "Tomorrow night" : `${name} night`;
  return days === 0 ? "Today" : days === 1 ? "Yesterday" : days === -1 ? "Tomorrow" : name;
}

/**
 * After midnight, before the day's start hour, when today still began on the calendar's yesterday:
 * "Since Thu 4:00 AM". Null at other times.
 */
function dayStartNote(nowMs: number): string | null {
  const from = dayStart(nowMs);
  if (from >= startOf("day", nowMs).getTime()) return null;
  return `Since ${formatDate(new Date(from), { weekday: "short" })} ${formatTime(from)}`;
}

/** The change from `previous`, in green if it's for the `better` and red if not (or plain, with no better). */
function Delta({ current, previous, better }: { current: number; previous: number; better: "less" | "more" | null }) {
  if (previous === 0) return <span class="delta muted">{current === 0 ? "No change" : "Up from 0"}</span>;
  const change = (current - previous) / previous;
  if (Math.abs(change) < 0.005) return <span class="delta muted">No change</span>;
  const pct = `${Math.round(Math.abs(change) * 100)}%`;
  const direction = change < 0 ? "less" : "more";
  const tone = better === null ? "" : direction === better ? "good" : "bad";
  return <span class={`delta ${tone}`}>{change < 0 ? `↓ ${pct} less` : `↑ ${pct} more`}</span>;
}

function bucketLabels(unit: Unit, start: Date): { label: string; title: string } {
  if (unit === "day") {
    return { label: formatDate(start, { month: "numeric", day: "numeric" }), title: formatDate(start, { weekday: "short", month: "short", day: "numeric" }) };
  }
  if (unit === "week") {
    const end = addUnits("day", start, 6);
    return {
      label: formatDate(start, { month: "numeric", day: "numeric" }),
      title: `Week of ${formatDate(start, { month: "short", day: "numeric" })} – ${formatDate(end, { month: "short", day: "numeric" })}`,
    };
  }
  return { label: formatDate(start, { month: "short" }), title: formatDate(start, { month: "long", year: "numeric" }) };
}

// ---------------------------------------------------------------------------------------------
// History

const DAYS_PER_PAGE = 30;

/**
 * For an entry that began after midnight but is listed under the day before (History's days run to
 * the day's start hour): the weekday it actually began on, e.g. "Thu". Null for any other entry,
 * including a period that began on an earlier day, whose time already says which.
 */
function afterMidnight(event: UsageEvent): string | null {
  const first = event.start ?? event.ts;
  const listed = historyDay(event.ts).getTime();
  if (historyDay(first).getTime() !== listed || startOf("day", first).getTime() === listed) return null;
  return formatDate(new Date(first), { weekday: "short" });
}

function HistoryTab({ tracker, events }: { tracker: WithId<Tracker>; events: WithId<UsageEvent>[] }) {
  const [shownDays, setShownDays] = useState(DAYS_PER_PAGE);
  const rate = unitCost(tracker);
  const startHour = dayStartHour.value;
  const days = useMemo(() => {
    const groups: { start: Date; total: number; entries: WithId<UsageEvent>[] }[] = [];
    for (let i = events.length - 1; i >= 0; i--) {
      const e = events[i];
      const start = historyDay(e.ts);
      let group = groups[groups.length - 1];
      if (!group || group.start.getTime() !== start.getTime()) groups.push((group = { start, total: 0, entries: [] }));
      group.total += e.amount;
      group.entries.push(e);
    }
    return groups;
  }, [events, startHour]);

  if (days.length === 0) {
    return (
      <main class="content">
        <p class="empty">No entries yet.</p>
      </main>
    );
  }
  return (
    <main class="content tab-content">
      {days.slice(0, shownDays).map((day) => (
        <section key={day.start.getTime()} class="day-group">
          <div class="day-head">
            <span>{formatDate(day.start, { weekday: "short", month: "short", day: "numeric", year: day.start.getFullYear() === new Date().getFullYear() ? undefined : "numeric" })}</span>
            <span>
              Total {formatAmount(day.total)}
              {rate !== null && ` · ${formatMoney(day.total * rate)}`}
            </span>
          </div>
          <div class="entries">
            {day.entries.map((e) => {
              const nextDay = afterMidnight(e);
              const time = formatEntryTime(e, historyDay);
              return (
                <button
                  key={e.id}
                  class="entry"
                  onClick={() => navigate(`/t/${e.trackerId}/entry/${e.id}`)}
                  aria-label={`Edit ${formatAmount(e.amount)}${rate !== null ? ` (${formatMoney(e.amount * rate)})` : ""}${isSpan(e) ? "," : " at"} ${nextDay ? `${nextDay} ` : ""}${time}`}
                >
                  <span class="time">
                    {nextDay && <span class="next-day">{nextDay} </span>}
                    {time}
                  </span>
                  <Money tracker={tracker} amount={e.amount} />
                  <span class="amt">{formatAmount(e.amount)}</span>
                  <Icon name="edit" />
                </button>
              );
            })}
          </div>
        </section>
      ))}
      {days.length > shownDays && (
        <button class="btn block" onClick={() => setShownDays(shownDays + DAYS_PER_PAGE)}>
          Show older
        </button>
      )}
    </main>
  );
}
