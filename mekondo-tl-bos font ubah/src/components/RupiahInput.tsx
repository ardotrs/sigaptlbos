import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

interface RupiahInputProps {
  value: number;
  onChange: (value: number) => void;
  placeholder?: string;
  required?: boolean;
  min?: number;
  disabled?: boolean;
  className?: string;
  inputClassName?: string;
}

const formatRibuan = (num: number): string => {
  if (!Number.isFinite(num) || num <= 0) return '';
  return new Intl.NumberFormat('id-ID').format(Math.floor(num));
};

const parseRupiahInput = (raw: string): number => {
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  // Handle Excel/ID decimal paste like "15.000.000,00" or "15,000,000.00"
  const withoutTrailingDecimals = trimmed.replace(/[,.]\d{1,2}$/, (match, offset, str) => {
    const before = str.slice(0, offset);
    // Only treat as decimal cents if there is another separator earlier or it uses comma with 2 digits
    if (match.startsWith(',') || (match.startsWith('.') && before.includes(','))) {
      return '';
    }
    return match;
  });
  const digits = withoutTrailingDecimals.replace(/\D/g, '');
  if (!digits) return 0;
  const parsed = Number(digits);
  return Number.isSafeInteger(parsed) ? parsed : Number.MAX_SAFE_INTEGER;
};

export function RupiahInput({
  value,
  onChange,
  placeholder = '0',
  required = false,
  min,
  disabled = false,
  className = '',
  inputClassName = '',
}: RupiahInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const nextDigitCursorRef = useRef<number | null>(null);

  const displayValue = formatRibuan(value);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;

    if (required && typeof min === 'number' && value < min) {
      el.setCustomValidity(`Nominal minimal Rp ${formatRibuan(min) || min}`);
    } else if (required && value <= 0) {
      el.setCustomValidity('Nominal wajib diisi lebih dari 0');
    } else {
      el.setCustomValidity('');
    }
  }, [value, required, min]);

  useEffect(() => {
    const el = inputRef.current;
    const targetDigitCount = nextDigitCursorRef.current;
    if (!el || targetDigitCount === null) return;
    nextDigitCursorRef.current = null;

    let digitsSeen = 0;
    let newPos = el.value.length;
    for (let i = 0; i < el.value.length; i++) {
      if (/\d/.test(el.value[i])) {
        digitsSeen++;
      }
      if (digitsSeen >= targetDigitCount) {
        newPos = i + 1;
        break;
      }
    }
    if (targetDigitCount === 0) newPos = 0;
    try {
      el.setSelectionRange(newPos, newPos);
    } catch {
      // Ignore if input is not focused
    }
  }, [displayValue]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    const caret = e.target.selectionStart ?? raw.length;
    const digitsBeforeCaret = raw.slice(0, caret).replace(/\D/g, '').length;

    const numericValue = parseRupiahInput(raw);
    nextDigitCursorRef.current = digitsBeforeCaret;
    onChange(numericValue);
  };

  return (
    <div
      className={`flex items-center border border-slate-300 rounded-md bg-white focus-within:border-[#0B1F3A] focus-within:ring-1 focus-within:ring-[#0B1F3A]/20 overflow-hidden ${
        disabled ? 'bg-slate-100 opacity-70' : ''
      } ${className}`}
    >
      <span className="px-2.5 py-2 text-slate-500 font-semibold bg-slate-50 border-r border-slate-200 select-none shrink-0">
        Rp
      </span>
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        disabled={disabled}
        required={required}
        value={displayValue}
        onChange={handleChange}
        placeholder={placeholder}
        className={`w-full px-3 py-2 font-mono text-slate-900 bg-transparent focus:outline-none ${inputClassName}`}
      />
      {!disabled && value > 0 && (
        <button
          type="button"
          onClick={() => {
            onChange(0);
            inputRef.current?.focus();
          }}
          title="Kosongkan nominal"
          className="px-2 text-slate-400 hover:text-slate-700 cursor-pointer shrink-0"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}
