// Smart suggestions for the code editors: language-aware snippets (e.g. "sout", "fori", "scanner"), keywords,
// common library functions, and members after a dot (System.out., Math., Arrays., math., std:: ...).
// One switch turns every suggestion pop-up on or off; it is remembered in this browser.
import { useSyncExternalStore } from 'react';
import type { Monaco } from '@monaco-editor/react';
import type { editor, Position } from 'monaco-editor';

// ---------- the on / off switch ----------
const KEY = 'algocoach-smart-suggest';
const read = (): boolean => { try { return localStorage.getItem(KEY) !== 'off'; } catch { return true; } };
let on = read();
const subs = new Set<() => void>();
export const smartSuggestOn = (): boolean => on;
export function setSmartSuggest(v: boolean): void {
  on = v;
  try { localStorage.setItem(KEY, v ? 'on' : 'off'); } catch { /* storage unavailable */ }
  subs.forEach((f) => f());
}
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function useSmartSuggest(): [boolean, (v: boolean) => void] {
  return [useSyncExternalStore(subscribe, smartSuggestOn), setSmartSuggest];
}

// ---------- what to suggest ----------
type Kind = 'snippet' | 'fn' | 'kw' | 'class' | 'field' | 'module' | 'method';
interface Item { label: string; insert?: string; kind: Kind; detail?: string; doc?: string }
interface Pack { top: Item[]; members?: Record<string, Item[]>; anyMember?: Item[]; headers?: string[] }

const S = (label: string, insert: string, detail: string): Item => ({ label, insert, kind: 'snippet', detail });
const many = (kind: Kind, names: string, detail?: string): Item[] => names.trim().split(/\s+/).map((n) => {
  const call = n.endsWith('()');
  const name = call ? n.slice(0, -2) : n;
  return { label: name, insert: call ? `${name}($0)` : name, kind, detail };
});

const JAVA: Pack = {
  top: [
    S('sout', 'System.out.println(${1});', 'Print a line'),
    S('souf', 'System.out.printf("${1:%d}%n", ${2});', 'Formatted print'),
    S('psvm', 'public static void main(String[] args) {\n\t$0\n}', 'main method'),
    S('fori', 'for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t$0\n}', 'Counting for loop'),
    S('forr', 'for (int ${1:i} = ${2:n} - 1; ${1:i} >= 0; ${1:i}--) {\n\t$0\n}', 'Reverse for loop'),
    S('fore', 'for (${1:int} ${2:x} : ${3:arr}) {\n\t$0\n}', 'For-each loop'),
    S('while', 'while (${1:condition}) {\n\t$0\n}', 'While loop'),
    S('ifelse', 'if (${1:condition}) {\n\t$2\n} else {\n\t$0\n}', 'If / else'),
    S('trycatch', 'try {\n\t$1\n} catch (${2:Exception} e) {\n\t$0\n}', 'Try / catch'),
    S('scanner', 'Scanner ${1:sc} = new Scanner(System.in);', 'Read input with Scanner'),
    S('readint', 'int ${1:n} = ${2:sc}.nextInt();', 'Read an int'),
    S('readarr', 'int[] ${1:arr} = new int[${2:n}];\nfor (int i = 0; i < ${2:n}; i++) ${1:arr}[i] = ${3:sc}.nextInt();', 'Read an int array'),
    S('arr', 'int[] ${1:arr} = new int[${2:n}];', 'New int array'),
    S('list', 'List<${1:Integer}> ${2:list} = new ArrayList<>();', 'New ArrayList'),
    S('map', 'Map<${1:String}, ${2:Integer}> ${3:map} = new HashMap<>();', 'New HashMap'),
    S('set', 'Set<${1:Integer}> ${2:set} = new HashSet<>();', 'New HashSet'),
    S('sb', 'StringBuilder ${1:sb} = new StringBuilder();', 'New StringBuilder'),
    S('method', 'static ${1:int} ${2:name}(${3}) {\n\t$0\n}', 'Static method'),
    S('importutil', 'import java.util.*;', 'Import java.util'),
    ...many('class', 'String Integer Long Double Character Boolean Math Arrays Collections List ArrayList LinkedList Map HashMap TreeMap Set HashSet TreeSet Queue Deque ArrayDeque PriorityQueue Stack StringBuilder Scanner System Object'),
    ...many('kw', 'public private protected static final void int long double float char boolean byte short class interface extends implements new return if else for while do switch case default break continue try catch finally throw throws this super null true false import package var'),
  ],
  members: {
    System: [...many('field', 'out in err', 'stream'), ...many('method', 'currentTimeMillis() nanoTime() exit()')],
    out: many('method', 'println() print() printf()'),
    err: many('method', 'println() print()'),
    Math: [...many('method', 'max() min() abs() pow() sqrt() cbrt() floor() ceil() round() random() log() log10() floorDiv() floorMod() hypot()'), ...many('field', 'PI E')],
    Arrays: many('method', 'sort() fill() asList() toString() deepToString() copyOf() copyOfRange() binarySearch() equals() stream()'),
    Collections: many('method', 'sort() reverse() max() min() swap() shuffle() frequency() reverseOrder() unmodifiableList() emptyList()'),
    Integer: [...many('method', 'parseInt() valueOf() toString() toBinaryString() bitCount() compare() sum()'), ...many('field', 'MAX_VALUE MIN_VALUE')],
    Long: [...many('method', 'parseLong() valueOf() toString()'), ...many('field', 'MAX_VALUE MIN_VALUE')],
    Character: many('method', 'isDigit() isLetter() isLetterOrDigit() isUpperCase() isLowerCase() isWhitespace() toUpperCase() toLowerCase() getNumericValue()'),
    String: many('method', 'valueOf() join() format()'),
  },
  anyMember: [
    ...many('method', 'length() charAt() substring() indexOf() lastIndexOf() equals() equalsIgnoreCase() compareTo() isEmpty() toCharArray() split() trim() strip() contains() startsWith() endsWith() replace() toUpperCase() toLowerCase() repeat()', 'String'),
    ...many('method', 'size() add() get() set() remove() clear() contains() indexOf() sort() isEmpty() addAll() subList()', 'List / Set'),
    ...many('method', 'put() get() getOrDefault() containsKey() containsValue() keySet() values() entrySet() putIfAbsent() merge() remove()', 'Map'),
    ...many('method', 'push() pop() peek() poll() offer() addFirst() addLast() pollFirst() pollLast() peekFirst() peekLast()', 'Stack / Queue'),
    ...many('method', 'append() reverse() insert() deleteCharAt() setCharAt() toString()', 'StringBuilder'),
    ...many('method', 'nextInt() nextLong() nextDouble() next() nextLine() hasNext() hasNextInt() close()', 'Scanner'),
    ...many('method', 'getKey() getValue()', 'Map.Entry'),
    { label: 'length', kind: 'field', detail: 'array length' },
  ],
};

