// Project Intelligence: Java analyzer. Parses the given .java files with the JDK's own compiler front end
// (javax.tools + com.sun.source.tree, the Compiler Tree API) and prints what it finds as JSON. It only parses: no class
// is compiled to a program, loaded or run. Arguments: the project folder, then the files (relative paths).
import com.sun.source.tree.*;
import com.sun.source.util.*;
import javax.tools.*;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.*;

public class JavaIntel {
    static StringBuilder J = new StringBuilder();
    static String q(String s) {
        if (s == null) return "\"\"";
        StringBuilder b = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"': b.append("\\\""); break;
                case '\\': b.append("\\\\"); break;
                case '\n': b.append("\\n"); break;
                case '\r': break;
                case '\t': b.append("\\t"); break;
                default: if (c < 0x20) b.append(String.format("\\u%04x", (int) c)); else b.append(c);
            }
        }
        return b.append('"').toString();
    }

    public static void main(String[] args) throws Exception {
        File root = new File(args[0]);
        JavaCompiler jc = ToolProvider.getSystemJavaCompiler();
        DiagnosticCollector<JavaFileObject> diags = new DiagnosticCollector<>();
        StandardJavaFileManager fm = jc.getStandardFileManager(diags, Locale.ENGLISH, StandardCharsets.UTF_8);
        List<File> files = new ArrayList<>();
        for (int i = 1; i < args.length; i++) files.add(new File(root, args[i]));
        JavacTask task = (JavacTask) jc.getTask(null, fm, diags, List.of("-proc:none"), null, fm.getJavaFileObjectsFromFiles(files));
        Iterable<? extends CompilationUnitTree> units = task.parse();
        SourcePositions pos = Trees.instance(task).getSourcePositions();
        J.append("{\"files\":[");
        boolean firstFile = true;
        for (CompilationUnitTree cu : units) {
            if (!firstFile) J.append(',');
            firstFile = false;
            String rel = root.toURI().relativize(new File(cu.getSourceFile().toUri()).toURI()).getPath();
            new FileScan(cu, pos, rel, diags).run();
        }
        J.append("]}");
        System.out.print(J);
    }

    static class FileScan extends TreePathScanner<Void, Void> {
        final CompilationUnitTree cu; final SourcePositions pos; final String rel; final DiagnosticCollector<JavaFileObject> diags;
        final List<String> symbols = new ArrayList<>(), calls = new ArrayList<>(), news = new ArrayList<>(), refs = new ArrayList<>(), imports = new ArrayList<>(), out = new ArrayList<>(), types = new ArrayList<>();
        final Deque<String> cls = new ArrayDeque<>(); final Deque<String> fn = new ArrayDeque<>();
        boolean entry = false;
        FileScan(CompilationUnitTree cu, SourcePositions pos, String rel, DiagnosticCollector<JavaFileObject> d) { this.cu = cu; this.pos = pos; this.rel = rel; this.diags = d; }
        long line(Tree t) { long p = pos.getStartPosition(cu, t); return p < 0 ? 1 : cu.getLineMap().getLineNumber(p); }
        long endLine(Tree t) { long p = pos.getEndPosition(cu, t); return p < 0 ? line(t) : cu.getLineMap().getLineNumber(p); }

        void run() {
            for (ImportTree it : cu.getImports()) {
                String name = it.getQualifiedIdentifier().toString();
                imports.add("{\"module\":" + q(name) + ",\"static\":" + it.isStatic() + ",\"line\":" + line(it) + "}");
            }
            scan(cu, null);
            String pkg = cu.getPackageName() == null ? "" : cu.getPackageName().toString();
            for (Diagnostic<? extends JavaFileObject> d : diags.getDiagnostics()) {
                if (d.getSource() == null || !d.getSource().toUri().equals(cu.getSourceFile().toUri())) continue;
                if (d.getKind() == Diagnostic.Kind.ERROR) out.add("{\"line\":" + Math.max(1, d.getLineNumber()) + ",\"severity\":\"critical\",\"rule\":\"syntax\",\"source\":\"compiler\",\"message\":" + q("Syntax error: " + d.getMessage(Locale.ENGLISH)) + "}");
            }
            J.append("{\"path\":").append(q(rel)).append(",\"package\":").append(q(pkg)).append(",\"lines\":").append(cu.getLineMap().getLineNumber(Math.max(0, pos.getEndPosition(cu, cu)))).append(",\"entry\":").append(entry)
             .append(",\"imports\":[").append(String.join(",", imports)).append("],\"symbols\":[").append(String.join(",", symbols))
             .append("],\"calls\":[").append(String.join(",", calls)).append("],\"news\":[").append(String.join(",", news))
             .append("],\"types\":[").append(String.join(",", types)).append("],\"refs\":[").append(String.join(",", refs.subList(0, Math.min(refs.size(), 4000))))
             .append("],\"diags\":[").append(String.join(",", out)).append("]}");
        }

        int complexity(Tree body) {
            int[] c = {1};
            if (body == null) return 1;
            new TreeScanner<Void, Void>() {
                public Void visitIf(IfTree t, Void v) { c[0]++; return super.visitIf(t, v); }
                public Void visitForLoop(ForLoopTree t, Void v) { c[0]++; return super.visitForLoop(t, v); }
                public Void visitEnhancedForLoop(EnhancedForLoopTree t, Void v) { c[0]++; return super.visitEnhancedForLoop(t, v); }
                public Void visitWhileLoop(WhileLoopTree t, Void v) { c[0]++; return super.visitWhileLoop(t, v); }
                public Void visitDoWhileLoop(DoWhileLoopTree t, Void v) { c[0]++; return super.visitDoWhileLoop(t, v); }
                public Void visitCase(CaseTree t, Void v) { if (!t.getExpressions().isEmpty()) c[0]++; return super.visitCase(t, v); }
                public Void visitCatch(CatchTree t, Void v) { c[0]++; return super.visitCatch(t, v); }
                public Void visitConditionalExpression(ConditionalExpressionTree t, Void v) { c[0]++; return super.visitConditionalExpression(t, v); }
                public Void visitBinary(BinaryTree t, Void v) { if (t.getKind() == Tree.Kind.CONDITIONAL_AND || t.getKind() == Tree.Kind.CONDITIONAL_OR) c[0]++; return super.visitBinary(t, v); }
                public Void visitLambdaExpression(LambdaExpressionTree t, Void v) { return null; }
                public Void visitClass(ClassTree t, Void v) { return null; }
            }.scan(body, null);
            return c[0];
        }
        void unreachable(List<? extends StatementTree> stmts) {
            for (int i = 0; i + 1 < stmts.size(); i++) {
                Tree.Kind k = stmts.get(i).getKind();
                if (k == Tree.Kind.RETURN || k == Tree.Kind.THROW || k == Tree.Kind.BREAK || k == Tree.Kind.CONTINUE) {
                    out.add("{\"line\":" + line(stmts.get(i + 1)) + ",\"severity\":\"critical\",\"rule\":\"unreachable\",\"source\":\"parser\",\"message\":" + q("Unreachable statement: the line before it always leaves with \"" + k.name().toLowerCase() + "\". Java refuses to compile this.") + "}");
                    return;
                }
            }
        }

        @Override public Void visitClass(ClassTree t, Void v) {
            String name = t.getSimpleName().toString();
            if (name.isEmpty()) return super.visitClass(t, v); // anonymous class body
            List<String> bases = new ArrayList<>();
            if (t.getExtendsClause() != null) bases.add(q(t.getExtendsClause().toString()));
            List<String> ifaces = new ArrayList<>();
            for (Tree i : t.getImplementsClause()) ifaces.add(q(i.toString()));
            String kind = switch (t.getKind()) { case INTERFACE -> "interface"; case ENUM -> "enum"; case RECORD -> "record"; case ANNOTATION_TYPE -> "interface"; default -> "class"; };
            String qual = cls.isEmpty() ? name : cls.peek() + "." + name;
            symbols.add("{\"name\":" + q(name) + ",\"qual\":" + q(qual) + ",\"kind\":" + q(kind) + ",\"line\":" + line(t) + ",\"endLine\":" + endLine(t) + ",\"bases\":[" + String.join(",", bases) + "],\"implements\":[" + String.join(",", ifaces) + "],\"scope\":\"global\",\"modifiers\":" + q(t.getModifiers().getFlags().toString()) + "}");
            cls.push(qual);
            super.visitClass(t, v);
            cls.pop();
            return null;
        }
        @Override public Void visitMethod(MethodTree t, Void v) {
            String name = t.getName().toString();
            boolean ctor = name.equals("<init>");
            String owner = cls.isEmpty() ? "" : cls.peek();
            if (ctor) name = owner.contains(".") ? owner.substring(owner.lastIndexOf('.') + 1) : owner;
            List<String> ps = new ArrayList<>();
            for (VariableTree p : t.getParameters()) ps.add(q(p.getType() + " " + p.getName()));
            String mods = t.getModifiers().getFlags().toString();
            boolean override = t.getModifiers().getAnnotations().stream().anyMatch(a -> a.getAnnotationType().toString().endsWith("Override"));
            if (name.equals("main") && mods.contains("static") && mods.contains("public")) entry = true;
            String qual = owner + "." + name;
            symbols.add("{\"name\":" + q(name) + ",\"qual\":" + q(qual) + ",\"kind\":" + q(ctor ? "constructor" : "method") + ",\"line\":" + line(t) + ",\"endLine\":" + endLine(t)
                + ",\"params\":[" + String.join(",", ps) + "],\"returns\":" + q(t.getReturnType() == null ? "" : t.getReturnType().toString()) + ",\"parent\":" + q(owner)
                + ",\"scope\":\"class\",\"modifiers\":" + q(mods) + ",\"override\":" + override + ",\"complexity\":" + complexity(t.getBody())
                + ",\"stmts\":" + (t.getBody() == null ? 0 : t.getBody().getStatements().size()) + ",\"hash\":" + (t.getBody() != null && t.getBody().getStatements().size() >= 4 ? q(Integer.toHexString(t.getBody().toString().replaceAll("\\b[a-zA-Z_]\\w*\\b", "_").hashCode())) : "null") + "}");
            fn.push(qual);
            super.visitMethod(t, v);
            fn.pop();
            return null;
        }
        @Override public Void visitVariable(VariableTree t, Void v) {
            Tree parent = getCurrentPath().getParentPath().getLeaf();
            if (parent instanceof ClassTree) {
                String mods = t.getModifiers().getFlags().toString();
                String kind = mods.contains("static") && mods.contains("final") ? "constant" : "field";
                symbols.add("{\"name\":" + q(t.getName().toString()) + ",\"qual\":" + q((cls.isEmpty() ? "" : cls.peek() + ".") + t.getName()) + ",\"kind\":" + q(kind) + ",\"line\":" + line(t) + ",\"endLine\":" + line(t) + ",\"type\":" + q(t.getType() == null ? "var" : t.getType().toString()) + ",\"parent\":" + q(cls.isEmpty() ? "" : cls.peek()) + ",\"scope\":\"class\",\"modifiers\":" + q(mods) + "}");
            } else if (!(parent instanceof MethodTree) && !fn.isEmpty()) {
                symbols.add("{\"name\":" + q(t.getName().toString()) + ",\"qual\":" + q(fn.peek() + "." + t.getName()) + ",\"kind\":\"local\",\"line\":" + line(t) + ",\"endLine\":" + line(t) + ",\"type\":" + q(t.getType() == null ? "var" : t.getType().toString()) + ",\"parent\":" + q(fn.peek()) + ",\"scope\":\"local\"}");
            }
            if (t.getType() != null) types.add("[" + q(t.getType().toString().replaceAll("<.*", "").replaceAll("\\[\\]", "")) + "," + line(t) + "]");
            return super.visitVariable(t, v);
        }
        @Override public Void visitMethodInvocation(MethodInvocationTree t, Void v) {
            ExpressionTree sel = t.getMethodSelect();
            String name, recv = "";
            if (sel instanceof MemberSelectTree ms) { name = ms.getIdentifier().toString(); recv = ms.getExpression().toString(); }
            else name = sel.toString();
            String full = recv.isEmpty() ? name : recv + "." + name;
            calls.add("{\"name\":" + q(name) + ",\"recv\":" + q(recv) + ",\"full\":" + q(full) + ",\"line\":" + line(t) + ",\"from\":" + q(fn.isEmpty() ? "" : fn.peek()) + ",\"args\":" + t.getArguments().size() + "}");
            if (full.equals("Runtime.getRuntime().exec") || name.equals("exec") && recv.endsWith("getRuntime()"))
                out.add("{\"line\":" + line(t) + ",\"severity\":\"high\",\"rule\":\"security\",\"source\":\"analysis\",\"message\":" + q("Potential security risk: Runtime.exec() runs an operating-system command; building it from input allows command injection.") + "}");
            if ((name.equals("executeQuery") || name.equals("executeUpdate") || name.equals("execute")) && !t.getArguments().isEmpty() && t.getArguments().get(0).getKind() == Tree.Kind.PLUS)
                out.add("{\"line\":" + line(t) + ",\"severity\":\"high\",\"rule\":\"security\",\"source\":\"analysis\",\"message\":" + q("Potential SQL injection: the query is built by joining strings. Use a PreparedStatement with ? parameters.") + "}");
            return super.visitMethodInvocation(t, v);
        }
        @Override public Void visitNewClass(NewClassTree t, Void v) {
            String name = t.getIdentifier().toString().replaceAll("<.*", "");
            news.add("{\"name\":" + q(name.contains(".") ? name.substring(name.lastIndexOf('.') + 1) : name) + ",\"line\":" + line(t) + ",\"from\":" + q(fn.isEmpty() ? "" : fn.peek()) + "}");
            return super.visitNewClass(t, v);
        }
        @Override public Void visitIdentifier(IdentifierTree t, Void v) { refs.add("[" + q(t.getName().toString()) + "," + line(t) + "]"); return super.visitIdentifier(t, v); }
        @Override public Void visitMemberSelect(MemberSelectTree t, Void v) { refs.add("[" + q(t.getIdentifier().toString()) + "," + line(t) + "]"); return super.visitMemberSelect(t, v); }
        @Override public Void visitBlock(BlockTree t, Void v) { unreachable(t.getStatements()); return super.visitBlock(t, v); }
    }
}
