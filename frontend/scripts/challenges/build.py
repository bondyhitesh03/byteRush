#!/usr/bin/env python3
"""Builds frontend/src/data/challenges.ts: ByteRush's built-in practice problems (daily challenges, mock interviews, topic practice).

Every expected output is produced by running the reference solution below on the test input, so the tests are verified
by construction. Run:  python3 frontend/scripts/challenges/build.py
"""
import json, math, os, random
from collections import Counter, deque

random.seed(42)
P = []  # problems

def add(id, title, difficulty, topics, statement, solve, tests, examples=2):
    outs = [solve(t) for t in tests]
    P.append({'id': id, 'title': title, 'difficulty': difficulty, 'topics': topics, 'statement': statement.strip(),
              'tests': [{'input': t, 'output': o} for t, o in zip(tests, outs)], 'examples': examples})

def lines(s): return s.strip('\n').split('\n')
def ints(s): return list(map(int, s.split()))
def arr_input(a): return f"{len(a)}\n{' '.join(map(str, a))}\n"

# ---------------- basics ----------------
add('sum-two', 'Sum of Two Numbers', 'Easy', ['variables'],
    'Read two integers a and b (on one line, separated by a space) and print their sum.\n\nInput: a b\nOutput: a + b',
    lambda s: f"{sum(ints(s))}\n", ['3 4\n', '-5 5\n', '1000000000 1000000000\n', '0 0\n', '-7 -8\n', '123 877\n'])

add('even-odd', 'Even or Odd', 'Easy', ['conditionals'],
    'Read one integer n. Print "Even" if it is even and "Odd" if it is odd.\n\nInput: n\nOutput: Even or Odd',
    lambda s: 'Even\n' if int(s) % 2 == 0 else 'Odd\n', ['4\n', '7\n', '0\n', '-3\n', '-10\n', '999999999\n'])

add('largest-three', 'Largest of Three', 'Easy', ['conditionals'],
    'Read three integers on one line and print the largest of them.\n\nInput: a b c\nOutput: the largest value',
    lambda s: f"{max(ints(s))}\n", ['1 2 3\n', '9 4 7\n', '5 5 5\n', '-1 -9 -3\n', '0 -5 0\n', '100 200 150\n'])

add('fizzbuzz', 'FizzBuzz', 'Easy', ['loops', 'conditionals'],
    'Read n. For every number i from 1 to n print one line: "FizzBuzz" if i is divisible by 3 and 5, "Fizz" if only by 3, "Buzz" if only by 5, otherwise the number itself.\n\nInput: n (1 ≤ n ≤ 100)\nOutput: n lines',
    lambda s: ''.join(('FizzBuzz' if i % 15 == 0 else 'Fizz' if i % 3 == 0 else 'Buzz' if i % 5 == 0 else str(i)) + '\n' for i in range(1, int(s) + 1)),
    ['5\n', '15\n', '1\n', '3\n', '30\n'])

add('digit-sum', 'Sum of Digits', 'Easy', ['loops', 'math'],
    'Read a non-negative integer n and print the sum of its digits.\n\nInput: n (0 ≤ n ≤ 10^18)\nOutput: sum of the digits of n',
    lambda s: f"{sum(map(int, s.strip()))}\n", ['123\n', '0\n', '9\n', '1000000000000000000\n', '987654321\n', '505\n'])

add('reverse-string', 'Reverse a String', 'Easy', ['strings'],
    'Read one line of text and print it reversed.\n\nInput: a line s (no leading or trailing spaces, 1 ≤ length ≤ 1000)\nOutput: s reversed',
    lambda s: s.strip('\n')[::-1] + '\n', ['hello\n', 'a\n', 'ByteRush\n', 'race car\n', '12345\n', 'Hello, World!\n'])

add('palindrome', 'Palindrome Check', 'Easy', ['strings'],
    'Read one word and print "YES" if it reads the same forwards and backwards, otherwise "NO". Letters are compared exactly (A and a are different).\n\nInput: a word w\nOutput: YES or NO',
    lambda s: 'YES\n' if s.strip() == s.strip()[::-1] else 'NO\n', ['level\n', 'hello\n', 'a\n', 'abba\n', 'Abba\n', 'racecar\n', 'ab\n'])

