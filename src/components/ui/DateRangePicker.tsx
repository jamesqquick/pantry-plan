import { useState, useSyncExternalStore } from "react";
import * as Popover from "@radix-ui/react-popover";
import { CalendarDays, ChevronDown } from "lucide-react";
import { DayPicker } from "react-day-picker";
import "react-day-picker/style.css";
import { Button } from "./Button";
import { Input } from "./Input";

interface DateRangePickerProps {
  startDate?: string;
  endDate?: string;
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

export function DateRangePicker({ startDate = "", endDate = "" }: DateRangePickerProps) {
  const [start, setStart] = useState(startDate);
  const [end, setEnd] = useState(endDate);
  const enhanced = useSyncExternalStore(subscribe, () => true, () => false);
  const from = localDate(start);
  const to = localDate(end);
  let summary = "Any date";
  if (from && to) summary = dateFormat.formatRange(from, to);
  else if (from) summary = `From ${dateFormat.format(from)}`;
  else if (to) summary = `Through ${dateFormat.format(to)}`;

  const dateFields = (
    <div className="grid grid-cols-2 gap-2">
      <label className="min-w-0 space-y-1 text-sm font-medium">
        <span className="block">From</span>
        <Input type="date" name={enhanced ? undefined : "startDate"} value={start} max="9999-12-31"
          className="min-h-11 min-w-0 px-2" onChange={(event) => {
            if (event.currentTarget.validity.rangeOverflow) return;
            const value = event.currentTarget.value;
            setStart(value);
            if (value && end && end < value) setEnd("");
          }} />
      </label>
      <label className="min-w-0 space-y-1 text-sm font-medium">
        <span className="block">To</span>
        <Input type="date" name={enhanced ? undefined : "endDate"} value={end} min={enhanced && start ? start : undefined}
          max="9999-12-31" className="min-h-11 min-w-0 px-2"
          onChange={(event) => {
            if (event.currentTarget.validity.valid) setEnd(event.currentTarget.value);
          }} />
      </label>
    </div>
  );

  if (!enhanced) return dateFields;

  return (
    <div className="min-w-0 space-y-1">
      <span className="block text-sm font-medium">Date range</span>
      <input type="hidden" name="startDate" value={start} />
      <input type="hidden" name="endDate" value={end} />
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
              defaultMonth={from ?? to}
              selected={from ? { from, to } : undefined}
              onSelect={(range) => {
                setStart(dateValue(range?.from));
                setEnd(dateValue(range?.to));
              }}
              className="mx-auto w-fit text-sm [--rdp-accent-background-color:var(--accent)] [--rdp-accent-color:var(--primary)] [--rdp-day-width:clamp(32px,10vw,40px)] [--rdp-day-height:40px] [--rdp-day_button-width:var(--rdp-day-width)] [--rdp-day_button-height:var(--rdp-day-height)] [--rdp-range_start-color:var(--primary-foreground)] [--rdp-range_end-color:var(--primary-foreground)]"
            />
            <div className="flex justify-end gap-2">
              {(start || end) && (
                <Button variant="outline" size="sm" onClick={() => { setStart(""); setEnd(""); }}>
                  Clear dates
                </Button>
              )}
              <Popover.Close asChild><Button variant="secondary" size="sm">Done</Button></Popover.Close>
            </div>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
