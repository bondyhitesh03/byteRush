// Algorithm visualiser: each algorithm produces a list of frames (what the data looks like after each step) and comes with
// real source code in Python, Java and C. Lines marked "@label" in the code are highlighted when a frame has that label.
// Works fully offline; nothing here is AI.

export type Mark = 'cmp' | 'swap' | 'done' | 'found' | 'mid' | 'off' | 'pivot' | 'active';
export interface TreeNode { v: number; x: number; y: number; parent?: number }
export interface Frame {
  label: string; note: string;
  array?: number[]; marks?: Record<number, Mark>; ptrs?: Record<string, number>;
  list?: { items: (number | string)[]; kind: 'stack' | 'queue' | 'linked'; marks?: Record<number, Mark> };
  tree?: { nodes: TreeNode[]; marks?: Record<number, Mark>; out?: number[] };
  graph?: { visited: number[]; current?: number; frontier: number[]; order: number[]; edge?: [number, number] };
  calls?: { stack: string[]; done: string[] };
  board?: { n: number; queens: number[]; try?: [number, number]; bad?: boolean };
}
export type CodeLang = 'python' | 'java' | 'c';
export interface Algo { id: string; name: string; group: string; input: 'array' | 'sorted' | 'none' | 'tree' | 'number'; desc: string; complexity: string; gen: (a: number[], target: number) => Frame[]; code: Record<CodeLang, string> }