add('count-vowels', 'Count the Vowels', 'Easy', ['strings', 'loops'],
    'Read one line of text and print how many vowels (a, e, i, o, u, upper or lower case) it contains.\n\nInput: a line of text\nOutput: the number of vowels',
    lambda s: f"{sum(c in 'aeiouAEIOU' for c in s.strip(chr(10)))}\n", ['hello world\n', 'rhythm\n', 'AEIOU aeiou\n', 'ByteRush makes coding fun\n', 'x\n'])

add('factorial', 'Factorial', 'Easy', ['loops', 'methods'],
    'Read n and print n! (n factorial: 1 × 2 × … × n, and 0! = 1).\n\nInput: n (0 ≤ n ≤ 20)\nOutput: n!\n\nTip: 20! does not fit in a 32-bit int; use a 64-bit type (long / long long).',
    lambda s: f"{math.factorial(int(s))}\n", ['5\n', '0\n', '1\n', '10\n', '20\n', '13\n'])

def fib(n):
    a, b = 0, 1
    for _ in range(n): a, b = b, a + b
    return a
add('fibonacci', 'N-th Fibonacci Number', 'Easy', ['recursion', 'dp'],
    'The Fibonacci numbers are F(0) = 0, F(1) = 1 and F(n) = F(n-1) + F(n-2). Read n and print F(n).\n\nInput: n (0 ≤ n ≤ 90)\nOutput: F(n)\n\nTip: a plain recursive solution is far too slow for n = 90; build the numbers up in a loop. Use 64-bit integers.',
    lambda s: f"{fib(int(s))}\n", ['0\n', '1\n', '10\n', '50\n', '90\n', '2\n'])

def is_prime(n):
    if n < 2: return False
    i = 2
    while i * i <= n:
        if n % i == 0: return False
        i += 1
    return True
add('prime-check', 'Prime Number', 'Easy', ['loops', 'math'],
    'Read n and print "YES" if n is a prime number, otherwise "NO". (1 is not prime.)\n\nInput: n (1 ≤ n ≤ 10^12)\nOutput: YES or NO\n\nTip: you only need to try divisors up to √n.',
    lambda s: 'YES\n' if is_prime(int(s)) else 'NO\n', ['7\n', '1\n', '2\n', '9\n', '97\n', '1000000007\n', '999999999989\n', '1000000000000\n'])

add('gcd-lcm', 'GCD and LCM', 'Easy', ['math', 'methods'],
    'Read two positive integers a and b. Print their greatest common divisor and least common multiple, separated by a space.\n\nInput: a b (1 ≤ a, b ≤ 10^9)\nOutput: gcd lcm',
    lambda s: (lambda a, b: f"{math.gcd(a, b)} {a * b // math.gcd(a, b)}\n")(*ints(s)), ['12 18\n', '7 13\n', '1 1\n', '100 10\n', '1000000000 999999999\n', '21 6\n'])

# ---------------- arrays ----------------
add('array-max', 'Largest Element', 'Easy', ['arrays'],
    'Read n, then n integers on the next line. Print the largest of them.\n\nInput:\nn (1 ≤ n ≤ 10^5)\na1 a2 … an\nOutput: the maximum',
    lambda s: f"{max(ints(lines(s)[1]))}\n", [arr_input([3, 9, 2]), arr_input([5]), arr_input([-4, -2, -9]), arr_input([0, 0, 0]), arr_input([random.randint(-1000, 1000) for _ in range(500)]), arr_input([7, 7, 8, 8])])

def second(s):
    d = sorted(set(ints(lines(s)[1])))
    return f"{d[-2] if len(d) >= 2 else -1}\n"
add('second-largest', 'Second Largest (Distinct)', 'Medium', ['arrays'],
    'Read n, then n integers. Print the second largest DISTINCT value, or -1 if there is no such value (all values equal).\n\nInput:\nn (1 ≤ n ≤ 10^5)\na1 … an (values between 0 and 10^9)\nOutput: the second largest distinct value, or -1',
    second, [arr_input([3, 9, 2, 9]), arr_input([5]), arr_input([4, 4, 4]), arr_input([1, 2]), arr_input([10, 9, 8, 10, 9]), arr_input([0, 1000000000])])

