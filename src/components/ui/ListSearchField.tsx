import { Search } from "lucide-react";
import { Button } from "./Button";
import "./ListSearchField.css";

export function ListSearchField({ id, label, placeholder, search, maxLength, showSubmit = true, submitName, submitValue, liveSearch = true }: {
  id: string;
  label: string;
  placeholder: string;
  search: string;
  maxLength?: number;
  showSubmit?: boolean;
  submitName?: string;
  submitValue?: string;
  liveSearch?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="list-search-field">
        <span className="sr-only">{label}</span>
        <Search aria-hidden="true" />
        <input
          id={id}
          type="search"
          name="search"
          defaultValue={search}
          maxLength={maxLength}
          placeholder={placeholder}
          aria-keyshortcuts={liveSearch ? "/" : undefined}
          data-list-search={liveSearch ? true : undefined}
        />
        {liveSearch && <kbd aria-hidden="true">/</kbd>}
      </label>
      {showSubmit && (
        <Button type="submit" name={submitName} value={submitValue} variant="secondary" className="min-h-(--list-control-height)" data-list-search-submit>
          Search
        </Button>
      )}
    </div>
  );
}