// Strips the "@label" markers from code and remembers which line each label is on.
export function parseCode(src: string): { text: string; lines: Record<string, number> } {
  const lines: Record<string, number> = {};
  const text = src.split('\n').map((l, i) => {
    const m = /\s*(#|\/\/)\s*@(\w+)\s*$/.exec(l);
    if (m) { lines[m[2]] = i + 1; return l.slice(0, m.index); }
    return l;
  }).join('\n');
  return { text, lines };
}

// ---------------- sorting ----------------
function bubble(a0: number[]): Frame[] {
  const a = [...a0]; const f: Frame[] = []; const n = a.length; const done: Record<number, Mark> = {};
  f.push({ label: 'start', note: 'Bubble sort: walk through the list and swap neighbours that are in the wrong order. The largest value "bubbles" to the end each pass.', array: [...a] });
  for (let i = 0; i < n - 1; i++) {
    let swapped = false;
    for (let j = 0; j < n - 1 - i; j++) {
      f.push({ label: 'cmp', note: `Compare a[${j}] = ${a[j]} and a[${j + 1}] = ${a[j + 1]}.`, array: [...a], marks: { ...done, [j]: 'cmp', [j + 1]: 'cmp' }, ptrs: { j } });
      if (a[j] > a[j + 1]) { [a[j], a[j + 1]] = [a[j + 1], a[j]]; swapped = true; f.push({ label: 'swap', note: `${a[j + 1]} > ${a[j]}, so swap them.`, array: [...a], marks: { ...done, [j]: 'swap', [j + 1]: 'swap' }, ptrs: { j } }); }
    }
    done[n - 1 - i] = 'done';
    f.push({ label: 'pass', note: `Pass ${i + 1} done: ${a[n - 1 - i]} is in its final place.`, array: [...a], marks: { ...done } });
    if (!swapped) { f.push({ label: 'early', note: 'No swaps in this pass, so the list is already sorted.', array: [...a], marks: Object.fromEntries(a.map((_, k) => [k, 'done'])) }); return f; }
  }
  f.push({ label: 'end', note: 'Sorted!', array: [...a], marks: Object.fromEntries(a.map((_, k) => [k, 'done'])) });
  return f;
}
function selection(a0: number[]): Frame[] {
  const a = [...a0]; const f: Frame[] = []; const n = a.length; const done: Record<number, Mark> = {};
  f.push({ label: 'start', note: 'Selection sort: find the smallest value in the unsorted part and put it at the front.', array: [...a] });
  for (let i = 0; i < n - 1; i++) {
    let m = i;
    f.push({ label: 'min', note: `Assume a[${i}] = ${a[i]} is the smallest so far.`, array: [...a], marks: { ...done, [i]: 'mid' }, ptrs: { i, min: m } });
    for (let j = i + 1; j < n; j++) {
      f.push({ label: 'cmp', note: `Is a[${j}] = ${a[j]} smaller than the minimum ${a[m]}?`, array: [...a], marks: { ...done, [m]: 'mid', [j]: 'cmp' }, ptrs: { i, j, min: m } });
      if (a[j] < a[m]) { m = j; f.push({ label: 'newmin', note: `Yes: the new minimum is ${a[m]}.`, array: [...a], marks: { ...done, [m]: 'mid' }, ptrs: { i, j, min: m } }); }
    }
    if (m !== i) { [a[i], a[m]] = [a[m], a[i]]; f.push({ label: 'swap', note: `Swap it into position ${i}.`, array: [...a], marks: { ...done, [i]: 'swap', [m]: 'swap' } }); }
    done[i] = 'done';
  }
  f.push({ label: 'end', note: 'Sorted!', array: [...a], marks: Object.fromEntries(a.map((_, k) => [k, 'done'])) });
  return f;
}
function insertion(a0: number[]): Frame[] {
  const a = [...a0]; const f: Frame[] = [];
  f.push({ label: 'start', note: 'Insertion sort: take the next value and slide it left until it sits in the right place among the sorted values.', array: [...a], marks: { 0: 'done' } });
  for (let i = 1; i < a.length; i++) {
    const key = a[i]; let j = i - 1;
    f.push({ label: 'key', note: `Take key = ${key}.`, array: [...a], marks: { [i]: 'active' }, ptrs: { i } });
    while (j >= 0 && a[j] > key) {
      f.push({ label: 'cmp', note: `${a[j]} > ${key}: shift ${a[j]} one place right.`, array: [...a], marks: { [j]: 'cmp', [j + 1]: 'active' }, ptrs: { j } });
      a[j + 1] = a[j]; j--;
      f.push({ label: 'shift', note: 'Shifted.', array: [...a], marks: { [j + 1]: 'swap', [j + 2]: 'swap' }, ptrs: { j: Math.max(j, 0) } });
    }
    a[j + 1] = key;
    f.push({ label: 'place', note: `Place ${key} at index ${j + 1}.`, array: [...a], marks: Object.fromEntries([...Array(i + 1).keys()].map((k) => [k, k === j + 1 ? 'found' : 'done'])) });
  }
  f.push({ label: 'end', note: 'Sorted!', array: [...a], marks: Object.fromEntries(a.map((_, k) => [k, 'done'])) });
  return f;
}
function mergeSort(a0: number[]): Frame[] {
  const a = [...a0]; const f: Frame[] = [];
  f.push({ label: 'start', note: 'Merge sort: split the list in halves until each part has one value, then merge the sorted parts back together.', array: [...a] });
  const range = (l: number, r: number, m: Mark) => Object.fromEntries(a.map((_, k) => [k, k >= l && k <= r ? m : 'off']));
  const sort = (l: number, r: number) => {
    if (l >= r) return;
    const mid = (l + r) >> 1;
    f.push({ label: 'split', note: `Split [${l}..${r}] into [${l}..${mid}] and [${mid + 1}..${r}].`, array: [...a], marks: range(l, r, 'active'), ptrs: { l, mid, r } });
    sort(l, mid); sort(mid + 1, r);
    const left = a.slice(l, mid + 1); const right = a.slice(mid + 1, r + 1); let i = 0; let j = 0; let k = l;
    while (i < left.length && j < right.length) {
      f.push({ label: 'cmp', note: `Merge: compare ${left[i]} and ${right[j]}; take the smaller.`, array: [...a], marks: { ...range(l, r, 'active'), [k]: 'cmp' }, ptrs: { k } });
      a[k++] = left[i] <= right[j] ? left[i++] : right[j++];
    }
    while (i < left.length) a[k++] = left[i++];
    while (j < right.length) a[k++] = right[j++];
    f.push({ label: 'merged', note: `[${l}..${r}] is now sorted: ${a.slice(l, r + 1).join(', ')}.`, array: [...a], marks: range(l, r, 'done') });
  };
  sort(0, a.length - 1);
  f.push({ label: 'end', note: 'Sorted!', array: [...a], marks: Object.fromEntries(a.map((_, k) => [k, 'done'])) });
  return f;
}
function quick(a0: number[]): Frame[] {
  const a = [...a0]; const f: Frame[] = []; const fixed: Record<number, Mark> = {};
  f.push({ label: 'start', note: 'Quick sort: pick a pivot (here the last value), move smaller values to its left and larger to its right, then sort both sides.', array: [...a] });
  const part = (lo: number, hi: number) => {
    if (lo > hi) return;
    if (lo === hi) { fixed[lo] = 'done'; return; }
    const p = a[hi]; let i = lo;
    f.push({ label: 'pivot', note: `Pivot = ${p}.`, array: [...a], marks: { ...fixed, [hi]: 'pivot' }, ptrs: { lo, hi } });
    for (let j = lo; j < hi; j++) {
      f.push({ label: 'cmp', note: `Is ${a[j]} < ${p}?`, array: [...a], marks: { ...fixed, [hi]: 'pivot', [j]: 'cmp', [i]: 'active' }, ptrs: { i, j } });
      if (a[j] < p) { [a[i], a[j]] = [a[j], a[i]]; f.push({ label: 'swap', note: `Yes: swap it into the "smaller" part (index ${i}).`, array: [...a], marks: { ...fixed, [hi]: 'pivot', [i]: 'swap', [j]: 'swap' }, ptrs: { i, j } }); i++; }
    }
    [a[i], a[hi]] = [a[hi], a[i]]; fixed[i] = 'done';
    f.push({ label: 'place', note: `Put the pivot ${p} at index ${i}: everything left is smaller, everything right is larger.`, array: [...a], marks: { ...fixed } });
    part(lo, i - 1); part(i + 1, hi);
  };
  part(0, a.length - 1);
  f.push({ label: 'end', note: 'Sorted!', array: [...a], marks: Object.fromEntries(a.map((_, k) => [k, 'done'])) });
  return f;
}

// ---------------- searching ----------------
function linear(a: number[], t: number): Frame[] {
  const f: Frame[] = [{ label: 'start', note: `Linear search for ${t}: check every value from left to right.`, array: [...a] }];
  for (let i = 0; i < a.length; i++) {
    f.push({ label: 'cmp', note: `Is a[${i}] = ${a[i]} equal to ${t}?`, array: [...a], marks: { [i]: 'cmp' }, ptrs: { i } });
    if (a[i] === t) { f.push({ label: 'found', note: `Found ${t} at index ${i}.`, array: [...a], marks: { [i]: 'found' }, ptrs: { i } }); return f; }
  }
  f.push({ label: 'none', note: `${t} is not in the list: return -1.`, array: [...a], marks: Object.fromEntries(a.map((_, k) => [k, 'off'])) });
  return f;
}
function binary(a0: number[], t: number): Frame[] {
  const a = [...a0].sort((x, y) => x - y);
  const f: Frame[] = [{ label: 'start', note: `Binary search for ${t} in a sorted list: look at the middle and throw away the half that cannot contain it.`, array: [...a] }];
  let lo = 0; let hi = a.length - 1;
  const marks = (m: number) => Object.fromEntries(a.map((_, k) => [k, k < lo || k > hi ? 'off' : k === m ? 'mid' : 'active'])) as Record<number, Mark>;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    f.push({ label: 'mid', note: `Middle of [${lo}..${hi}] is index ${mid} (value ${a[mid]}).`, array: [...a], marks: marks(mid), ptrs: { lo, mid, hi } });
    if (a[mid] === t) { f.push({ label: 'found', note: `a[${mid}] = ${t}: found!`, array: [...a], marks: { [mid]: 'found' }, ptrs: { mid } }); return f; }
    if (a[mid] < t) { lo = mid + 1; f.push({ label: 'right', note: `${a[mid]} < ${t}: search the right half.`, array: [...a], marks: marks(-1), ptrs: { lo, hi } }); }
    else { hi = mid - 1; f.push({ label: 'left', note: `${a[mid]} > ${t}: search the left half.`, array: [...a], marks: marks(-1), ptrs: { lo, hi } }); }
  }
  f.push({ label: 'none', note: `The range is empty: ${t} is not there.`, array: [...a], marks: Object.fromEntries(a.map((_, k) => [k, 'off'])) });
  return f;
}

