import type { RunResult } from '../types/run';

// Works offline: what kind of error this is, where it happened, and the idea behind it. The AI coach adds the personal
// explanation and hints on top; this part never needs a key.
export interface ErrorInfo { kind: 'Syntax error' | 'Compile error' | 'Runtime error' | 'Time limit' | 'Crash'; name: string; line?: number; file?: string; concept?: string }

const SYNTAX = /expected|unexpected|syntax|illegal start|unclosed|reached end of file|missing terminating|unterminated|IndentationError|TabError|invalid syntax|not a statement|class, interface, enum, or record expected|stray '/i;
const CONCEPTS: [RegExp, string][] = [
  [/ArrayIndexOutOfBounds|IndexError: list index|index out of range|StringIndexOutOfBounds/i, 'Indexes start at 0, so the last valid index is length − 1. Check loop bounds like i <= n (should usually be i < n).'],
  [/NullPointerException|null is not an object|Cannot read propert(y|ies) of (null|undefined)|NoneType/i, 'A variable holds "nothing" (null / None / undefined) and the code tried to use it. Make sure it is given a value before use.'],
  [/ArithmeticException: \/ by zero|ZeroDivisionError|SIGFPE|dividing.*by zero/i, 'Integer division by zero is not allowed. Check the divisor before dividing.'],
  [/segmentation fault|SIGSEGV/i, 'A segmentation fault means the program read or wrote memory it does not own: an array index out of range, a NULL or uninitialised pointer, or very deep recursion.'],
  [/StackOverflowError|RecursionError|maximum recursion depth/i, 'The function calls itself too many times. Every recursive function needs a base case that is always reached.'],
  [/NoSuchElementException|InputMismatchException|EOFError|ValueError: invalid literal/i, 'The program read input that was missing or in the wrong format. Check the Input tab matches what the code reads.'],
  [/NumberFormatException/i, 'Text that is not a number was converted to a number. Check the input format.'],
  [/cannot find symbol|NameError|is not defined|was not declared in this scope|undeclared identifier|use of undeclared/i, 'A name is used that the compiler does not know: a typo, a missing declaration, or a missing import / #include.'],
  [/incompatible types|cannot be converted|TypeError|invalid conversion|cannot convert/i, 'A value of one type is used where another type is needed. Check variable types and what functions return.'],
  [/missing return statement|control reaches end of non-void/i, 'A function promises to return a value, but some path ends without a return.'],
  [/might not have been initialized|uninitialized/i, 'A variable is read before it was given a value.'],
  [/undefined reference|ld: symbol|Undefined symbols/i, 'The linker cannot find a function: it was declared but never defined, or a source file was not compiled.'],
  [/ClassCastException/i, 'An object was cast to a type it is not.'],
  [/ConcurrentModificationException/i, 'A collection was changed while looping over it with for-each. Use an iterator\'s remove() or a copy.'],
  [/KeyError/i, 'A dictionary was asked for a key it does not have. Use .get(key) or check "key in d" first.'],
  [/AttributeError/i, 'The object has no attribute or method with that name (often a typo, or the value is a different type than expected).'],
  [/out of memory|OutOfMemoryError|MemoryError|was stopped \(probably out of memory\)/i, 'The program used too much memory, often from a loop that keeps adding to a list, or recursion that never ends.'],
  [/';' expected|expected ';'/i, 'Each statement must end with a semicolon in Java, C and C++.'],
];

const exceptionName = (text: string): string => {
  const java = /Exception in thread "[^"]+" ([\w.$]+(?:Exception|Error))/.exec(text); if (java) return java[1].replace(/^java\.(lang|util)\./, '');
  const py = /^(\w+(?:Error|Exception|Interrupt|Exit))\b/m.exec(text.trim().split('\n').pop() ?? ''); if (py) return py[1];
  const js = /^(?:Uncaught )?(\w*Error)\b/m.exec(text); if (js) return js[1];
  const crash = /Program crashed: ([^.(]+)/.exec(text); if (crash) return crash[1].trim().replace(/^./, (c) => c.toUpperCase());
  return '';
};
// Java stack traces: the first frame that points into one of your own files.
const javaLine = (text: string): { file: string; line: number } | null => {
  const re = /at [\w.$<>]+\((\w+\.java):(\d+)\)/g; const m = re.exec(text);
  return m ? { file: m[1], line: Number(m[2]) } : null;
};

export function classifyError(r: RunResult): ErrorInfo | null {
  const text = `${r.stderr ?? ''}\n${r.message ?? ''}`;
  const concept = CONCEPTS.find(([re]) => re.test(text))?.[1];
  const first = r.errors?.[0];
  if (r.status === 'compile_error') {
    const msg = first?.message ?? text;
    return { kind: SYNTAX.test(msg) || /SyntaxError|IndentationError|TabError/.test(text) ? 'Syntax error' : 'Compile error', name: (first?.message ?? '').slice(0, 120), line: first?.line, file: first?.file, concept };
  }
  if (r.status === 'timeout') return { kind: 'Time limit', name: 'The program did not finish in time', concept: 'Usually an infinite loop (a loop whose condition never becomes false), a program waiting for input that is not in the Input tab, or an algorithm that is too slow for the input size.' };
  if (r.status === 'runtime_error') {
    const name = exceptionName(text);
    const loc = first ? { file: first.file, line: first.line } : javaLine(text);
    return { kind: /crashed/i.test(text) ? 'Crash' : 'Runtime error', name: name || (r.exitCode ? `Exit code ${r.exitCode}` : 'The program stopped with an error'), line: loc?.line, file: loc?.file ?? undefined, concept };
  }
  return null;
}