add('reverse-array', 'Reverse an Array', 'Easy', ['arrays', 'loops'],
    'Read n, then n integers. Print them in reverse order on one line, separated by spaces.\n\nInput:\nn (1 ≤ n ≤ 10^5)\na1 … an\nOutput: an … a1',
    lambda s: ' '.join(map(str, ints(lines(s)[1])[::-1])) + '\n', [arr_input([1, 2, 3]), arr_input([42]), arr_input([5, -1, 0, 7]), arr_input(list(range(20)))])

def lin(s):
    l = lines(s); a = ints(l[1]); x = int(l[2])
    return f"{a.index(x) if x in a else -1}\n"
add('linear-search', 'Linear Search', 'Easy', ['searching', 'arrays'],
    'Read n, then n integers, then a value x on the third line. Print the index (starting at 0) of the FIRST occurrence of x, or -1 if x is not there.\n\nInput:\nn\na0 … a(n-1)\nx\nOutput: index or -1',
    lin, [arr_input([4, 2, 7, 2]) + '2\n', arr_input([1, 2, 3]) + '5\n', arr_input([9]) + '9\n', arr_input([-1, -2, -3]) + '-3\n', arr_input([0, 0, 0]) + '0\n'])

def bs(s):
    l = lines(s); a = ints(l[1]); x = int(l[2])
    lo, hi = 0, len(a) - 1
    while lo <= hi:
        m = (lo + hi) // 2
        if a[m] == x: return f"{m}\n"
        if a[m] < x: lo = m + 1
        else: hi = m - 1
    return '-1\n'
big = sorted(random.sample(range(-10**6, 10**6), 2000))
add('binary-search', 'Binary Search', 'Easy', ['binary search', 'searching'],
    'Read n, then n DISTINCT integers in increasing order, then x. Print the index (0-based) of x, or -1 if it is not in the array. Aim for O(log n): halve the search range each step.\n\nInput:\nn (1 ≤ n ≤ 10^5)\na0 < a1 < … < a(n-1)\nx\nOutput: index or -1',
    bs, [arr_input([1, 3, 5, 7, 9]) + '7\n', arr_input([1, 3, 5, 7, 9]) + '4\n', arr_input([10]) + '10\n', arr_input([10]) + '3\n', arr_input(big) + f"{big[1234]}\n", arr_input(big) + '1000001\n', arr_input([-5, 0, 5]) + '-5\n'])

add('sort-array', 'Sort the Numbers', 'Easy', ['sorting', 'arrays'],
    'Read n, then n integers. Print them sorted in increasing order on one line. Try writing the sort yourself (bubble, insertion, merge sort…) instead of a library call.\n\nInput:\nn (1 ≤ n ≤ 1000)\na1 … an\nOutput: the numbers in increasing order',
    lambda s: ' '.join(map(str, sorted(ints(lines(s)[1])))) + '\n', [arr_input([5, 2, 9, 1]), arr_input([1]), arr_input([3, 3, 1, 2, 1]), arr_input([-1, -10, 5, 0]), arr_input([random.randint(-500, 500) for _ in range(300)])])

def kadane(s):
    a = ints(lines(s)[1]); best = cur = a[0]
    for x in a[1:]:
        cur = max(x, cur + x); best = max(best, cur)
    return f"{best}\n"
add('max-subarray', 'Maximum Subarray Sum', 'Medium', ['dp', 'arrays'],
    'Read n, then n integers. Print the largest possible sum of a non-empty block of consecutive elements.\n\nInput:\nn (1 ≤ n ≤ 10^5)\na1 … an (each between -10^4 and 10^4)\nOutput: the maximum subarray sum\n\nTip: Kadane\'s algorithm does it in one pass.',
    kadane, [arr_input([-2, 1, -3, 4, -1, 2, 1, -5, 4]), arr_input([5]), arr_input([-3, -1, -2]), arr_input([1, 2, 3]), arr_input([random.randint(-100, 100) for _ in range(3000)])])

def move_zeros(s):
    a = ints(lines(s)[1]); nz = [x for x in a if x != 0]
    return ' '.join(map(str, nz + [0] * (len(a) - len(nz)))) + '\n'
add('move-zeros', 'Move Zeros to the End', 'Easy', ['two pointers', 'arrays'],
    'Read n, then n integers. Move every 0 to the end while keeping the order of the other numbers, and print the result on one line.\n\nInput:\nn\na1 … an\nOutput: the rearranged numbers',
    move_zeros, [arr_input([0, 1, 0, 3, 12]), arr_input([0]), arr_input([1, 2, 3]), arr_input([0, 0, 1]), arr_input([4, 0, -2, 0, 0, 7])])