// ---------------- stack, queue, linked list ----------------
function stack(a: number[]): Frame[] {
  const s: number[] = []; const f: Frame[] = [{ label: 'start', note: 'A stack is Last In, First Out: you only push and pop at the top.', list: { items: [], kind: 'stack' } }];
  for (const x of a) { s.push(x); f.push({ label: 'push', note: `push(${x}): it goes on top.`, list: { items: [...s], kind: 'stack', marks: { [s.length - 1]: 'active' } } }); }
  f.push({ label: 'peek', note: `peek() looks at the top without removing it: ${s[s.length - 1]}.`, list: { items: [...s], kind: 'stack', marks: { [s.length - 1]: 'mid' } } });
  while (s.length) { const x = s.pop(); f.push({ label: 'pop', note: `pop() removes the top: ${x}. The last value pushed comes out first.`, list: { items: [...s], kind: 'stack' } }); }
  f.push({ label: 'empty', note: 'The stack is empty: popping now would be an error (check isEmpty first).', list: { items: [], kind: 'stack' } });
  return f;
}
function queue(a: number[]): Frame[] {
  const q: number[] = []; const f: Frame[] = [{ label: 'start', note: 'A queue is First In, First Out: add at the back, remove from the front.', list: { items: [], kind: 'queue' } }];
  for (const x of a) { q.push(x); f.push({ label: 'enqueue', note: `enqueue(${x}): it joins the back.`, list: { items: [...q], kind: 'queue', marks: { [q.length - 1]: 'active' } } }); }
  while (q.length) { const x = q.shift(); f.push({ label: 'dequeue', note: `dequeue() removes the front: ${x}. The first value added leaves first.`, list: { items: [...q], kind: 'queue', marks: { 0: 'mid' } } }); }
  f.push({ label: 'empty', note: 'The queue is empty.', list: { items: [], kind: 'queue' } });
  return f;
}
function linked(a: number[]): Frame[] {
  const l: number[] = []; const f: Frame[] = [{ label: 'start', note: 'A linked list: each node holds a value and a pointer to the next node. head points at the first one.', list: { items: [], kind: 'linked' } }];
  for (const x of a) { l.push(x); f.push({ label: 'append', note: `Append ${x}: walk to the last node and point its next at a new node.`, list: { items: [...l], kind: 'linked', marks: { [l.length - 1]: 'active' } } }); }
  if (l.length > 2) { const x = l.splice(1, 1)[0]; f.push({ label: 'delete', note: `Delete ${x}: make the node before it point past it. No shifting needed.`, list: { items: [...l], kind: 'linked', marks: { 0: 'mid' } } }); }
  const r: number[] = [];
  for (let i = 0; i < l.length; i++) { r.unshift(l[i]); f.push({ label: 'reverse', note: `Reverse: move node ${l[i]} to the front by flipping its next pointer (prev / curr / next).`, list: { items: [...r, ...l.slice(i + 1)], kind: 'linked', marks: { 0: 'swap' } } }); }
  f.push({ label: 'end', note: 'Reversed: head now points at what was the last node.', list: { items: [...r], kind: 'linked', marks: Object.fromEntries(r.map((_, k) => [k, 'done'])) } });
  return f;
}

