// ByteRush Java debugger driver. Launches the learner's program in a second JVM through JDI (the JDK's own debugger
// interface), sets breakpoints, steps, and reads variables. Commands come in on stdin (one per line, tab-separated);
// events go out on stdout as JSON lines. The program's own output is forwarded as "output" events.
// Usage: java JdiDriver <classDir> <mainClass> <stopOnEntry 0|1> <breakpoints "file|1,2;file2|3"> <files "a.java;b/c.java"> <jvmOptions>
import com.sun.jdi.*;
import com.sun.jdi.connect.*;
import com.sun.jdi.event.*;
import com.sun.jdi.request.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.*;

public class JdiDriver {
    static final PrintStream OUT = new PrintStream(new FileOutputStream(FileDescriptor.out), true, StandardCharsets.UTF_8);
    static final String[] EXCLUDE = {"java.*", "javax.*", "jdk.*", "sun.*", "com.sun.*", "kotlin.*"};
    static VirtualMachine vm;
    static String mainClass;
    static boolean stopOnEntry;
    static final Map<String, List<Integer>> breaks = new HashMap<>(); // project file -> lines
    static final Map<String, List<BreakpointRequest>> bpReqs = new HashMap<>();
    static final List<String> files = new ArrayList<>();
    static final Map<String, Value> refs = new HashMap<>();
    static int refSeq = 0;
    static volatile ThreadReference paused; // suspended thread we report on
    static List<StackFrame> frames = new ArrayList<>();
    static BreakpointRequest entryReq;

