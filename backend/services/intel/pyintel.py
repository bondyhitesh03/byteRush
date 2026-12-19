# Project Intelligence: Python analyzer. Reads a JSON list of file paths on stdin and prints one JSON object per file.
# Uses only Python's own compiler tooling: ast (the syntax tree) and symtable (the compiler's scope table, which knows
# exactly which names are local, global, parameters, imported, assigned or only referenced). Nothing is executed.
import ast, builtins, hashlib, json, sys, symtable

BUILTINS = set(dir(builtins)) | {'__file__', '__name__', '__doc__', '__spec__', '__loader__', '__package__', '__builtins__', '__path__', '__annotations__', '__dict__', '__class__'}
STDLIB = sorted(getattr(sys, 'stdlib_module_names', ()))
RISKY = {
    'eval': 'eval() runs a string as code. If any part comes from input, it can run anything.',
    'exec': 'exec() runs a string as code. If any part comes from input, it can run anything.',
    'os.system': 'os.system() runs a shell command; building it from input allows command injection.',
    'pickle.loads': 'pickle.loads() can run code while loading untrusted data.',
    'pickle.load': 'pickle.load() can run code while loading untrusted data.',
    'marshal.loads': 'marshal.loads() is unsafe for untrusted data.',
}

def dotted(node):
    parts = []
    while isinstance(node, ast.Attribute):
        parts.append(node.attr); node = node.value
    if isinstance(node, ast.Name):
        parts.append(node.id); return '.'.join(reversed(parts))
    return None

def complexity(fn):
    c = 1
    for n in ast.walk(fn):
        if n is not fn and isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef, ast.Lambda, ast.ClassDef)):
            continue
        if isinstance(n, (ast.If, ast.For, ast.AsyncFor, ast.While, ast.ExceptHandler, ast.IfExp, ast.Assert)):
            c += 1
        elif isinstance(n, ast.BoolOp):
            c += len(n.values) - 1
        elif isinstance(n, ast.comprehension):
            c += 1 + len(n.ifs)
        elif hasattr(ast, 'match_case') and isinstance(n, ast.match_case):
            c += 1
    return c

def body_hash(fn):
    # The shape of the body without names or positions: two functions with the same hash do the same thing.
    class Strip(ast.NodeTransformer):
        def visit_Name(self, n): return ast.copy_location(ast.Name(id='_', ctx=n.ctx), n)
        def visit_arg(self, n): n.arg = '_'; n.annotation = None; return n
    try:
        body = [Strip().visit(ast.parse(ast.unparse(s))) for s in fn.body]
        return hashlib.md5(''.join(ast.dump(b, annotate_fields=False) for b in body).encode()).hexdigest()[:16]
    except Exception:
        return None

def params(fn):
    a = fn.args; out = []
    for x in getattr(a, 'posonlyargs', []) + a.args: out.append(x.arg)
    if a.vararg: out.append('*' + a.vararg.arg)
    for x in a.kwonlyargs: out.append(x.arg)
    if a.kwarg: out.append('**' + a.kwarg.arg)
    return out

def unreachable(body, diags):
    for i, s in enumerate(body):
        if isinstance(s, (ast.Return, ast.Raise, ast.Continue, ast.Break)) and i + 1 < len(body):
            nxt = body[i + 1]
            diags.append({'line': nxt.lineno, 'severity': 'medium', 'rule': 'unreachable', 'source': 'parser',
                          'message': f'This code can never run: the line before it always leaves with "{type(s).__name__.lower()}".'})
            break
    for s in body:
        for field in ('body', 'orelse', 'finalbody'):
            sub = getattr(s, field, None)
            if isinstance(sub, list) and sub and isinstance(sub[0], ast.stmt): unreachable(sub, diags)
        for h in getattr(s, 'handlers', []) or []: unreachable(h.body, diags)