// ---------------- binary search tree ----------------
function bst(a: number[]): Frame[] {
  const nodes: { v: number; l?: number; r?: number; parent?: number; depth: number }[] = [];
  const f: Frame[] = [];
  const snap = (marks: Record<number, Mark> = {}, out?: number[]): Frame['tree'] => {
    const order: number[] = []; const walk = (i?: number) => { if (i === undefined) return; walk(nodes[i].l); order.push(i); walk(nodes[i].r); }; walk(nodes.length ? 0 : undefined);
    const xs = new Map(order.map((idx, k) => [idx, k]));
    return { nodes: nodes.map((n, i) => ({ v: n.v, x: xs.get(i) ?? 0, y: n.depth, parent: n.parent })), marks, out };
  };
  f.push({ label: 'start', note: 'Binary search tree: smaller values go left, larger go right. Insert the values one by one.', tree: snap() });
  for (const v of a) {
    if (!nodes.length) { nodes.push({ v, depth: 0 }); f.push({ label: 'root', note: `${v} becomes the root.`, tree: snap({ 0: 'found' }) }); continue; }
    let i = 0;
    for (;;) {
      f.push({ label: 'cmp', note: `${v} ${v < nodes[i].v ? '<' : '≥'} ${nodes[i].v}: go ${v < nodes[i].v ? 'left' : 'right'}.`, tree: snap({ [i]: 'cmp' }) });
      const side = v < nodes[i].v ? 'l' : 'r';
      const next = nodes[i][side];
      if (next === undefined) { nodes.push({ v, parent: i, depth: nodes[i].depth + 1 }); nodes[i][side] = nodes.length - 1; f.push({ label: 'insert', note: `Empty spot: insert ${v} here.`, tree: snap({ [nodes.length - 1]: 'found' }) }); break; }
      i = next;
    }
  }
  const out: number[] = [];
  const visit = (i?: number) => { if (i === undefined) return; visit(nodes[i].l); out.push(nodes[i].v); f.push({ label: 'visit', note: `In-order traversal (left, node, right) visits ${nodes[i].v}.`, tree: snap({ [i]: 'active' }, [...out]) }); visit(nodes[i].r); };
  visit(nodes.length ? 0 : undefined);
  f.push({ label: 'end', note: `In-order traversal of a BST gives the values sorted: ${out.join(', ')}.`, tree: snap({}, out) });
  return f;
}

// ---------------- graphs ----------------
export const GRAPH = { nodes: [[80, 40], [30, 120], [130, 120], [10, 200], [70, 200], [190, 200], [130, 270]] as [number, number][], edges: [[0, 1], [0, 2], [1, 3], [1, 4], [2, 5], [4, 6], [5, 6]] as [number, number][] };
const adj = (u: number) => GRAPH.edges.flatMap(([a, b]) => (a === u ? [b] : b === u ? [a] : [])).sort((x, y) => x - y);
function bfs(): Frame[] {
  const seen = [0]; const q = [0]; const order: number[] = []; const f: Frame[] = [{ label: 'start', note: 'Breadth-first search from node 0: visit nodes level by level using a queue.', graph: { visited: [0], frontier: [0], order: [] } }];
  while (q.length) {
    const u = q.shift()!; order.push(u);
    f.push({ label: 'visit', note: `Take ${u} from the front of the queue.`, graph: { visited: [...seen], current: u, frontier: [...q], order: [...order] } });
    for (const v of adj(u)) if (!seen.includes(v)) { seen.push(v); q.push(v); f.push({ label: 'push', note: `Neighbour ${v} is new: mark it and add it to the queue.`, graph: { visited: [...seen], current: u, frontier: [...q], order: [...order], edge: [u, v] } }); }
  }
  f.push({ label: 'end', note: `Done. BFS order: ${order.join(' → ')}.`, graph: { visited: [...seen], frontier: [], order } });
  return f;
}
function dfs(): Frame[] {
  const seen: number[] = []; const order: number[] = []; const f: Frame[] = [{ label: 'start', note: 'Depth-first search from node 0: go as deep as possible before backing up (recursion or a stack).', graph: { visited: [], frontier: [], order: [] } }];
  const path: number[] = [];
  const go = (u: number, from?: number) => {
    seen.push(u); order.push(u); path.push(u);
    f.push({ label: 'visit', note: `Visit ${u}.`, graph: { visited: [...seen], current: u, frontier: [...path], order: [...order], edge: from === undefined ? undefined : [from, u] } });
    for (const v of adj(u)) if (!seen.includes(v)) go(v, u);
    path.pop();
    f.push({ label: 'back', note: `All neighbours of ${u} are visited: go back.`, graph: { visited: [...seen], current: path[path.length - 1], frontier: [...path], order: [...order] } });
  };
  go(0);
  f.push({ label: 'end', note: `Done. DFS order: ${order.join(' → ')}.`, graph: { visited: [...seen], frontier: [], order } });
  return f;
}