def merge(s):
    l = lines(s); a = ints(l[1]); b = ints(l[3])
    return ' '.join(map(str, sorted(a + b))) + '\n'
add('merge-sorted', 'Merge Two Sorted Lists', 'Medium', ['two pointers', 'sorting'],
    'Read two sorted lists and print one sorted list containing all their numbers. Use two pointers instead of sorting again.\n\nInput:\nn\na1 … an (sorted)\nm\nb1 … bm (sorted)\nOutput: all n + m numbers in increasing order',
    merge, ['3\n1 4 7\n3\n2 5 8\n', '1\n5\n1\n5\n', '2\n-3 0\n4\n-5 -1 2 9\n', '4\n1 1 1 1\n2\n0 2\n'])

def two_sum(s):
    l = lines(s); a = ints(l[1]); t = int(l[2]); seen = {}
    for j, x in enumerate(a):
        if t - x in seen: return f"{seen[t - x]} {j}\n"
        if x not in seen: seen[x] = j
    return '-1 -1\n'
add('two-sum', 'Two Sum', 'Medium', ['hashing', 'arrays'],
    'Read n, then n integers, then a target t. Find indices i < j with a[i] + a[j] = t. If several pairs work, choose the one with the smallest j, and for that j the smallest i. Print "i j" (0-based), or "-1 -1" if there is none.\n\nInput:\nn\na0 … a(n-1)\nt\nOutput: i j  or  -1 -1\n\nTip: a hash map of values seen so far gives O(n).',
    two_sum, [arr_input([2, 7, 11, 15]) + '9\n', arr_input([3, 2, 4]) + '6\n', arr_input([3, 3]) + '6\n', arr_input([1, 2, 3]) + '7\n', arr_input([5, 1, 5, 1]) + '6\n', arr_input([-3, 4, 3, 90]) + '0\n'])

def freq(s):
    l = lines(s); words = l[1].split(); c = Counter(words); out = []; seen = set()
    for w in words:
        if w not in seen: seen.add(w); out.append(f"{w} {c[w]}")
    return '\n'.join(out) + '\n'
add('word-count', 'Word Frequencies', 'Medium', ['hashing', 'strings'],
    'Read n, then a line with n words. For each distinct word, in the order it first appears, print the word and how many times it occurs.\n\nInput:\nn\nw1 w2 … wn\nOutput: one "word count" line per distinct word',
    freq, ['5\napple banana apple cherry banana\n', '1\nhello\n', '4\na a a a\n', '6\nto be or not to be\n'])

def anagram(s):
    a, b = s.split()
    return 'YES\n' if sorted(a) == sorted(b) else 'NO\n'
add('anagram', 'Anagram Check', 'Easy', ['strings', 'hashing'],
    'Read two lowercase words on one line. Print "YES" if one is an anagram of the other (the same letters, the same number of times), otherwise "NO".\n\nInput: w1 w2\nOutput: YES or NO',
    anagram, ['listen silent\n', 'hello world\n', 'a a\n', 'ab ba\n', 'aab abb\n', 'triangle integral\n'])

# ---------------- stacks, queues, nested loops ----------------
def parens(s):
    st = []; pairs = {')': '(', ']': '[', '}': '{'}
    for c in s.strip():
        if c in '([{': st.append(c)
        elif c in pairs:
            if not st or st.pop() != pairs[c]: return 'NO\n'
    return 'YES\n' if not st else 'NO\n'
add('valid-brackets', 'Balanced Brackets', 'Medium', ['stack', 'strings'],
    'Read a string made of the characters ()[]{} and print "YES" if every bracket is closed by the right kind in the right order, otherwise "NO".\n\nInput: a string s (1 ≤ length ≤ 10^4)\nOutput: YES or NO\n\nTip: push opening brackets on a stack; a closing bracket must match the top.',
    parens, ['()[]{}\n', '([)]\n', '{[]}\n', '(\n', ')\n', '((()))[{}]\n', '(()\n'])

