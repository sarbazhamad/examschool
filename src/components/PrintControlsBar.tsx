import React from 'react';
import { Printer } from 'lucide-react';
import { TranslationDict } from '../i18n/translations';
import { PaperSize, PrintOrientation, PrintSettings } from '../types/schema';

interface PrintControlsBarProps {
  t: TranslationDict;
  settings: PrintSettings;
  onChange: (next: PrintSettings) => void;
  onPrint?: () => void;
}

export const PrintControlsBar: React.FC<PrintControlsBarProps> = ({
  t,
  settings,
  onChange,
  onPrint = () => window.print(),
}) => {
  return (
    <div className="no-print inline-flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs">
      <div className="flex items-center gap-1">
        {(['A3', 'A4', 'A5'] as PaperSize[]).map((size) => (
          <button
            key={size}
            type="button"
            onClick={() => onChange({ ...settings, paperSize: size })}
            className={`rounded px-2 py-1 font-mono text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
              settings.paperSize === size
                ? 'bg-slate-900 text-white'
                : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
            }`}
          >
            {size}
          </button>
        ))}
      </div>

      <span className="text-slate-300" aria-hidden="true">
        |
      </span>

      <div className="flex items-center gap-1">
        {(['portrait', 'landscape'] as PrintOrientation[]).map((ori) => (
          <button
            key={ori}
            type="button"
            onClick={() => onChange({ ...settings, orientation: ori })}
            className={`rounded px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
              settings.orientation === ori
                ? 'bg-blue-700 text-white'
                : 'bg-white text-slate-600 hover:text-slate-900 border border-slate-200'
            }`}
          >
            {t.print[ori]}
          </button>
        ))}
      </div>

      <button
        type="button"
        onClick={onPrint}
        className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
      >
        <Printer className="h-3.5 w-3.5" />
        <span>{t.print.printBtn}</span>
      </button>
    </div>
  );
};
