import React, { useState } from 'react';
import { Calculator, Delete, X } from 'lucide-react';

interface ScientificCalculatorProps {
  title: string;
  onClose: () => void;
}

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0 || n > 170) return Number.NaN;
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

function evaluateMathExpression(expr: string, degMode: boolean): number {
  const sanitized = expr
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/−/g, '-')
    .replace(/π/g, `(${Math.PI})`)
    .replace(/\be\b/g, `(${Math.E})`)
    .replace(/\^/g, '**')
    .trim();

  if (!sanitized) return 0;

  // Tokenize numbers, identifiers, operators, parens
  const tokens: string[] = [];
  let i = 0;
  while (i < sanitized.length) {
    const ch = sanitized[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let num = '';
      while (i < sanitized.length && /[0-9.eE]/.test(sanitized[i])) {
        if ((sanitized[i] === 'e' || sanitized[i] === 'E') && (sanitized[i + 1] === '+' || sanitized[i + 1] === '-')) {
          num += sanitized[i] + sanitized[i + 1];
          i += 2;
          continue;
        }
        num += sanitized[i++];
      }
      tokens.push(num);
      continue;
    }
    if (/[a-zA-Z√]/.test(ch)) {
      let id = '';
      while (i < sanitized.length && /[a-zA-Z√]/.test(sanitized[i])) {
        id += sanitized[i++];
      }
      tokens.push(id);
      continue;
    }
    if (ch === '*' && sanitized[i + 1] === '*') {
      tokens.push('^');
      i += 2;
      continue;
    }
    if ('+-*/()!%'.includes(ch)) {
      tokens.push(ch);
      i++;
      continue;
    }
    throw new Error('Invalid character');
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const consume = () => tokens[pos++];

  const parseExpression = (): number => {
    let left = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parsePower();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = consume();
      const right = parsePower();
      if (op === '*') left *= right;
      else if (op === '/') left /= right;
      else left %= right;
    }
    return left;
  };

  const parsePower = (): number => {
    const base = parseUnary();
    if (peek() === '^') {
      consume();
      const exp = parsePower();
      return Math.pow(base, exp);
    }
    return base;
  };

  const parseUnary = (): number => {
    if (peek() === '-') {
      consume();
      return -parseUnary();
    }
    if (peek() === '+') {
      consume();
      return parseUnary();
    }
    return parsePostfix();
  };

  const parsePostfix = (): number => {
    let val = parsePrimary();
    while (peek() === '!') {
      consume();
      val = factorial(val);
    }
    return val;
  };

  const parsePrimary = (): number => {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end');
    if (tok === '(') {
      consume();
      const val = parseExpression();
      if (peek() === ')') consume();
      return val;
    }
    if (/^[0-9.]/.test(tok)) {
      consume();
      const num = Number(tok);
      if (Number.isNaN(num)) throw new Error('Bad number');
      return num;
    }
    if (/^[a-zA-Z√]+$/.test(tok)) {
      const fn = consume().toLowerCase();
      let arg: number;
      if (peek() === '(') {
        consume();
        arg = parseExpression();
        if (peek() === ')') consume();
      } else {
        arg = parseUnary();
      }
      const rad = degMode ? (arg * Math.PI) / 180 : arg;
      switch (fn) {
        case 'sin':
          return Math.abs(Math.sin(rad)) < 1e-12 ? 0 : Math.sin(rad);
        case 'cos':
          return Math.abs(Math.cos(rad)) < 1e-12 ? 0 : Math.cos(rad);
        case 'tan':
          return Math.tan(rad);
        case 'sqrt':
        case '√':
          return Math.sqrt(arg);
        case 'log':
          return Math.log10(arg);
        case 'ln':
          return Math.log(arg);
        case 'abs':
          return Math.abs(arg);
        default:
          throw new Error('Unknown fn');
      }
    }
    throw new Error('Unexpected token');
  };

  const result = parseExpression();
  if (pos < tokens.length) throw new Error('Trailing tokens');
  if (!Number.isFinite(result)) throw new Error('Math error');
  return Number(result.toPrecision(12));
}