def queue_sim(s):
    l = lines(s); q = deque(); out = []
    for cmd in l[1:]:
        p = cmd.split()
        if p[0] == 'ENQ': q.append(int(p[1]))
        elif p[0] == 'DEQ': out.append(str(q.popleft()) if q else 'EMPTY')
        elif p[0] == 'PEEK': out.append(str(q[0]) if q else 'EMPTY')
    return '\n'.join(out) + '\n'
add('queue-commands', 'Queue Commands', 'Easy', ['queue'],
    'Simulate a queue. Read q, then q commands, one per line: "ENQ x" adds x at the back, "DEQ" removes and prints the front value, "PEEK" prints the front value without removing it. If the queue is empty, DEQ and PEEK print "EMPTY".\n\nInput:\nq\nq lines of commands\nOutput: one line for every DEQ and PEEK',
    queue_sim, ['5\nENQ 1\nENQ 2\nDEQ\nPEEK\nDEQ\n', '2\nDEQ\nPEEK\n', '4\nENQ 5\nPEEK\nPEEK\nDEQ\n', '6\nENQ 3\nENQ 4\nDEQ\nENQ 9\nDEQ\nDEQ\n'])

def transpose(s):
    l = lines(s); r, c = ints(l[0]); m = [ints(x) for x in l[1:1 + r]]
    return '\n'.join(' '.join(str(m[i][j]) for i in range(r)) for j in range(c)) + '\n'
add('transpose', 'Transpose a Matrix', 'Easy', ['nested', 'arrays'],
    'Read r and c, then a matrix with r rows and c columns. Print its transpose (c rows and r columns): row j of the answer is column j of the input.\n\nInput:\nr c\nr lines with c integers\nOutput: c lines with r integers',
    transpose, ['2 3\n1 2 3\n4 5 6\n', '1 1\n7\n', '3 1\n1\n2\n3\n', '2 2\n1 2\n3 4\n'])

add('star-triangle', 'Star Triangle', 'Easy', ['nested', 'loops'],
    'Read n and print a triangle of stars: line i (from 1 to n) has i stars "*" with no spaces.\n\nInput: n (1 ≤ n ≤ 50)\nOutput: n lines',
    lambda s: ''.join('*' * i + '\n' for i in range(1, int(s) + 1)), ['3\n', '1\n', '5\n', '10\n'])

def stairs(s):
    n = int(s); a, b = 1, 1
    for _ in range(n): a, b = b, a + b
    return f"{a}\n"
add('climbing-stairs', 'Climbing Stairs', 'Medium', ['dp', 'recursion'],
    'You climb a staircase of n steps, taking 1 or 2 steps at a time. Read n and print in how many different ways you can reach the top.\n\nInput: n (1 ≤ n ≤ 80)\nOutput: the number of ways (use 64-bit integers)',
    stairs, ['2\n', '3\n', '1\n', '5\n', '45\n', '80\n'])

def islands(s):
    l = lines(s); r, c = ints(l[0]); g = [list(x.strip()) for x in l[1:1 + r]]; seen = set(); n = 0
    for i in range(r):
        for j in range(c):
            if g[i][j] == '1' and (i, j) not in seen:
                n += 1; q = deque([(i, j)]); seen.add((i, j))
                while q:
                    a, b = q.popleft()
                    for da, db in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                        x, y = a + da, b + db
                        if 0 <= x < r and 0 <= y < c and g[x][y] == '1' and (x, y) not in seen: seen.add((x, y)); q.append((x, y))
    return f"{n}\n"
add('count-islands', 'Count the Islands', 'Medium', ['graphs', 'nested'],
    'Read r and c, then r lines of c characters, each 0 (water) or 1 (land). Land cells touching up, down, left or right belong to the same island. Print the number of islands.\n\nInput:\nr c\nr lines like 11000\nOutput: the number of islands\n\nTip: start a BFS or DFS from every land cell you have not visited yet.',
    islands, ['4 5\n11000\n11000\n00100\n00011\n', '1 1\n0\n', '1 1\n1\n', '3 3\n101\n010\n101\n', '2 4\n1111\n1111\n'])

def subsets(s):
    l = lines(s); a = ints(l[1]); t = int(l[2]); n = len(a); cnt = 0
    def go(i, total):
        nonlocal cnt
        if i == n:
            cnt += total == t; return
        go(i + 1, total + a[i]); go(i + 1, total)
    go(0, 0)
    return f"{cnt}\n"
