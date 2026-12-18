import { useEffect, useState, useSyncExternalStore } from "react";
import * as Popover from "@radix-ui/react-popover";
import { CalendarDays, ChevronDown } from "lucide-react";
import { DayPicker } from "react-day-picker";
import "react-day-picker/style.css";
import { currentMonthRange } from "@/features/expenses/expense-filters";
import { Button } from "./Button";
import { Input } from "./Input";

interface DateRangePickerProps {
  startDate?: string;
  endDate?: string;
  allTime?: boolean;
  implicitDefaultMonth?: boolean;
}

const subscribe = () => () => {};
const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });

function localDate(value: string) {
  return value ? new Date(`${value}T00:00:00`) : undefined;
}

function dateValue(date: Date | undefined) {
  if (!date) return "";
  const year = String(date.getFullYear()).padStart(4, "0");
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function DateRangePicker({
  startDate = "",
  endDate = "",
  allTime: allTimeProp = false,
  implicitDefaultMonth = false,
}: DateRangePickerProps) {
  const [start, setStart] = useState(startDate);
  const [end, setEnd] = useState(endDate);
  const [allTime, setAllTime] = useState(allTimeProp);
  const enhanced = useSyncExternalStore(subscribe, () => true, () => false);
  const from = localDate(start);
  const to = localDate(end);
  let summary = "Any date";
  if (allTime) summary = "All time";
  else if (from && to) summary = dateFormat.formatRange(from, to);
  else if (from) summary = `From ${dateFormat.format(from)}`;
  else if (to) summary = `Through ${dateFormat.format(to)}`;

  useEffect(() => {
    if (!implicitDefaultMonth || allTimeProp) return;
    const url = new URL(window.location.href);
    const range = currentMonthRange();
    url.searchParams.set("startDate", range.startDate);
    url.searchParams.set("endDate", range.endDate);
    url.searchParams.delete("allTime");
    window.location.replace(url);
  }, [allTimeProp, implicitDefaultMonth]);

  function chooseThisMonth() {
    const range = currentMonthRange();
    setStart(range.startDate);
    setEnd(range.endDate);
    setAllTime(false);
  }

  const dateFields = (
    <div className="grid grid-cols-2 gap-2">
      <label className="min-w-0 space-y-1 text-sm font-medium">
        <span className="block">From</span>
        <Input type="date" name={enhanced ? undefined : "startDate"} value={start} max="9999-12-31"
          className="min-h-11 min-w-0 px-2" onChange={(event) => {
            if (event.currentTarget.validity.rangeOverflow) return;
            const value = event.currentTarget.value;
            setStart(value);
            setAllTime(false);
            if (value && end && end < value) setEnd("");
          }} />
      </label>
      <label className="min-w-0 space-y-1 text-sm font-medium">
        <span className="block">To</span>
        <Input type="date" name={enhanced ? undefined : "endDate"} value={end} min={enhanced && start ? start : undefined}
          max="9999-12-31" className="min-h-11 min-w-0 px-2"
          onChange={(event) => {
            if (event.currentTarget.validity.valid) {
              setEnd(event.currentTarget.value);
              setAllTime(false);
            }
          }} />
      </label>
    </div>
  );

  if (!enhanced) {
    return (
      <div className="space-y-2">
        {dateFields}
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" name="allTime" value="1" checked={allTime} onChange={(event) => setAllTime(event.currentTarget.checked)} />
          All time
        </label>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-1">
      <span className="block text-sm font-medium">Date range</span>
      <input type="hidden" name="startDate" value={allTime ? "" : start} />
      <input type="hidden" name="endDate" value={allTime ? "" : end} />
      <input type="hidden" name="allTime" value={allTime ? "1" : ""} />
      <Popover.Root>
        <Popover.Trigger asChild>
          <button
            type="button"
            aria-label={`Date range: ${summary}`}
            title={summary}
            className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-input border border-input bg-card px-3 text-left text-body hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <CalendarDays className="size-4 shrink-0" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{summary}</span>
            <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            aria-label="Choose a date range"
            align="start"
            sideOffset={8}
            collisionPadding={12}
            className="z-50 max-h-[var(--radix-popover-content-available-height)] w-max max-w-[var(--radix-popover-content-available-width)] space-y-3 overflow-auto rounded-lg border border-border bg-card p-3 text-card-foreground shadow-lg"
          >
            {dateFields}
            <DayPicker
              mode="range"
              resetOnSelect
              defaultMonth={from ?? to ?? new Date()}
              selected={from ? { from, to } : undefined}
              onSelect={(range) => {
                setStart(dateValue(range?.from));
                setEnd(dateValue(range?.to));
                setAllTime(false);
              }}
              className="mx-auto w-fit text-sm [--rdp-accent-background-color:var(--accent)] [--rdp-accent-color:var(--primary)] [--rdp-day-width:clamp(32px,10vw,40px)] [--rdp-day-height:40px] [--rdp-day_button-width:var(--rdp-day-width)] [--rdp-day_button-height:var(--rdp-day-height)] [--rdp-range_start-color:var(--primary-foreground)] [--rdp-range_end-color:var(--primary-foreground)]"
            />
            <div className="flex flex-wrap justify-between gap-2">
              <Button variant={allTime ? "secondary" : "outline"} size="sm" onClick={() => {
                setStart("");
                setEnd("");
                setAllTime(true);
              }} aria-pressed={allTime}>
                All time
              </Button>
              <Button variant="outline" size="sm" onClick={chooseThisMonth}>This month</Button>
              <Popover.Close asChild><Button variant="secondary" size="sm">Done</Button></Popover.Close>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