    // ---------- JSON ----------
    static String q(String s) {
        if (s == null) return "null";
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': b.append("\\r"); break;
                case '\t': b.append("\\t"); break;
                default: if (c < 0x20) b.append(String.format("\\u%04x", (int) c)); else b.append(c);
            }
        }
        return b.append('"').toString();
    }
    static synchronized void send(String json) { OUT.println(json); OUT.flush(); }

    // ---------- files <-> classes ----------
    static String fileOf(ReferenceType t) {
        try {
            String sp = t.sourcePaths(null).get(0).replace('\\', '/');
            for (String f : files) if (f.equals(sp)) return f;
            for (String f : files) if (f.endsWith("/" + sp) || sp.endsWith("/" + f)) return f;
            String sn = t.sourceName();
            for (String f : files) if (f.equals(sn) || f.endsWith("/" + sn)) return f;
        } catch (AbsentInformationException | IndexOutOfBoundsException e) { /* no source info */ }
        return null;
    }
    static String fileOf(Location l) { return fileOf(l.declaringType()); }

    static void applyBreaks(ReferenceType t) {
        String f = fileOf(t);
        if (f == null) return;
        EventRequestManager erm = vm.eventRequestManager();
        for (int line : breaks.getOrDefault(f, List.of())) {
            try {
                for (Location loc : t.locationsOfLine(line)) {
                    BreakpointRequest r = erm.createBreakpointRequest(loc);
                    r.setSuspendPolicy(EventRequest.SUSPEND_ALL); r.enable();
                    bpReqs.computeIfAbsent(f, k -> new ArrayList<>()).add(r);
                    break;
                }
            } catch (AbsentInformationException e) { /* compiled without -g */ }
        }
    }
    static void setBreaks(String file, String list) {
        EventRequestManager erm = vm.eventRequestManager();
        for (BreakpointRequest r : bpReqs.getOrDefault(file, List.of())) erm.deleteEventRequest(r);
        bpReqs.remove(file);
        List<Integer> lines = new ArrayList<>();
        for (String s : list.split(",")) { try { if (!s.isBlank()) lines.add(Integer.parseInt(s.trim())); } catch (NumberFormatException e) { /* skip */ } }
        breaks.put(file, lines);
        for (ReferenceType t : vm.allClasses()) if (file.equals(fileOf(t))) applyBreaks(t);
    }

    // ---------- values ----------
    static String typeName(Value v) { return v == null ? "null" : v.type().name().replaceAll("^java\\.lang\\.", ""); }
    static String preview(Value v) {
        if (v == null) return "null";
        if (v instanceof StringReference) { String s = ((StringReference) v).value(); return q(s.length() > 160 ? s.substring(0, 160) + "…" : s).replace("\\\"", "\""); }
        if (v instanceof CharValue) return "'" + ((CharValue) v).value() + "'";
        if (v instanceof PrimitiveValue) return v.toString();
        if (v instanceof ArrayReference) {
            ArrayReference a = (ArrayReference) v;
            StringBuilder b = new StringBuilder("{");
            int n = Math.min(a.length(), 12);
            for (int i = 0; i < n; i++) { if (i > 0) b.append(", "); Value x = a.getValue(i); b.append(x instanceof ObjectReference && !(x instanceof StringReference) ? typeName(x) : preview(x)); }
            if (a.length() > n) b.append(", …");
            return b.append("}").toString();
        }
        if (v instanceof ObjectReference) {
            ObjectReference o = (ObjectReference) v;
            Field f = o.referenceType().fieldByName("value"); // Integer, Long, Double, Character, Boolean ...
            if (f != null && o.referenceType().name().startsWith("java.lang.") && !(o.getValue(f) instanceof ArrayReference)) return preview(o.getValue(f));
            Field size = o.referenceType().fieldByName("size");
            if (size != null && o.getValue(size) instanceof IntegerValue) return typeName(v) + " (size " + o.getValue(size) + ")";
            return typeName(v);
        }
        return v.toString();
    }
    static String describe(String name, Value v) {
        String ref = "null";
        boolean expandable;
        if (v instanceof ArrayReference) expandable = ((ArrayReference) v).length() > 0;
        else if (v instanceof ObjectReference && !(v instanceof StringReference)) {
            ReferenceType t = ((ObjectReference) v).referenceType();
            boolean boxed = t.name().startsWith("java.lang.") && t.fieldByName("value") != null; // Integer, Double, ... show their value instead
            expandable = !boxed && !t.allFields().isEmpty();
        } else expandable = false;
        if (expandable) { String id = String.valueOf(++refSeq); refs.put(id, v); ref = q(id); }
        String type = v instanceof ArrayReference ? typeName(v).replace("[]", "[" + ((ArrayReference) v).length() + "]") : typeName(v);
        return "{\"name\":" + q(name) + ",\"value\":" + q(preview(v)) + ",\"type\":" + q(type) + ",\"ref\":" + ref + "}";
    }
    static String children(String id) {
        Value v = refs.get(id);
        List<String> out = new ArrayList<>();
        if (v instanceof ArrayReference) {
            ArrayReference a = (ArrayReference) v;
            for (int i = 0; i < Math.min(a.length(), 200); i++) out.add(describe("[" + i + "]", a.getValue(i)));
        } else if (v instanceof ObjectReference) {
            ObjectReference o = (ObjectReference) v;
            for (Field f : o.referenceType().allFields()) { if (f.isStatic() || out.size() >= 200) continue; out.add(describe(f.name(), o.getValue(f))); }
        }
        return "[" + String.join(",", out) + "]";
    }
    static String scopes(int index) {
        if (paused == null || index >= frames.size()) return "[]";
        StackFrame f = frames.get(index);
        List<String> locals = new ArrayList<>();
        try { for (LocalVariable lv : f.visibleVariables()) locals.add(describe(lv.name(), f.getValue(lv))); } catch (AbsentInformationException e) { /* no -g */ } catch (Exception e) { /* frame gone */ }
        String s = "[{\"name\":\"Locals\",\"vars\":[" + String.join(",", locals) + "]}";
        try {
            ObjectReference self = f.thisObject();
            if (self != null) s += ",{\"name\":\"this\",\"vars\":[" + describe("this", self) + "]}";
            List<String> statics = new ArrayList<>();
            ReferenceType t = f.location().declaringType();
            for (Field fl : t.fields()) if (fl.isStatic() && !fl.isSynthetic() && !fl.name().startsWith("$")) statics.add(describe(fl.name(), t.getValue(fl)));
            if (!statics.isEmpty()) s += ",{\"name\":\"Static\",\"vars\":[" + String.join(",", statics) + "]}";
        } catch (Exception e) { /* ignore */ }
        return s + "]";
    }

    // ---------- pausing ----------
    static void reportPause(ThreadReference t, String reason, String extra) {
        paused = t; refs.clear(); refSeq = 0; frames = new ArrayList<>();
        List<String> fr = new ArrayList<>();
        try {
            for (StackFrame f : t.frames()) {
                String file = fileOf(f.location());
                if (file == null) continue;
                frames.add(f);
                fr.add("{\"name\":" + q(f.location().method().name()) + ",\"file\":" + q(file) + ",\"line\":" + f.location().lineNumber() + "}");
            }
        } catch (IncompatibleThreadStateException e) { /* not suspended */ }
        if (frames.isEmpty()) { // paused inside library code with nothing of ours on the stack: keep going
            step(t, StepRequest.STEP_OUT); return;
        }
        Location top = frames.get(0).location();
        send("{\"event\":\"paused\",\"reason\":" + q(reason) + ",\"file\":" + q(fileOf(top)) + ",\"line\":" + top.lineNumber() + ",\"frames\":[" + String.join(",", fr) + "],\"scopes\":" + scopes(0) + extra + "}");
    }
    static void step(ThreadReference t, int depth) {
        EventRequestManager erm = vm.eventRequestManager();
        for (StepRequest r : new ArrayList<>(erm.stepRequests())) erm.deleteEventRequest(r);
        StepRequest r = erm.createStepRequest(t, StepRequest.STEP_LINE, depth);
        for (String ex : EXCLUDE) r.addClassExclusionFilter(ex);
        r.addCountFilter(1); r.setSuspendPolicy(EventRequest.SUSPEND_ALL); r.enable();
        paused = null; vm.resume();
    }
    static ThreadReference mainThread() {
        for (ThreadReference t : vm.allThreads()) if (t.name().equals("main")) return t;
        return vm.allThreads().isEmpty() ? null : vm.allThreads().get(0);
    }

    static void pump(InputStream in, String stream) {
        Thread th = new Thread(() -> {
            byte[] buf = new byte[4096];
            try { int n; while ((n = in.read(buf)) > 0) send("{\"event\":\"output\",\"stream\":" + q(stream) + ",\"text\":" + q(new String(buf, 0, n, StandardCharsets.UTF_8)) + "}"); } catch (IOException e) { /* closed */ }
        });
        th.setDaemon(true); th.start();
    }

    public static void main(String[] args) throws Exception {
        String classDir = args[0]; mainClass = args[1]; stopOnEntry = "1".equals(args[2]);
        for (String item : args[3].split(";")) { if (item.isEmpty()) continue; String[] p = item.split("\\|", -1); List<Integer> ls = new ArrayList<>(); for (String s : p[1].split(",")) if (!s.isBlank()) ls.add(Integer.parseInt(s.trim())); breaks.put(p[0], ls); }
        for (String f : args[4].split(";")) if (!f.isEmpty()) files.add(f);
        String jvmOpts = args.length > 5 ? args[5] : "";

        LaunchingConnector lc = Bootstrap.virtualMachineManager().defaultConnector();
        Map<String, Connector.Argument> ca = lc.defaultArguments();
        ca.get("main").setValue(mainClass);
        ca.get("options").setValue("-cp \"" + classDir + "\" " + jvmOpts);
        try { vm = lc.launch(ca); }
        catch (Exception e) { send("{\"event\":\"error\",\"message\":" + q("Could not start the Java debugger: " + e.getMessage()) + "}"); System.exit(1); return; }
        Process p = vm.process();
        pump(p.getInputStream(), "stdout"); pump(p.getErrorStream(), "stderr");
        // The program's input: everything the server sends before the line "\u0000END" on our stdin goes to the program.
        BufferedReader cmd = new BufferedReader(new InputStreamReader(System.in, StandardCharsets.UTF_8));
        Writer progIn = new OutputStreamWriter(p.getOutputStream(), StandardCharsets.UTF_8);
        String line;
        while ((line = cmd.readLine()) != null && !line.equals("\u0000END")) { progIn.write(line); progIn.write('\n'); }
        progIn.close();

        EventRequestManager erm = vm.eventRequestManager();
        Set<String> sources = new HashSet<>();
        for (String f : files) sources.add(f.substring(f.lastIndexOf('/') + 1));
        for (String s : sources) { ClassPrepareRequest r = erm.createClassPrepareRequest(); r.addSourceNameFilter(s); r.setSuspendPolicy(EventRequest.SUSPEND_ALL); r.enable(); }
        ExceptionRequest exr = erm.createExceptionRequest(null, false, true); exr.setSuspendPolicy(EventRequest.SUSPEND_ALL); exr.enable();

        Thread events = new Thread(() -> {
            try {
                while (true) {
                    EventSet set = vm.eventQueue().remove();
                    boolean resume = true;
                    for (Event ev : set) {
                        if (ev instanceof ClassPrepareEvent) {
                            ReferenceType t = ((ClassPrepareEvent) ev).referenceType();
                            applyBreaks(t);
                            if (stopOnEntry && t.name().equals(mainClass)) {
                                for (Method m : t.methodsByName("main")) {
                                    try { Location loc = m.allLineLocations().get(0); entryReq = erm.createBreakpointRequest(loc); entryReq.setSuspendPolicy(EventRequest.SUSPEND_ALL); entryReq.enable(); } catch (Exception e) { /* no line info */ }
                                    break;
                                }
                            }
                        } else if (ev instanceof BreakpointEvent) {
                            BreakpointEvent be = (BreakpointEvent) ev;
                            boolean entry = be.request() == entryReq;
                            if (entry) { erm.deleteEventRequest(entryReq); entryReq = null; }
                            reportPause(be.thread(), entry ? "entry" : "breakpoint", ""); resume = false;
                        } else if (ev instanceof StepEvent) {
                            erm.deleteEventRequest(ev.request());
                            reportPause(((StepEvent) ev).thread(), "step", ""); resume = false;
                        } else if (ev instanceof ExceptionEvent) {
                            ExceptionEvent ee = (ExceptionEvent) ev;
                            String msg = ee.exception().referenceType().name();
                            try { Value m = ee.exception().getValue(ee.exception().referenceType().fieldByName("detailMessage")); if (m instanceof StringReference) msg += ": " + ((StringReference) m).value(); } catch (Exception e) { /* no message */ }
                            reportPause(ee.thread(), "exception", ",\"message\":" + q(msg)); resume = false;
                        } else if (ev instanceof VMDeathEvent || ev instanceof VMDisconnectEvent) {
                            int code = 0;
                            try { code = p.waitFor(); } catch (InterruptedException e) { /* ignore */ }
                            Thread.sleep(150); // let the output pumps finish
                            send("{\"event\":\"exited\",\"code\":" + code + "}");
                            System.exit(0);
                        }
                    }
                    if (resume) set.resume();
                }
            } catch (VMDisconnectedException e) { send("{\"event\":\"exited\",\"code\":0}"); System.exit(0); }
            catch (InterruptedException e) { System.exit(0); }
        });
        events.setDaemon(true); events.start();
        send("{\"event\":\"ready\"}");

        while ((line = cmd.readLine()) != null) {
            String[] c = line.split("\t", -1);
            try {
                switch (c[0]) {
                    case "continue": if (paused != null) { paused = null; vm.resume(); } break;
                    case "next": if (paused != null) step(paused, StepRequest.STEP_OVER); break;
                    case "stepIn": if (paused != null) step(paused, StepRequest.STEP_INTO); break;
                    case "stepOut": if (paused != null) step(paused, StepRequest.STEP_OUT); break;
                    case "pause": if (paused == null) { vm.suspend(); ThreadReference t = mainThread(); if (t != null) reportPause(t, "pause", ""); } break;
                    case "bp": setBreaks(c[1], c.length > 2 ? c[2] : ""); break;
                    case "vars": send("{\"event\":\"vars\",\"req\":" + q(c[1]) + ",\"vars\":" + children(c[2]) + "}"); break;
                    case "scopes": send("{\"event\":\"scopes\",\"req\":" + q(c[1]) + ",\"scopes\":" + scopes(Integer.parseInt(c[2])) + "}"); break;
                    default: break;
                }
            } catch (VMDisconnectedException e) { break; }
            catch (Exception e) { if (c[0].equals("vars") || c[0].equals("scopes")) send("{\"event\":" + q(c[0]) + ",\"req\":" + q(c[1]) + ",\"" + c[0] + "\":[],\"error\":" + q(String.valueOf(e.getMessage())) + "}"); }
        }
        try { vm.exit(1); } catch (Exception e) { /* gone */ }
        System.exit(0);
    }
}