const PYTHON: Pack = {
  top: [
    S('def', 'def ${1:name}(${2}):\n\t${0:pass}', 'Function'),
    S('fori', 'for ${1:i} in range(${2:n}):\n\t$0', 'for i in range(n)'),
    S('forin', 'for ${1:x} in ${2:items}:\n\t$0', 'for x in items'),
    S('forenum', 'for ${1:i}, ${2:x} in enumerate(${3:items}):\n\t$0', 'Loop with index'),
    S('while', 'while ${1:condition}:\n\t$0', 'While loop'),
    S('ifelse', 'if ${1:condition}:\n\t$2\nelse:\n\t$0', 'If / else'),
    S('ifmain', 'if __name__ == "__main__":\n\t${0:main()}', 'Main guard'),
    S('class', 'class ${1:Name}:\n\tdef __init__(self${2}):\n\t\t${0:pass}', 'Class'),
    S('tryexcept', 'try:\n\t$1\nexcept ${2:Exception} as e:\n\t$0', 'Try / except'),
    S('readint', '${1:n} = int(input())', 'Read an int'),
    S('readlist', '${1:arr} = list(map(int, input().split()))', 'Read a list of ints'),
    S('readline', '${1:a}, ${2:b} = map(int, input().split())', 'Read two ints'),
    S('lc', '[${1:x} for ${1:x} in ${2:items}]', 'List comprehension'),
    S('printf', 'print(f"${1:{x}}")', 'f-string print'),
    ...many('fn', 'print() input() len() range() int() str() float() list() dict() set() tuple() sorted() sum() min() max() abs() enumerate() zip() map() filter() any() all() reversed() round() isinstance() ord() chr() divmod() pow() bin() hex()', 'built-in'),
    ...many('kw', 'def return if elif else for while in not and or is True False None import from class try except finally with as lambda pass break continue yield global nonlocal raise assert del'),
    ...many('module', 'math collections heapq itertools functools bisect sys string', 'module'),
  ],
  members: {
    math: [...many('fn', 'sqrt() floor() ceil() gcd() lcm() factorial() log() log2() log10() pow() comb() perm() isqrt()'), ...many('field', 'pi e inf')],
    collections: many('class', 'Counter() defaultdict() deque() OrderedDict() namedtuple()'),
    heapq: many('fn', 'heappush() heappop() heapify() heappushpop() nlargest() nsmallest()'),
    itertools: many('fn', 'permutations() combinations() product() accumulate() chain() groupby() count() cycle()'),
    functools: many('fn', 'lru_cache() cache() reduce() cmp_to_key()'),
    bisect: many('fn', 'bisect_left() bisect_right() insort()'),
    sys: [...many('field', 'stdin stdout maxsize argv'), ...many('fn', 'setrecursionlimit() exit()')],
    string: many('field', 'ascii_lowercase ascii_uppercase digits ascii_letters punctuation'),
  },
  anyMember: [
    ...many('method', 'append() extend() pop() insert() remove() sort() reverse() index() count() copy() clear()', 'list'),
    ...many('method', 'split() join() strip() lstrip() rstrip() replace() upper() lower() startswith() endswith() find() isdigit() isalpha() isalnum() format() title() zfill()', 'str'),
    ...many('method', 'keys() values() items() get() setdefault() update() pop()', 'dict'),
    ...many('method', 'add() discard() union() intersection() difference()', 'set'),
    ...many('method', 'appendleft() popleft() most_common()', 'deque / Counter'),
  ],
};