export const ScientificCalculator: React.FC<ScientificCalculatorProps> = ({
  title,
  onClose,
}) => {
  const [expr, setExpr] = useState('');
  const [result, setResult] = useState<string>('0');
  const [degMode, setDegMode] = useState(true);
  const [history, setHistory] = useState<string[]>([]);

  const append = (token: string) => {
    setExpr((prev) => prev + token);
  };

  const clearAll = () => {
    setExpr('');
    setResult('0');
  };

  const backspace = () => {
    setExpr((prev) => prev.slice(0, -1));
  };

  const compute = () => {
    if (!expr.trim()) return;
    try {
      const val = evaluateMathExpression(expr, degMode);
      const formatted = String(val);
      setResult(formatted);
      setHistory((prev) => [`${expr} = ${formatted}`, ...prev].slice(0, 4));
      setExpr(formatted);
    } catch {
      setResult('Error');
    }
  };

  const buttons: Array<{ label: string; action: () => void; variant?: 'op' | 'eq' | 'fn' }> = [
    { label: 'sin', action: () => append('sin('), variant: 'fn' },
    { label: 'cos', action: () => append('cos('), variant: 'fn' },
    { label: 'tan', action: () => append('tan('), variant: 'fn' },
    { label: '√', action: () => append('sqrt('), variant: 'fn' },
    { label: 'log', action: () => append('log('), variant: 'fn' },
    { label: 'ln', action: () => append('ln('), variant: 'fn' },
    { label: 'x²', action: () => append('^2'), variant: 'fn' },
    { label: '^', action: () => append('^'), variant: 'fn' },
    { label: '(', action: () => append('('), variant: 'fn' },
    { label: ')', action: () => append(')'), variant: 'fn' },
    { label: 'π', action: () => append('π'), variant: 'fn' },
    { label: '÷', action: () => append('÷'), variant: 'op' },
    { label: '7', action: () => append('7') },
    { label: '8', action: () => append('8') },
    { label: '9', action: () => append('9') },
    { label: '×', action: () => append('×'), variant: 'op' },
    { label: '4', action: () => append('4') },
    { label: '5', action: () => append('5') },
    { label: '6', action: () => append('6') },
    { label: '−', action: () => append('-'), variant: 'op' },
    { label: '1', action: () => append('1') },
    { label: '2', action: () => append('2') },
    { label: '3', action: () => append('3') },
    { label: '+', action: () => append('+'), variant: 'op' },
    { label: 'e', action: () => append('e'), variant: 'fn' },
    { label: '0', action: () => append('0') },
    { label: '.', action: () => append('.') },
    { label: '=', action: compute, variant: 'eq' },
  ];

  return (
    <div
      dir="ltr"
      className="fixed bottom-4 end-4 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-xl border border-slate-300 bg-white shadow-xl overflow-hidden"
    >
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-900 px-3.5 py-2.5 text-white">
        <div className="flex items-center gap-2 text-xs font-semibold">
          <Calculator className="h-4 w-4 text-blue-400" />
          <span>{title}</span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setDegMode((d) => !d)}
            className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] font-bold text-blue-300 hover:bg-slate-700"
          >
            {degMode ? 'DEG' : 'RAD'}
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="bg-slate-50 px-3.5 py-2.5 border-b border-slate-200">
        {history.length > 0 && (
          <div className="mb-1.5 max-h-12 overflow-y-auto text-end font-mono text-[10px] text-slate-400 space-y-0.5">
            {history.map((h, i) => (
              <div key={i} className="truncate">
                {h}
              </div>
            ))}
          </div>
        )}
        <input
          type="text"
          value={expr}
          onChange={(e) => setExpr(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              compute();
            }
          }}
          placeholder="0"
          className="w-full bg-transparent text-end font-mono text-xs text-slate-600 focus:outline-none"
        />
        <div className="mt-0.5 text-end font-mono text-xl font-bold text-slate-900 tabular-nums truncate">
          {result}
        </div>
      </div>

      <div className="p-2.5 space-y-1.5">
        <div className="grid grid-cols-4 gap-1.5">
          <button
            type="button"
            onClick={clearAll}
            className="col-span-2 rounded-lg border border-red-200 bg-red-50 py-1.5 font-mono text-xs font-semibold text-red-700 hover:bg-red-100"
          >
            AC
          </button>
          <button
            type="button"
            onClick={backspace}
            className="col-span-2 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-slate-100 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-200"
          >
            <Delete className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-4 gap-1.5">
          {buttons.map((b) => (
            <button
              key={b.label}
              type="button"
              onClick={b.action}
              className={`rounded-lg border py-2 font-mono text-xs font-semibold transition-colors ${
                b.variant === 'eq'
                  ? 'border-blue-700 bg-blue-700 text-white hover:bg-blue-800'
                  : b.variant === 'op'
                    ? 'border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100'
                    : b.variant === 'fn'
                      ? 'border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                      : 'border-slate-200 bg-white text-slate-900 hover:bg-slate-50'
              }`}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
