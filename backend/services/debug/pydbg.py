# ByteRush Python debugger driver: runs the learner's program under bdb (Python's own debugger framework) and talks to the
# ByteRush server over two extra pipes: events out on fd EVT, commands in on fd CMD (one per line, fields separated by tabs).
# Only files inside the project folder are ever stopped in; the standard library is stepped over.
import bdb, sys, os, json, threading, queue, traceback, types, reprlib

EVT_FD, CMD_FD, ROOT, MAIN = int(sys.argv[1]), int(sys.argv[2]), os.path.realpath(sys.argv[3]), sys.argv[4]
STOP_ON_ENTRY = len(sys.argv) > 5 and sys.argv[5] == '1'
evt = os.fdopen(EVT_FD, 'w', buffering=1, encoding='utf-8')
cmd_in = os.fdopen(CMD_FD, 'r', buffering=1, encoding='utf-8')
lock = threading.Lock()

def send(o):
    with lock:
        evt.write(json.dumps(o) + '\n'); evt.flush()

short = reprlib.Repr(); short.maxstring = 160; short.maxother = 160; short.maxlist = 12; short.maxdict = 10; short.maxtuple = 12; short.maxset = 12; short.maxlevel = 2
def rel(path):
    try: return os.path.relpath(os.path.realpath(path), ROOT).replace(os.sep, '/')
    except Exception: return path

commands = queue.Queue()
def reader():
    for line in cmd_in:
        parts = line.rstrip('\n').split('\t')
        if parts[0] == 'pause': dbg.pause_requested = True
        elif parts[0] == 'bp': dbg.set_file_breaks(parts[1], parts[2] if len(parts) > 2 else '')
        else: commands.put(parts)
    os._exit(0)  # the server went away