const C_HEADERS = ['stdio.h', 'stdlib.h', 'string.h', 'math.h', 'stdbool.h', 'limits.h', 'ctype.h', 'time.h'];
const C: Pack = {
  top: [
    S('main', 'int main() {\n\t$0\n\treturn 0;\n}', 'main function'),
    S('printf', 'printf("${1:%d}\\n", ${2});', 'Print'),
    S('scanf', 'scanf("${1:%d}", &${2:n});', 'Read a value'),
    S('readarr', 'int ${1:arr}[${2:n}];\nfor (int i = 0; i < ${2:n}; i++) scanf("%d", &${1:arr}[i]);', 'Read an int array'),
    S('fori', 'for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t$0\n}', 'Counting for loop'),
    S('while', 'while (${1:condition}) {\n\t$0\n}', 'While loop'),
    S('ifelse', 'if (${1:condition}) {\n\t$2\n} else {\n\t$0\n}', 'If / else'),
    S('func', '${1:int} ${2:name}(${3}) {\n\t$0\n}', 'Function'),
    S('struct', 'typedef struct {\n\t$0\n} ${1:Name};', 'Struct'),
    S('malloc', '${1:int} *${2:p} = malloc(${3:n} * sizeof(${1:int}));', 'Allocate memory'),
    S('incstdio', '#include <stdio.h>', 'Include stdio.h'),
    ...many('fn', 'printf() scanf() puts() putchar() getchar() fgets() strlen() strcpy() strncpy() strcmp() strcat() strchr() strstr() malloc() calloc() realloc() free() memset() memcpy() abs() sqrt() pow() qsort() atoi() toupper() tolower() isdigit() isalpha()', 'C library'),
    ...many('kw', 'int char float double long short unsigned signed void return if else for while do switch case default break continue struct typedef enum const static sizeof NULL true false bool'),
  ],
  headers: C_HEADERS,
};

const CPP_STD = [
  ...many('field', 'cout cin endl', 'iostream'),
  ...many('class', 'vector string map unordered_map set unordered_set multiset pair queue stack priority_queue deque array bitset'),
  ...many('fn', 'sort() reverse() max() min() swap() abs() accumulate() make_pair() getline() to_string() stoi() stoll() lower_bound() upper_bound() max_element() min_element() fill() count() find() unique() next_permutation() gcd() iota()', 'std'),
];
const CPP: Pack = {
  top: [
    S('main', 'int main() {\n\t$0\n\treturn 0;\n}', 'main function'),
    S('cout', 'cout << ${1} << endl;', 'Print a line'),
    S('cin', 'cin >> ${1:n};', 'Read a value'),
    S('fastio', 'ios::sync_with_stdio(false);\ncin.tie(nullptr);', 'Fast input / output'),
    S('readvec', 'vector<int> ${1:a}(${2:n});\nfor (auto &x : ${1:a}) cin >> x;', 'Read a vector'),
    S('fori', 'for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t$0\n}', 'Counting for loop'),
    S('fore', 'for (auto &${1:x} : ${2:v}) {\n\t$0\n}', 'Range-based for'),
    S('while', 'while (${1:condition}) {\n\t$0\n}', 'While loop'),
    S('ifelse', 'if (${1:condition}) {\n\t$2\n} else {\n\t$0\n}', 'If / else'),
    S('vec', 'vector<${1:int}> ${2:v};', 'New vector'),
    S('umap', 'unordered_map<${1:int}, ${2:int}> ${3:mp};', 'New unordered_map'),
    S('sortall', 'sort(${1:v}.begin(), ${1:v}.end());', 'Sort a whole container'),
    S('func', '${1:int} ${2:name}(${3}) {\n\t$0\n}', 'Function'),
    S('incbits', '#include <bits/stdc++.h>', 'Include everything'),
    ...CPP_STD,
    ...many('kw', 'int char float double long short unsigned bool void auto const static return if else for while do switch case default break continue struct class public private new delete nullptr true false using namespace std template typename'),
  ],
  members: { std: CPP_STD },
  anyMember: [
    ...many('method', 'push_back() emplace_back() pop_back() size() empty() begin() end() rbegin() rend() front() back() insert() erase() find() count() clear() resize() assign() at()', 'container'),
    ...many('method', 'push() pop() top()', 'stack / queue'),
    ...many('field', 'first second', 'pair'),
    ...many('method', 'substr() length() append() c_str() find() replace()', 'string'),
  ],
  headers: ['iostream', 'vector', 'string', 'algorithm', 'map', 'unordered_map', 'set', 'unordered_set', 'queue', 'stack', 'deque', 'numeric', 'cmath', 'climits', 'bits/stdc++.h', ...C_HEADERS.map((h) => 'c' + h.replace('.h', ''))],
};

