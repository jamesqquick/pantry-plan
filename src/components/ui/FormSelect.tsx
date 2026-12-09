import { useId, useSyncExternalStore } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./Select";

interface FormSelectProps {
  label: string;
  name: string;
  defaultValue: string;
  options: { value: string; label: string }[];
}

const subscribe = () => () => {};

export function FormSelect({ label, name, defaultValue, options }: FormSelectProps) {
  const id = useId();
  const enhanced = useSyncExternalStore(subscribe, () => true, () => false);

  return (
    <div className="grid min-w-0 gap-1">
      <label htmlFor={id} className="block text-sm font-medium">{label}</label>
      {enhanced ? (
        <Select name={name} defaultValue={defaultValue}>
          <SelectTrigger id={id} className="min-h-11 min-w-0 text-left">
            <SelectValue placeholder={options.find(({ value }) => value === "")?.label} />
          </SelectTrigger>
          <SelectContent>
            {options.map(({ value, label: optionLabel }) => (
              <SelectItem key={value} value={value}>{optionLabel}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : (
        <select id={id} name={name} defaultValue={defaultValue}
          className="min-h-11 w-full min-w-0 rounded-input border border-input bg-card px-3 text-body focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {options.map(({ value, label: optionLabel }) => (
            <option key={value} value={value}>{optionLabel}</option>
          ))}
        </select>
      )}
    </div>
  );
}
