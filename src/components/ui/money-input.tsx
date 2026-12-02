"use client";

import { useEffect, useState } from "react";
import { centsToInput, parseMoneyToCents } from "@/lib/money";
import { inputClass } from "./form";

/** Text input for money that stores integer cents and only reformats on blur. */
export function MoneyInput({
  value,
  onChange,
  className = "",
  disabled,
  ariaLabel,
  placeholder,
  blankZero = false,
  invalid = false,
}: {
  value: number;
  onChange: (cents: number) => void;
  className?: string;
  disabled?: boolean;
  ariaLabel?: string;
  placeholder?: string;
  /** Show 0 as an empty box (a price still to be typed) */
  blankZero?: boolean;
  /** Red ring: the value is missing or wrong */
  invalid?: boolean;
}) {
  const display = (cents: number) => (blankZero && cents === 0 ? "" : centsToInput(cents));
  const [text, setText] = useState(display(value));

  useEffect(() => {
    // keep in sync when the value changes from outside
    const current = blankZero && text.trim() === "" ? 0 : parseMoneyToCents(text);
    if (current !== value) setText(display(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <input
      inputMode="decimal"
      className={`${inputClass} text-right tabular-nums ${invalid ? "ring-2 ring-rose-400" : ""} ${className}`}
      value={text}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-invalid={invalid || undefined}
      placeholder={placeholder}
      onChange={(e) => {
        setText(e.target.value);
        if (blankZero && e.target.value.trim() === "") {
          onChange(0);
          return;
        }
        const cents = parseMoneyToCents(e.target.value);
        if (cents !== null && cents >= 0) onChange(cents);
      }}
      onBlur={() => setText(display(value))}
      onFocus={(e) => e.target.select()}
    />
  );
}