add('subset-sum-count', 'Count Subsets with a Sum', 'Hard', ['backtracking', 'recursion'],
    'Read n, then n positive integers, then a target t. Count how many subsets (choices of some of the n positions, possibly none) have elements adding up exactly to t. Equal values at different positions count as different choices.\n\nInput:\nn (1 ≤ n ≤ 18)\na1 … an\nt\nOutput: the number of subsets\n\nTip: for every element decide "take it" or "leave it" with recursion (backtracking).',
    subsets, [arr_input([1, 2, 3]) + '3\n', arr_input([5]) + '5\n', arr_input([5]) + '0\n', arr_input([1, 1, 1, 1]) + '2\n', arr_input([2, 4, 6, 10]) + '16\n', arr_input(list(range(1, 19))) + '50\n'])

def bank(s):
    l = lines(s); bal = 0; out = []
    for cmd in l[1:]:
        p = cmd.split()
        if p[0] == 'deposit': bal += int(p[1])
        elif p[0] == 'withdraw':
            x = int(p[1])
            if x > bal: out.append('Insufficient funds')
            else: bal -= x
        elif p[0] == 'balance': out.append(str(bal))
    return '\n'.join(out) + '\n'
add('bank-account', 'Bank Account', 'Easy', ['oop', 'conditionals'],
    'Model a bank account (a class with a balance and deposit / withdraw / balance methods is a good design). The balance starts at 0. Read q, then q commands: "deposit x", "withdraw x" and "balance". A withdrawal larger than the balance prints "Insufficient funds" and changes nothing; "balance" prints the current balance.\n\nInput:\nq\nq commands\nOutput: one line for every "balance" and every refused withdrawal',
    bank, ['4\ndeposit 100\nwithdraw 30\nbalance\nwithdraw 100\n', '1\nbalance\n', '5\nwithdraw 1\ndeposit 5\nwithdraw 5\nbalance\nbalance\n', '6\ndeposit 50\ndeposit 25\nwithdraw 75\nbalance\nwithdraw 1\nbalance\n'])

def bubble_passes(s):
    a = ints(lines(s)[1]); swaps = 0
    for i in range(len(a)):
        for j in range(len(a) - 1 - i):
            if a[j] > a[j + 1]: a[j], a[j + 1] = a[j + 1], a[j]; swaps += 1
    return f"{swaps}\n"
add('count-swaps', 'Count Bubble Sort Swaps', 'Medium', ['sorting', 'nested'],
    'Bubble sort repeatedly swaps neighbouring elements that are in the wrong order. Read n and n integers and print how many swaps bubble sort makes to sort them in increasing order (equal elements are never swapped).\n\nInput:\nn (1 ≤ n ≤ 2000)\na1 … an\nOutput: the number of swaps',
    bubble_passes, [arr_input([3, 2, 1]), arr_input([1, 2, 3]), arr_input([5]), arr_input([2, 1, 2, 1]), arr_input([random.randint(0, 50) for _ in range(200)])])

# ---------------- write ----------------
ids = [p['id'] for p in P]
assert len(ids) == len(set(ids)), 'duplicate ids'
for p in P:
    assert len(p['tests']) >= 4, p['id']
    for t in p['tests']: assert t['output'].strip() != '' or p['id'] in ('queue-commands',), (p['id'], t)
out = os.path.join(os.path.dirname(__file__), '..', '..', 'src', 'data', 'challenges.ts')
os.makedirs(os.path.dirname(out), exist_ok=True)
with open(out, 'w') as f:
    f.write('// GENERATED by frontend/scripts/challenges/build.py: do not edit by hand.\n')
    f.write('// Every expected output was produced by running a reference solution on the input, so the tests are verified.\n')
    f.write("import type { Difficulty } from '../types/question';\n")
    f.write('export interface ChallengeTest { input: string; output: string }\n')
    f.write('export interface Challenge { id: string; title: string; difficulty: Difficulty; topics: string[]; statement: string; tests: ChallengeTest[]; examples: number }\n')
    f.write('export const CHALLENGES: Challenge[] = ' + json.dumps(P, indent=1, ensure_ascii=False) + ';\n')
print(f'wrote {len(P)} challenges to {os.path.normpath(out)}')