class Dbg(bdb.Bdb):
    def __init__(self):
        super().__init__()
        self.pause_requested = False
        self.refs = {}
        self.entry = STOP_ON_ENTRY
        self.cur_stack = []

    def mine(self, frame):
        f = frame.f_code.co_filename
        if f.startswith('<'): return False
        return os.path.realpath(f).startswith(ROOT + os.sep)

    # Never stop outside the learner's files; Pause stops at the next line of their code.
    def stop_here(self, frame):
        if not self.mine(frame): return False
        if self.pause_requested: return True
        return super().stop_here(frame)
    def break_anywhere(self, frame):
        return self.mine(frame) or super().break_anywhere(frame)
    # bdb stops tracing when nothing is set; we keep tracing so Pause and new breakpoints always work.
    def set_continue(self):
        self._set_stopinfo(self.botframe, None, -1)

    def set_file_breaks(self, file, lines):
        path = os.path.join(ROOT, *file.split('/'))
        canon = self.canonic(path)
        for ln in list(self.get_file_breaks(canon)): self.clear_break(canon, ln)
        for ln in [int(x) for x in lines.split(',') if x.strip().isdigit()]:
            self.set_break(canon, ln)  # returns an error text for lines past the end; those are simply ignored

    def user_line(self, frame):
        if self.entry is not None:  # the very first line of the program
            first_entry = self.entry; self.entry = None
            if first_entry: reason = 'entry'
            elif self.break_here(frame): reason = 'breakpoint'
            else: self.set_continue(); return  # run until a breakpoint (or Pause)
        elif self.pause_requested: reason = 'pause'
        elif self.break_here(frame): reason = 'breakpoint'
        else: reason = 'step'
        self.pause_requested = False
        self.interaction(frame, reason)

    # ---- variables ----
    def ref(self, v):
        if isinstance(v, (list, tuple, dict, set, frozenset)) and len(v) > 0: pass
        elif hasattr(v, '__dict__') and not isinstance(v, (type, types.ModuleType, types.FunctionType, types.BuiltinFunctionType, types.MethodType)) and vars(v): pass
        else: return None
        rid = str(len(self.refs) + 1); self.refs[rid] = v; return rid
    def describe(self, name, v):
        try: val = short.repr(v)
        except Exception: val = '<unprintable>'
        t = type(v).__name__
        if isinstance(v, (list, tuple, dict, set, frozenset, str)): t = f'{t} ({len(v)})' if not isinstance(v, str) else t
        return {'name': str(name), 'value': val, 'type': t, 'ref': self.ref(v)}
    def children(self, rid):
        v = self.refs.get(rid)
        if v is None: return []
        out = []
        if isinstance(v, dict): items = [(short.repr(k), x) for k, x in list(v.items())[:200]]
        elif isinstance(v, (list, tuple)): items = [(f'[{i}]', x) for i, x in enumerate(v[:200])]
        elif isinstance(v, (set, frozenset)): items = [(f'·{i}', x) for i, x in enumerate(list(v)[:200])]
        else: items = [(k, x) for k, x in list(vars(v).items())[:200] if not k.startswith('__')]
        for k, x in items: out.append(self.describe(k, x))
        return out
    def scope_vars(self, d, is_module):
        out = []
        for k, v in d.items():
            if k.startswith('__') and k.endswith('__'): continue
            if is_module and isinstance(v, (types.ModuleType, types.FunctionType, type, types.BuiltinFunctionType)): continue
            out.append(self.describe(k, v))
        return out
    def scopes(self, index):
        if index >= len(self.cur_stack): return []
        f = self.cur_stack[index]
        if f.f_code.co_name == '<module>': return [{'name': 'Globals', 'vars': self.scope_vars(f.f_globals, True)}]
        return [{'name': 'Locals', 'vars': self.scope_vars(f.f_locals, False)}, {'name': 'Globals', 'vars': self.scope_vars(f.f_globals, True), 'lazy': False}]

    def interaction(self, frame, reason):
        self.refs = {}
        stack, _ = self.get_stack(frame, None)
        mine = [f for f, _ in reversed(stack) if self.mine(f)]
        self.cur_stack = mine
        frames = [{'name': '<module>' if f.f_code.co_name == '<module>' else f.f_code.co_name, 'file': rel(f.f_code.co_filename), 'line': f.f_lineno} for f in mine]
        send({'event': 'paused', 'reason': reason, 'file': rel(frame.f_code.co_filename), 'line': frame.f_lineno, 'frames': frames, 'scopes': self.scopes(0)})
        while True:
            parts = commands.get()
            op = parts[0]
            if op == 'continue': self.set_continue(); return
            if op == 'next': self.set_next(frame); return
            if op == 'stepIn': self.set_step(); return
            if op == 'stepOut': self.set_return(frame); return
            if op == 'vars': send({'event': 'vars', 'req': parts[1], 'vars': self.children(parts[2])})
            elif op == 'scopes': send({'event': 'scopes', 'req': parts[1], 'scopes': self.scopes(int(parts[2]))})

dbg = Dbg()
threading.Thread(target=reader, daemon=True).start()
main_path = os.path.join(ROOT, *MAIN.split('/'))
sys.argv = [main_path]
sys.path.insert(0, os.path.dirname(main_path))
try:
    with open(main_path, encoding='utf-8') as fh: src = fh.read()
    code = compile(src, main_path, 'exec')
except SyntaxError as e:
    send({'event': 'error', 'kind': 'syntax', 'message': f'{type(e).__name__}: {e.msg}', 'file': rel(e.filename or main_path), 'line': e.lineno or 1})
    sys.exit(1)
send({'event': 'ready'})
globs = {'__name__': '__main__', '__file__': main_path, '__builtins__': __builtins__}
code_exit = 0
try:
    dbg.run(code, globs, globs)
except SystemExit as e:
    code_exit = e.code if isinstance(e.code, int) else (0 if e.code is None else 1)
except bdb.BdbQuit:
    pass
except BaseException as e:
    sys.settrace(None)
    tb = [f for f in traceback.extract_tb(e.__traceback__) if os.path.realpath(f.filename).startswith(ROOT + os.sep)]
    sys.stderr.write('Traceback (most recent call last):\n' + ''.join(traceback.format_list(tb)) + ''.join(traceback.format_exception_only(type(e), e)))
    last = tb[-1] if tb else None
    send({'event': 'exception', 'message': ''.join(traceback.format_exception_only(type(e), e)).strip(), 'file': rel(last.filename) if last else MAIN, 'line': last.lineno if last else 1})
    code_exit = 1
sys.stdout.flush(); sys.stderr.flush()
os._exit(code_exit)