def analyse(path):
    src = open(path, encoding='utf-8', errors='replace').read()
    out = {'path': path, 'lines': src.count('\n') + 1, 'imports': [], 'symbols': [], 'calls': [], 'refs': [], 'news': [], 'diags': [], 'entry': False, 'doc': ''}
    try:
        tree = ast.parse(src, filename=path)
    except SyntaxError as e:
        out['parseError'] = {'line': e.lineno or 1, 'message': e.msg}
        out['diags'].append({'line': e.lineno or 1, 'severity': 'critical', 'rule': 'syntax', 'source': 'compiler', 'message': f'Syntax error: {e.msg}.'})
        return out
    out['doc'] = (ast.get_docstring(tree) or '').strip().split('\n')[0][:200]
    classes = {}

    def visit(node, parent_cls=None, parent_fn=None):
        for n in ast.iter_child_nodes(node):
            if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)):
                kind = 'method' if parent_cls else 'function'
                qual = f'{parent_cls}.{n.name}' if parent_cls else (f'{parent_fn}.{n.name}' if parent_fn else n.name)
                ret = ast.unparse(n.returns) if n.returns is not None else ''
                if not ret and any(isinstance(x, ast.Return) and x.value is not None for x in ast.walk(n)): ret = '(returns a value)'
                out['symbols'].append({'name': n.name, 'qual': qual, 'kind': kind, 'line': n.lineno, 'endLine': getattr(n, 'end_lineno', n.lineno),
                    'params': params(n), 'returns': ret, 'parent': parent_cls or parent_fn or '', 'scope': 'class' if parent_cls else ('local' if parent_fn else 'global'),
                    'complexity': complexity(n), 'doc': (ast.get_docstring(n) or '').strip().split('\n')[0][:160],
                    'decorators': [ast.unparse(d) for d in n.decorator_list][:4], 'hash': body_hash(n) if len(n.body) >= 4 else None, 'stmts': len(n.body)})
                visit(n, None, qual)
            elif isinstance(n, ast.ClassDef):
                qual = n.name if not parent_fn else f'{parent_fn}.{n.name}'
                classes[n.name] = n
                out['symbols'].append({'name': n.name, 'qual': qual, 'kind': 'class', 'line': n.lineno, 'endLine': getattr(n, 'end_lineno', n.lineno),
                    'bases': [ast.unparse(b) for b in n.bases], 'scope': 'global' if not parent_fn else 'local', 'doc': (ast.get_docstring(n) or '').strip().split('\n')[0][:160]})
                visit(n, n.name, parent_fn)
            else:
                if isinstance(n, ast.Call):
                    name = dotted(n.func) if not isinstance(n.func, ast.Attribute) else n.func.attr
                    recv = dotted(n.func.value) if isinstance(n.func, ast.Attribute) else ''
                    full = dotted(n.func) or ''
                    if name:
                        out['calls'].append({'name': name, 'recv': recv or '', 'full': full, 'line': n.lineno, 'from': parent_fn or (parent_cls or '')})
                    if full in RISKY or (full in ('subprocess.run', 'subprocess.call', 'subprocess.Popen', 'subprocess.check_output') and any(k.arg == 'shell' and isinstance(k.value, ast.Constant) and k.value.value is True for k in n.keywords)) \
                            or (full == 'yaml.load' and not any(k.arg == 'Loader' for k in n.keywords)):
                        why = RISKY.get(full, 'shell=True runs the command through a shell: input in it allows command injection.' if full.startswith('subprocess') else 'yaml.load without a safe Loader can build arbitrary objects.')
                        out['diags'].append({'line': n.lineno, 'severity': 'high', 'rule': 'security', 'source': 'analysis', 'message': f'Potential security risk: {full}(). {why}'})
                elif isinstance(n, (ast.Import, ast.ImportFrom)):
                    if isinstance(n, ast.Import):
                        for a in n.names:
                            out['imports'].append({'module': a.name, 'names': [], 'alias': a.asname or a.name.split('.')[0], 'level': 0, 'line': n.lineno, 'bound': [a.asname or a.name.split('.')[0]]})
                    else:
                        out['imports'].append({'module': n.module or '', 'names': [a.name for a in n.names], 'level': n.level or 0, 'line': n.lineno,
                                               'bound': [a.asname or a.name for a in n.names if a.name != '*'], 'aliases': {(a.asname or a.name): a.name for a in n.names}})
                elif isinstance(n, ast.Name) and isinstance(n.ctx, ast.Load):
                    out['refs'].append([n.id, n.lineno])
                elif isinstance(n, ast.Attribute) and isinstance(n.ctx, ast.Load):
                    out['refs'].append([n.attr, n.lineno])
                elif isinstance(n, (ast.Assign, ast.AnnAssign)) and parent_fn is None and parent_cls is None:
                    targets = n.targets if isinstance(n, ast.Assign) else [n.target]
                    for t in targets:
                        for x in ast.walk(t):
                            if isinstance(x, ast.Name):
                                out['symbols'].append({'name': x.id, 'qual': x.id, 'kind': 'constant' if x.id.isupper() else 'variable', 'line': n.lineno, 'endLine': n.lineno, 'scope': 'global'})
                elif isinstance(n, ast.If) and parent_fn is None:
                    t = n.test
                    if isinstance(t, ast.Compare) and isinstance(t.left, ast.Name) and t.left.id == '__name__': out['entry'] = True
                visit(n, parent_cls, parent_fn)
    visit(tree)
    unreachable(tree.body, out['diags'])
    for s in ast.walk(tree):
        if isinstance(s, (ast.FunctionDef, ast.AsyncFunctionDef)): unreachable(s.body, out['diags'])

    # Scope facts straight from the compiler's symbol table.
    try:
        top = symtable.symtable(src, path, 'exec')
        imported_unused = []
        defined_top = {s.get_name() for s in top.get_symbols() if s.is_assigned() or s.is_imported() or s.is_namespace()}
        star = any('*' in imp['names'] for imp in out['imports'])
        def walk(t, fn_line):
            for s in t.get_symbols():
                n = s.get_name()
                if t.get_type() == 'function':
                    if s.is_local() and s.is_assigned() and not s.is_referenced() and not s.is_parameter() and not n.startswith('_') and not s.is_global() and not s.is_nonlocal() and not s.is_namespace():
                        out['diags'].append({'line': fn_line, 'severity': 'low', 'rule': 'unused-variable', 'source': 'compiler', 'name': n, 'scopeName': t.get_name(),
                                             'message': f'Local variable "{n}" in {t.get_name()}() is assigned but never used.'})
                if s.is_referenced() and s.is_global() and not s.is_declared_global() and n not in defined_top and n not in BUILTINS and not star:
                    out['diags'].append({'line': fn_line, 'severity': 'high', 'rule': 'undefined', 'source': 'compiler', 'name': n,
                                         'message': f'"{n}" is used but never defined, imported or built in. It will fail with NameError when this line runs.'})
            for c in t.get_children(): walk(c, c.get_lineno())
        walk(top, 1)
        for imp in out['imports']:
            for b in imp['bound']:
                try:
                    sym = top.lookup(b)
                    if sym.is_imported() and not sym.is_referenced() and b != '*': imported_unused.append((b, imp['line']))
                except KeyError: pass
        refnames = {r[0] for r in out['refs']}
        for b, line in imported_unused:
            if b not in refnames:
                out['diags'].append({'line': line, 'severity': 'low', 'rule': 'unused-import', 'source': 'compiler', 'name': b, 'message': f'"{b}" is imported but never used in this file.'})
    except SyntaxError:
        pass
    # Report undefined names on the line they are used (symtable gives the scope, the tree gives the line).
    lines_of = {}
    for name, line in out['refs']: lines_of.setdefault(name, line)
    store_lines = {}  # (function line, name) -> first line that assigns it
    for fn in ast.walk(tree):
        if isinstance(fn, (ast.FunctionDef, ast.AsyncFunctionDef)):
            for x in ast.walk(fn):
                if isinstance(x, ast.Name) and isinstance(x.ctx, ast.Store): store_lines.setdefault((fn.lineno, x.id), x.lineno)
    for d in out['diags']:
        if d['rule'] == 'undefined' and d['name'] in lines_of: d['line'] = lines_of[d['name']]
        if d['rule'] == 'unused-variable': d['line'] = store_lines.get((d['line'], d['name']), d['line'])
    seen = set(); out['diags'] = [d for d in out['diags'] if not ((d['rule'], d.get('name'), d['line']) in seen or seen.add((d['rule'], d.get('name'), d['line'])))]
    if len(out['refs']) > 4000: out['refs'] = out['refs'][:4000]
    return out

def main():
    paths = json.load(sys.stdin)
    res = []
    for p in paths:
        try: res.append(analyse(p))
        except Exception as e: res.append({'path': p, 'error': str(e)[:300]})
    json.dump({'files': res, 'stdlib': STDLIB}, sys.stdout)

main()