// JavaScript already gets full IntelliSense from the editor itself; these add a few handy snippets on top.
const JS: Pack = {
  top: [
    S('log', 'console.log(${1});', 'console.log'),
    S('fori', 'for (let ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t$0\n}', 'Counting for loop'),
    S('forof', 'for (const ${1:x} of ${2:items}) {\n\t$0\n}', 'for...of loop'),
    S('fn', 'function ${1:name}(${2}) {\n\t$0\n}', 'Function'),
    S('arrow', 'const ${1:name} = (${2}) => {\n\t$0\n};', 'Arrow function'),
    S('readline', 'const ${1:line} = input();', 'Read a line from Input'),
    S('readnums', 'const ${1:nums} = input().split(" ").map(Number);', 'Read numbers from a line'),
  ],
};

const PACKS: Record<string, Pack> = { java: JAVA, python: PYTHON, c: C, cpp: CPP, javascript: JS };

// ---------- registering with the editor (once per page) ----------
let registered = false;
export function registerSmartSuggestions(monaco: Monaco): void {
  if (registered) return;
  registered = true;
  const K = monaco.languages.CompletionItemKind;
  const kindOf: Record<Kind, number> = { snippet: K.Snippet, fn: K.Function, kw: K.Keyword, class: K.Class, field: K.Field, module: K.Module, method: K.Method };
  const order: Record<Kind, string> = { method: '0', field: '0', snippet: '1', fn: '2', class: '3', module: '3', kw: '4' };

  for (const [language, pack] of Object.entries(PACKS)) {
    monaco.languages.registerCompletionItemProvider(language, {
      triggerCharacters: ['.', ':', '<'],
      provideCompletionItems(model: editor.ITextModel, position: Position) {
        if (!on) return { suggestions: [] };
        const before = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
        // Not inside a string or a line comment.
        if (((before.match(/"/g)?.length ?? 0) % 2 === 1) || ((before.match(/'/g)?.length ?? 0) % 2 === 1 && language === 'python')) return { suggestions: [] };
        if (/\/\//.test(before) || (language === 'python' && /#/.test(before))) return { suggestions: [] };
        const word = model.getWordUntilPosition(position);
        const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
        const make = (items: Item[]) => items.map((it, i) => ({
          label: it.label, kind: kindOf[it.kind], detail: it.detail, documentation: it.doc, range,
          insertText: it.insert ?? it.label, sortText: order[it.kind] + String(i).padStart(3, '0'), // keep the listed order (sout before souf)
          insertTextRules: it.kind === 'snippet' || (it.insert ?? '').includes('$') ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
        }));

        // #include <...>
        const inc = /^\s*#\s*include\s*<([\w./+]*)$/.exec(before);
        if (inc) {
          const r = { ...range, startColumn: position.column - inc[1].length };
          return { suggestions: (pack.headers ?? []).map((h) => ({ label: h, kind: K.File, insertText: `${h}>`, range: r, sortText: h })) };
        }
        if (/^\s*#\s*include\s*$/.test(before)) return { suggestions: (pack.headers ?? []).map((h) => ({ label: `<${h}>`, kind: K.File, insertText: `<${h}>`, range, sortText: h })) };

        // After "name." or "std::"
        const dot = /([A-Za-z_]\w*)\s*(\.|::)\s*\w*$/.exec(before);
        if (dot) {
          const own = pack.members?.[dot[1]];
          if (own) return { suggestions: make(own) };
          if (dot[2] === '::') return { suggestions: [] };
          return { suggestions: make(pack.anyMember ?? []) };
        }
        if (/[)\]]\s*\.\s*\w*$/.test(before)) return { suggestions: make(pack.anyMember ?? []) }; // e.g. s.trim().  or  a[i].
        return { suggestions: make(pack.top) };
      },
    });
  }
}