// ---------------- recursion and backtracking ----------------
function fibCalls(_a: number[], n0: number): Frame[] {
  const n = Math.min(Math.max(n0 || 4, 1), 6); const stack: string[] = []; const done: string[] = []; const f: Frame[] = [];
  f.push({ label: 'start', note: `fib(${n}) calls itself for n-1 and n-2 until it reaches the base case n < 2. Watch the call stack grow and shrink.`, calls: { stack: [], done: [] } });
  const fib = (k: number): number => {
    stack.push(`fib(${k})`); f.push({ label: 'call', note: `Call fib(${k}).`, calls: { stack: [...stack], done: [...done] } });
    let r: number;
    if (k < 2) { r = k; f.push({ label: 'base', note: `Base case: fib(${k}) = ${k}.`, calls: { stack: [...stack], done: [...done] } }); }
    else r = fib(k - 1) + fib(k - 2);
    stack.pop(); done.push(`fib(${k}) = ${r}`);
    f.push({ label: 'return', note: `fib(${k}) returns ${r}.`, calls: { stack: [...stack], done: [...done] } });
    return r;
  };
  const r = fib(n);
  f.push({ label: 'end', note: `fib(${n}) = ${r}, after ${done.length} calls. Many calls repeat: memoisation (remembering results) fixes that.`, calls: { stack: [], done } });
  return f;
}
function queens(_a: number[], n0: number): Frame[] {
  const n = Math.min(Math.max(n0 || 4, 4), 6); const q: number[] = []; const f: Frame[] = [];
  f.push({ label: 'start', note: `Place ${n} queens on a ${n}×${n} board so that no two attack each other. Try a column in each row; if nothing fits, backtrack.`, board: { n, queens: [] } });
  const ok = (r: number, c: number) => q.every((qc, qr) => qc !== c && Math.abs(qc - c) !== r - qr);
  const solve = (r: number): boolean => {
    if (r === n) return true;
    for (let c = 0; c < n; c++) {
      const good = ok(r, c);
      f.push({ label: 'try', note: `Row ${r}: try column ${c}${good ? ' (safe)' : ' (attacked)'}.`, board: { n, queens: [...q], try: [r, c], bad: !good } });
      if (good) { q.push(c); f.push({ label: 'place', note: `Place a queen at row ${r}, column ${c}.`, board: { n, queens: [...q] } }); if (solve(r + 1)) return true; q.pop(); f.push({ label: 'back', note: `Dead end below: remove the queen from row ${r} (backtrack).`, board: { n, queens: [...q] } }); }
      if (f.length > 600) return false;
    }
    return false;
  };
  const found = solve(0);
  f.push({ label: 'end', note: found ? 'Solved: every queen is safe.' : 'Stopped (too many steps to show).', board: { n, queens: [...q] } });
  return f;
}

// ---------------- the source code (lines tagged with @labels) ----------------
const C = (python: string, java: string, c: string) => ({ python, java, c });
export const ALGOS: Algo[] = [
  { id: 'bubble', name: 'Bubble sort', group: 'Sorting', input: 'array', complexity: 'O(n²) time, O(1) extra space', desc: 'Swap neighbours until nothing is out of order.', gen: bubble, code: C(
`def bubble_sort(a):
    n = len(a)
    for i in range(n - 1):
        swapped = False
        for j in range(n - 1 - i):
            if a[j] > a[j + 1]:  # @cmp
                a[j], a[j + 1] = a[j + 1], a[j]  # @swap
                swapped = True
        if not swapped:  # @pass
            break  # @early
    return a  # @end`,
`static void bubbleSort(int[] a) {
    int n = a.length;
    for (int i = 0; i < n - 1; i++) {
        boolean swapped = false;
        for (int j = 0; j < n - 1 - i; j++) {
            if (a[j] > a[j + 1]) {  // @cmp
                int t = a[j]; a[j] = a[j + 1]; a[j + 1] = t;  // @swap
                swapped = true;
            }
        }
        if (!swapped) break;  // @pass
    }
}  // @end`,
`void bubble_sort(int a[], int n) {
    for (int i = 0; i < n - 1; i++) {
        int swapped = 0;
        for (int j = 0; j < n - 1 - i; j++) {
            if (a[j] > a[j + 1]) {  // @cmp
                int t = a[j]; a[j] = a[j + 1]; a[j + 1] = t;  // @swap
                swapped = 1;
            }
        }
        if (!swapped) break;  // @pass
    }
}  // @end`) },
  { id: 'selection', name: 'Selection sort', group: 'Sorting', input: 'array', complexity: 'O(n²) time, O(1) extra space', desc: 'Repeatedly select the smallest remaining value.', gen: selection, code: C(
`def selection_sort(a):
    for i in range(len(a) - 1):
        m = i  # @min
        for j in range(i + 1, len(a)):
            if a[j] < a[m]:  # @cmp
                m = j  # @newmin
        a[i], a[m] = a[m], a[i]  # @swap
    return a  # @end`,
`static void selectionSort(int[] a) {
    for (int i = 0; i < a.length - 1; i++) {
        int m = i;  // @min
        for (int j = i + 1; j < a.length; j++)
            if (a[j] < a[m])  // @cmp
                m = j;  // @newmin
        int t = a[i]; a[i] = a[m]; a[m] = t;  // @swap
    }
}  // @end`,
`void selection_sort(int a[], int n) {
    for (int i = 0; i < n - 1; i++) {
        int m = i;  // @min
        for (int j = i + 1; j < n; j++)
            if (a[j] < a[m])  // @cmp
                m = j;  // @newmin
        int t = a[i]; a[i] = a[m]; a[m] = t;  // @swap
    }
}  // @end`) },
  { id: 'insertion', name: 'Insertion sort', group: 'Sorting', input: 'array', complexity: 'O(n²) time (O(n) if nearly sorted), O(1) extra space', desc: 'Insert each value into the sorted part on its left.', gen: insertion, code: C(
`def insertion_sort(a):
    for i in range(1, len(a)):
        key = a[i]  # @key
        j = i - 1
        while j >= 0 and a[j] > key:  # @cmp
            a[j + 1] = a[j]  # @shift
            j -= 1
        a[j + 1] = key  # @place
    return a  # @end`,
`static void insertionSort(int[] a) {
    for (int i = 1; i < a.length; i++) {
        int key = a[i];  // @key
        int j = i - 1;
        while (j >= 0 && a[j] > key) {  // @cmp
            a[j + 1] = a[j];  // @shift
            j--;
        }
        a[j + 1] = key;  // @place
    }
}  // @end`,
`void insertion_sort(int a[], int n) {
    for (int i = 1; i < n; i++) {
        int key = a[i];  // @key
        int j = i - 1;
        while (j >= 0 && a[j] > key) {  // @cmp
            a[j + 1] = a[j];  // @shift
            j--;
        }
        a[j + 1] = key;  // @place
    }
}  // @end`) },
  { id: 'merge', name: 'Merge sort', group: 'Sorting', input: 'array', complexity: 'O(n log n) time, O(n) extra space', desc: 'Divide in halves, sort each, merge.', gen: mergeSort, code: C(
`def merge_sort(a, l, r):
    if l >= r:
        return
    mid = (l + r) // 2  # @split
    merge_sort(a, l, mid)
    merge_sort(a, mid + 1, r)
    left, right = a[l:mid + 1], a[mid + 1:r + 1]
    i = j = 0
    k = l
    while i < len(left) and j < len(right):
        if left[i] <= right[j]:  # @cmp
            a[k] = left[i]; i += 1
        else:
            a[k] = right[j]; j += 1
        k += 1
    a[k:r + 1] = left[i:] + right[j:]  # @merged`,
`static void mergeSort(int[] a, int l, int r) {
    if (l >= r) return;
    int mid = (l + r) / 2;  // @split
    mergeSort(a, l, mid);
    mergeSort(a, mid + 1, r);
    int[] t = new int[r - l + 1];
    int i = l, j = mid + 1, k = 0;
    while (i <= mid && j <= r)
        t[k++] = a[i] <= a[j] ? a[i++] : a[j++];  // @cmp
    while (i <= mid) t[k++] = a[i++];
    while (j <= r) t[k++] = a[j++];
    System.arraycopy(t, 0, a, l, t.length);  // @merged
}`,
`void merge_sort(int a[], int tmp[], int l, int r) {
    if (l >= r) return;
    int mid = (l + r) / 2;  // @split
    merge_sort(a, tmp, l, mid);
    merge_sort(a, tmp, mid + 1, r);
    int i = l, j = mid + 1, k = l;
    while (i <= mid && j <= r)
        tmp[k++] = a[i] <= a[j] ? a[i++] : a[j++];  // @cmp
    while (i <= mid) tmp[k++] = a[i++];
    while (j <= r) tmp[k++] = a[j++];
    for (k = l; k <= r; k++) a[k] = tmp[k];  // @merged
}`) },
  { id: 'quick', name: 'Quick sort', group: 'Sorting', input: 'array', complexity: 'O(n log n) on average, O(n²) worst case; O(log n) stack', desc: 'Partition around a pivot, then sort each side.', gen: quick, code: C(
`def quick_sort(a, lo, hi):
    if lo >= hi:
        return
    p = a[hi]  # @pivot
    i = lo
    for j in range(lo, hi):
        if a[j] < p:  # @cmp
            a[i], a[j] = a[j], a[i]  # @swap
            i += 1
    a[i], a[hi] = a[hi], a[i]  # @place
    quick_sort(a, lo, i - 1)
    quick_sort(a, i + 1, hi)`,
`static void quickSort(int[] a, int lo, int hi) {
    if (lo >= hi) return;
    int p = a[hi], i = lo;  // @pivot
    for (int j = lo; j < hi; j++)
        if (a[j] < p) {  // @cmp
            int t = a[i]; a[i] = a[j]; a[j] = t; i++;  // @swap
        }
    int t = a[i]; a[i] = a[hi]; a[hi] = t;  // @place
    quickSort(a, lo, i - 1);
    quickSort(a, i + 1, hi);
}`,
`void quick_sort(int a[], int lo, int hi) {
    if (lo >= hi) return;
    int p = a[hi], i = lo;  // @pivot
    for (int j = lo; j < hi; j++)
        if (a[j] < p) {  // @cmp
            int t = a[i]; a[i] = a[j]; a[j] = t; i++;  // @swap
        }
    int t = a[i]; a[i] = a[hi]; a[hi] = t;  // @place
    quick_sort(a, lo, i - 1);
    quick_sort(a, i + 1, hi);
}`) },
  { id: 'linear', name: 'Linear search', group: 'Searching', input: 'array', complexity: 'O(n) time', desc: 'Check every value in turn.', gen: linear, code: C(
`def linear_search(a, x):
    for i in range(len(a)):
        if a[i] == x:  # @cmp
            return i  # @found
    return -1  # @none`,
`static int linearSearch(int[] a, int x) {
    for (int i = 0; i < a.length; i++)
        if (a[i] == x)  // @cmp
            return i;  // @found
    return -1;  // @none
}`,
`int linear_search(int a[], int n, int x) {
    for (int i = 0; i < n; i++)
        if (a[i] == x)  // @cmp
            return i;  // @found
    return -1;  // @none
}`) },
  { id: 'binary', name: 'Binary search', group: 'Searching', input: 'sorted', complexity: 'O(log n) time (the list must be sorted)', desc: 'Halve the search range each step.', gen: binary, code: C(
`def binary_search(a, x):
    lo, hi = 0, len(a) - 1
    while lo <= hi:
        mid = (lo + hi) // 2  # @mid
        if a[mid] == x:
            return mid  # @found
        if a[mid] < x:
            lo = mid + 1  # @right
        else:
            hi = mid - 1  # @left
    return -1  # @none`,
`static int binarySearch(int[] a, int x) {
    int lo = 0, hi = a.length - 1;
    while (lo <= hi) {
        int mid = lo + (hi - lo) / 2;  // @mid
        if (a[mid] == x) return mid;  // @found
        if (a[mid] < x) lo = mid + 1;  // @right
        else hi = mid - 1;  // @left
    }
    return -1;  // @none
}`,
`int binary_search(int a[], int n, int x) {
    int lo = 0, hi = n - 1;
    while (lo <= hi) {
        int mid = lo + (hi - lo) / 2;  // @mid
        if (a[mid] == x) return mid;  // @found
        if (a[mid] < x) lo = mid + 1;  // @right
        else hi = mid - 1;  // @left
    }
    return -1;  // @none
}`) },
  { id: 'stack', name: 'Stack (push / pop)', group: 'Data structures', input: 'array', complexity: 'push, pop and peek are O(1)', desc: 'Last in, first out.', gen: stack, code: C(
`stack = []
for x in values:
    stack.append(x)  # @push
top = stack[-1]  # @peek
while stack:
    x = stack.pop()  # @pop
# stack is empty now  # @empty`,
`Deque<Integer> stack = new ArrayDeque<>();
for (int x : values)
    stack.push(x);  // @push
int top = stack.peek();  // @peek
while (!stack.isEmpty())
    stack.pop();  // @pop
// stack is empty now  // @empty`,
`int stack[100], top = -1;
for (int i = 0; i < n; i++)
    stack[++top] = values[i];  // @push
int peek = stack[top];  // @peek
while (top >= 0)
    top--;  // @pop
/* stack is empty now */  // @empty`) },
  { id: 'queue', name: 'Queue (enqueue / dequeue)', group: 'Data structures', input: 'array', complexity: 'enqueue and dequeue are O(1)', desc: 'First in, first out.', gen: queue, code: C(
`from collections import deque
q = deque()
for x in values:
    q.append(x)  # @enqueue
while q:
    x = q.popleft()  # @dequeue
# queue is empty now  # @empty`,
`Queue<Integer> q = new ArrayDeque<>();
for (int x : values)
    q.offer(x);  // @enqueue
while (!q.isEmpty())
    q.poll();  // @dequeue
// queue is empty now  // @empty`,
`int q[100], front = 0, back = 0;
for (int i = 0; i < n; i++)
    q[back++] = values[i];  // @enqueue
while (front < back)
    front++;  // @dequeue
/* queue is empty now */  // @empty`) },
  { id: 'linked', name: 'Linked list', group: 'Data structures', input: 'array', complexity: 'append O(n) without a tail pointer, delete after a node O(1), reverse O(n)', desc: 'Append, delete and reverse with pointers.', gen: linked, code: C(
`class Node:
    def __init__(self, v):
        self.v, self.next = v, None
def append(head, v):
    if head is None: return Node(v)
    cur = head
    while cur.next: cur = cur.next
    cur.next = Node(v)  # @append
    return head
def delete_after(node):
    node.next = node.next.next  # @delete
def reverse(head):
    prev = None
    while head:
        head.next, prev, head = prev, head, head.next  # @reverse
    return prev  # @end`,
`class Node { int v; Node next; Node(int v) { this.v = v; } }
static Node append(Node head, int v) {
    if (head == null) return new Node(v);
    Node cur = head;
    while (cur.next != null) cur = cur.next;
    cur.next = new Node(v);  // @append
    return head;
}
static void deleteAfter(Node n) { n.next = n.next.next; }  // @delete
static Node reverse(Node head) {
    Node prev = null;
    while (head != null) {
        Node next = head.next; head.next = prev; prev = head; head = next;  // @reverse
    }
    return prev;  // @end
}`,
`struct Node { int v; struct Node *next; };
struct Node *append(struct Node *head, int v) {
    struct Node *n = malloc(sizeof *n); n->v = v; n->next = NULL;
    if (!head) return n;
    struct Node *cur = head;
    while (cur->next) cur = cur->next;
    cur->next = n;  // @append
    return head;
}
void delete_after(struct Node *n) { struct Node *d = n->next; n->next = d->next; free(d); }  // @delete
struct Node *reverse(struct Node *head) {
    struct Node *prev = NULL;
    while (head) { struct Node *next = head->next; head->next = prev; prev = head; head = next; }  // @reverse
    return prev;  // @end
}`) },
  { id: 'bst', name: 'Binary search tree', group: 'Trees', input: 'tree', complexity: 'insert and search O(h): O(log n) if balanced, O(n) if not', desc: 'Insert values, then an in-order traversal.', gen: bst, code: C(
`class Node:
    def __init__(self, v):
        self.v, self.left, self.right = v, None, None
def insert(root, v):
    if root is None:
        return Node(v)  # @insert
    if v < root.v:  # @cmp
        root.left = insert(root.left, v)
    else:
        root.right = insert(root.right, v)
    return root
def inorder(root, out):
    if root:
        inorder(root.left, out)
        out.append(root.v)  # @visit
        inorder(root.right, out)`,
`static Node insert(Node root, int v) {
    if (root == null) return new Node(v);  // @insert
    if (v < root.v)  // @cmp
        root.left = insert(root.left, v);
    else
        root.right = insert(root.right, v);
    return root;
}
static void inorder(Node root, List<Integer> out) {
    if (root == null) return;
    inorder(root.left, out);
    out.add(root.v);  // @visit
    inorder(root.right, out);
}`,
`struct Node *insert(struct Node *root, int v) {
    if (!root) return new_node(v);  // @insert
    if (v < root->v)  // @cmp
        root->left = insert(root->left, v);
    else
        root->right = insert(root->right, v);
    return root;
}
void inorder(struct Node *root) {
    if (!root) return;
    inorder(root->left);
    printf("%d ", root->v);  // @visit
    inorder(root->right);
}`) },
  { id: 'bfs', name: 'Breadth-first search', group: 'Graphs', input: 'none', complexity: 'O(V + E) time', desc: 'Level by level with a queue.', gen: () => bfs(), code: C(
`from collections import deque
def bfs(graph, start):
    seen = {start}
    q = deque([start])
    order = []
    while q:
        u = q.popleft()  # @visit
        order.append(u)
        for v in graph[u]:
            if v not in seen:
                seen.add(v)
                q.append(v)  # @push
    return order  # @end`,
`static List<Integer> bfs(List<List<Integer>> g, int start) {
    boolean[] seen = new boolean[g.size()];
    Queue<Integer> q = new ArrayDeque<>();
    List<Integer> order = new ArrayList<>();
    seen[start] = true; q.add(start);
    while (!q.isEmpty()) {
        int u = q.poll(); order.add(u);  // @visit
        for (int v : g.get(u))
            if (!seen[v]) { seen[v] = true; q.add(v); }  // @push
    }
    return order;  // @end
}`,
`void bfs(int n, int adj[][8], int deg[], int start) {
    int seen[64] = {0}, q[64], front = 0, back = 0;
    seen[start] = 1; q[back++] = start;
    while (front < back) {
        int u = q[front++]; printf("%d ", u);  // @visit
        for (int k = 0; k < deg[u]; k++) {
            int v = adj[u][k];
            if (!seen[v]) { seen[v] = 1; q[back++] = v; }  // @push
        }
    }
}  // @end`) },
  { id: 'dfs', name: 'Depth-first search', group: 'Graphs', input: 'none', complexity: 'O(V + E) time', desc: 'Go deep first, then back up.', gen: () => dfs(), code: C(
`def dfs(graph, u, seen, order):
    seen.add(u)
    order.append(u)  # @visit
    for v in graph[u]:
        if v not in seen:
            dfs(graph, v, seen, order)
    # all neighbours done: return  # @back`,
`static void dfs(List<List<Integer>> g, int u, boolean[] seen, List<Integer> order) {
    seen[u] = true;
    order.add(u);  // @visit
    for (int v : g.get(u))
        if (!seen[v]) dfs(g, v, seen, order);
    // all neighbours done: return  // @back
}`,
`void dfs(int u, int adj[][8], int deg[], int seen[]) {
    seen[u] = 1;
    printf("%d ", u);  // @visit
    for (int k = 0; k < deg[u]; k++)
        if (!seen[adj[u][k]]) dfs(adj[u][k], adj, deg, seen);
    /* all neighbours done: return */  // @back
}`) },
  { id: 'fib', name: 'Recursion: Fibonacci', group: 'Recursion & backtracking', input: 'number', complexity: 'O(2ⁿ) calls without memoisation', desc: 'See the call stack grow and shrink.', gen: fibCalls, code: C(
`def fib(n):  # @call
    if n < 2:
        return n  # @base
    return fib(n - 1) + fib(n - 2)  # @return`,
`static int fib(int n) {  // @call
    if (n < 2) return n;  // @base
    return fib(n - 1) + fib(n - 2);  // @return
}`,
`int fib(int n) {  // @call
    if (n < 2) return n;  // @base
    return fib(n - 1) + fib(n - 2);  // @return
}`) },
  { id: 'queens', name: 'Backtracking: N-Queens', group: 'Recursion & backtracking', input: 'number', complexity: 'exponential in the worst case; pruning cuts most branches', desc: 'Try, check, undo.', gen: queens, code: C(
`def solve(row, cols, n):
    if row == n:
        return True  # @end
    for c in range(n):
        if safe(row, c, cols):  # @try
            cols.append(c)  # @place
            if solve(row + 1, cols, n):
                return True
            cols.pop()  # @back
    return False`,
`static boolean solve(int row, int[] cols, int n) {
    if (row == n) return true;  // @end
    for (int c = 0; c < n; c++) {
        if (safe(row, c, cols)) {  // @try
            cols[row] = c;  // @place
            if (solve(row + 1, cols, n)) return true;
            cols[row] = -1;  // @back
        }
    }
    return false;
}`,
`int solve(int row, int cols[], int n) {
    if (row == n) return 1;  // @end
    for (int c = 0; c < n; c++) {
        if (safe(row, c, cols)) {  // @try
            cols[row] = c;  // @place
            if (solve(row + 1, cols, n)) return 1;
            cols[row] = -1;  // @back
        }
    }
    return 0;
}`) },
];
