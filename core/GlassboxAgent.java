import java.lang.instrument.ClassFileTransformer;
import java.lang.instrument.Instrumentation;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.security.ProtectionDomain;
import java.util.*;
import java.util.regex.*;
import jdk.internal.org.objectweb.asm.*;
import static jdk.internal.org.objectweb.asm.Opcodes.*;

/** Isolated Spring MVC / Connector/J observation. All linkage to the application
 * is through the application's own loader, including executable Boot jars. */
public final class GlassboxAgent implements ClassFileTransformer {
    private static final Map<String,String> sources = new java.util.concurrent.ConcurrentHashMap<>();
    private static final Set<String> packages = new HashSet<>();
    private static final String control = System.getenv("GLASSBOX_CONTROL");
    private static final String port = System.getenv("GLASSBOX_MYSQL_PORT");
    private static final String database = System.getenv("GLASSBOX_MYSQL_DATABASE");
    private static final Path trace = Path.of(System.getenv("GLASSBOX_JAVA_TRACE"));

    public static void premain(String args, Instrumentation instrumentation) throws Exception {
        Path root = Path.of(System.getenv("GLASSBOX_SOURCE_ROOT"));
        try (var files = Files.walk(root)) {
            files.filter(p -> p.toString().endsWith(".java")).forEach(path -> {
                String file = root.relativize(path).toString().replace('\\','/');
                String marker = "/src/main/java/";
                int at = ("/"+file).indexOf(marker);
                if (at >= 0 && !file.contains("/target/")) {
                    String cls = ("/"+file).substring(at+marker.length());
                    sources.put(cls.substring(0, cls.length()-5), file);
                    packages.add(packageName(cls));
                }
            });
        }
        if (sources.isEmpty() || control == null || control.isBlank() || database == null || port == null)
            throw new IllegalStateException("Missing Glassbox runtime configuration");
        instrumentation.addTransformer(new GlassboxAgent());
    }

    private static String source(String owner) {
        int nested = owner.indexOf('$');
        return sources.get(nested < 0 ? owner : owner.substring(0,nested));
    }
    private static String packageName(String cls) {
        return cls.substring(0,cls.lastIndexOf('/')+1);
    }

    private static final class Request {
        final String id;
        final Set<String> events = new HashSet<>();
        Request(String id) { this.id = id; }
    }
    private static final ThreadLocal<Request> active = new ThreadLocal<>();

    /** A dispatch may reuse a servlet thread after an exception. Reset first. */
    public static void begin(Object request) throws Exception {
        active.remove();
        var api = Class.forName("jakarta.servlet.http.HttpServletRequest", false, request.getClass().getClassLoader());
        var header = api.getMethod("getHeader", String.class);
        String id = (String)header.invoke(request,"X-Glassbox-Request");
        if (id == null || !id.matches("[A-Za-z0-9-]{1,64}") ||
            !control.equals(header.invoke(request,"X-Glassbox-Control"))) {
            throw new SecurityException("Request outside observation");
        }
        active.set(new Request(id));
    }
    public static void end() { active.remove(); }

    public static void ready(Object server) throws Exception {
        int actual = (Integer)server.getClass().getMethod("getPort").invoke(server);
        if (actual <= 0) return;
        Path target = Path.of(System.getenv("GLASSBOX_JAVA_PORT_FILE"));
        Path tmp = target.resolveSibling(target.getFileName()+".tmp");
        Files.writeString(tmp, Integer.toString(actual));
        Files.move(tmp,target);
    }

    public static void checkUrl(String url) throws java.sql.SQLException {
        if (url == null || !url.split("\\?",2)[0].equals("jdbc:mysql://127.0.0.1:"+port+"/"+database))
            throw new java.sql.SQLException("Glassbox requires the temporary MySQL instance");
    }
    public static void checkHost(Object info) throws Exception {
        var type = info.getClass();
        if (!"127.0.0.1".equals(type.getMethod("getHost").invoke(info)) ||
            !port.equals(String.valueOf(type.getMethod("getPort").invoke(info))) ||
            !database.equals(type.getMethod("getDatabase").invoke(info)))
            throw new java.sql.SQLException("Unexpected MySQL target");
    }

    private static String quote(String value) {
        return "\"" + value.replace("\\","\\\\").replace("\"","\\\"")
            .replaceAll("[\\x00-\\x1f]", " ") + "\"";
    }
    private static void emit(String file, int line, String kind, String label, String op, String table) {
        Request request = active.get();
        if (request == null || line <= 0 || request.events.size() >= 200) return;
        String detail = "{\"id\":" + quote(request.id) + ",\"file\":" + quote(file) + ",\"line\":" + line +
            ",\"kind\":" + quote(kind) + ",\"label\":" + quote(label) +
            (op == null ? "" : ",\"op\":"+quote(op)) + (table == null ? "" : ",\"table\":"+quote(table)) + "}\n";
        if (request.events.add(detail)) {
            try { Files.writeString(trace, detail, StandardOpenOption.CREATE, StandardOpenOption.APPEND); }
            catch (java.io.IOException ignored) { /* Observation must not alter a business transaction. */ }
        }
    }
    public static void hit(String file, int line, String kind, String label) {
        if (active.get() != null) emit(file,line,kind,label,null,null);
    }

    private record Op(String verb, String table) {}
    // Cache only classifications; no statements, values or parameter arrays.
    private static final Map<Object,List<Op>> prepared = Collections.synchronizedMap(new WeakHashMap<>());
    private static final Pattern TEXT = Pattern.compile(
        "'(?:\\\\.|''|[^'\\\\])*+'|\"(?:\\\\.|\"\"|[^\"\\\\])*+\"|/\\*[\\s\\S]*?\\*/|(?:--\\s|#)[^\\n]*");
    private static final String TABLE = "(?:\\w+\\.)?(\\w{1,64})\\b";
    private static final Pattern READ = Pattern.compile("(?i)\\b(?:from|join)\\s+"+TABLE);
    private static final Pattern WRITE = Pattern.compile(
        "(?i)^(insert|replace|update|delete)\\s+(?:ignore\\s+)?(?:(?:into|from)\\s+)?"+TABLE);
    private static List<Op> classify(String raw) {
        if (raw == null || raw.length() > 1_000_000) return List.of();
        String sql = TEXT.matcher(raw).replaceAll(" ").replaceAll("\u0060(\\w+)\u0060","$1").trim();
        Matcher write = WRITE.matcher(sql);
        if (write.find()) return List.of(new Op(write.group(1).toUpperCase(Locale.ROOT),write.group(2)));
        if (!sql.regionMatches(true,0,"SELECT",0,6)) return List.of();
        Matcher read = READ.matcher(sql);
        var result = new ArrayList<Op>();
        while (read.find() && result.size() < 12) result.add(new Op("SELECT",read.group(1)));
        return result;
    }
    public static void prepare(Object stmt, String raw) {
        if (stmt != null) prepared.put(stmt,classify(raw));
    }
    public static void executed(Object stmt, String raw) {
        if (active.get() == null) return;
        List<Op> ops = raw == null ? prepared.get(stmt) : classify(raw);
        if (ops != null) for (Op op : ops) jdbc(op.verb(),op.table());
    }
    public static void transaction(String op) { jdbc(op,null); }
    private static void jdbc(String op, String table) {
        if (active.get() == null) return;
        for (StackTraceElement frame : Thread.currentThread().getStackTrace()) {
            String file = source(frame.getClassName().replace('.','/'));
            if (file == null || frame.getLineNumber() <= 0) continue;
            emit(file,frame.getLineNumber(),"sql","MySQL · "+op+(table == null ? "" : " "+table),op,table);
            return;
        }
    }

    private static final String CONNECTOR = "com/mysql/cj/jdbc/";
    private static final String CONNECTION = CONNECTOR+"ConnectionImpl";
    private static final String DRIVER = CONNECTOR+"NonRegisteringDriver";
    private static final String DISPATCHER = "org/springframework/web/servlet/DispatcherServlet";
    private static final Set<String> STATEMENTS = Set.of(CONNECTOR+"StatementImpl",
        CONNECTOR+"ClientPreparedStatement", CONNECTOR+"ServerPreparedStatement");
    private static final Set<String> EXECUTE = Set.of("execute","executeQuery","executeUpdate",
        "executeLargeUpdate","executeBatch","executeLargeBatch");

    @Override public byte[] transform(ClassLoader loader, String owner, Class<?> loaded,
                                     ProtectionDomain domain, byte[] bytes) {
        if (owner == null) return null;
        boolean server = owner.startsWith("org/springframework/boot/") && owner.endsWith("/TomcatWebServer");
        // A .java file may also declare package-private services. Use the
        // compiler's SourceFile attribute in known packages, not guessed paths.
        if (source(owner) == null && packages.contains(packageName(owner))) {
            new ClassReader(bytes).accept(new ClassVisitor(ASM8) {
                @Override public void visitSource(String name,String debug) {
                    if (name == null || !name.endsWith(".java")) return;
                    String path = sources.get(packageName(owner) + name.substring(0,name.length()-5));
                    if (path != null) sources.put(owner,path);
                }
            },ClassReader.SKIP_CODE|ClassReader.SKIP_FRAMES);
        }
        String file = source(owner);
        if (file == null && !server && !owner.equals(DISPATCHER) && !owner.equals(DRIVER)
                && !owner.equals(CONNECTION) && !STATEMENTS.contains(owner)) return null;
        ClassReader reader = new ClassReader(bytes);
        ClassWriter writer = new ClassWriter(reader,ClassWriter.COMPUTE_MAXS);
        reader.accept(new ClassVisitor(ASM8,writer) {
            boolean component;
            @Override public AnnotationVisitor visitAnnotation(String descriptor, boolean visible) {
                if (descriptor.matches("Lorg/springframework/stereotype/(Service|Repository|Controller);"))
                    component = true;
                return super.visitAnnotation(descriptor,visible);
            }

            @Override public MethodVisitor visitMethod(int access,String name,String desc,String signature,String[] errors) {
                MethodVisitor base = super.visitMethod(access,name,desc,signature,errors);
                if ((access & (ACC_ABSTRACT|ACC_SYNTHETIC|ACC_NATIVE)) != 0 || name.startsWith("<")) return base;
                final boolean dispatch = owner.equals(DISPATCHER) && name.equals("doDispatch");
                final boolean firstString = desc.startsWith("(Ljava/lang/String;");
                return new MethodVisitor(ASM8,base) {
                    boolean route, entered;
                    int currentLine;
                    @Override public AnnotationVisitor visitAnnotation(String descriptor,boolean visible) {
                        if (descriptor.startsWith("Lorg/springframework/web/bind/annotation/") &&
                            descriptor.endsWith("Mapping;")) route = true;
                        return super.visitAnnotation(descriptor,visible);
                    }
                    private void call(String method,String args) {
                        mv.visitMethodInsn(INVOKESTATIC,"GlassboxAgent",method,"("+args+")V",false);
                    }
                    @Override public void visitCode() {
                        super.visitCode();
                        if (dispatch) {
                            mv.visitVarInsn(ALOAD,1);
                            call("begin","Ljava/lang/Object;");
                        } else if (owner.equals(DRIVER) && name.equals("connect") && firstString) {
                            mv.visitVarInsn(ALOAD,1);
                            call("checkUrl","Ljava/lang/String;");
                        } else if (owner.equals(CONNECTION) && name.equals("getInstance") &&
                                desc.startsWith("(Lcom/mysql/cj/conf/HostInfo;")) {
                            mv.visitVarInsn(ALOAD,0);
                            call("checkHost","Ljava/lang/Object;");
                        }
                    }
                    private void hit(String cls,String method,boolean mapped) {
                        mv.visitLdcInsn(file);
                        mv.visitLdcInsn(currentLine);
                        mv.visitLdcInsn(mapped ? "route" : "backend");
                        mv.visitLdcInsn((mapped?"路由处理 · ":"调用 · ")+cls.substring(cls.lastIndexOf('/')+1)+"."+method);
                        call("hit","Ljava/lang/String;ILjava/lang/String;Ljava/lang/String;");
                    }
                    @Override public void visitLineNumber(int line,Label start) {
                        super.visitLineNumber(line,start);
                        currentLine = line;
                        if (file != null && (route || component) && !entered) {
                            entered = true;
                            hit(owner,name,route);
                        }
                    }
                    @Override public void visitMethodInsn(int opcode,String cls,String method,String descriptor,boolean itf) {
                        // Spring Data repositories are JDK proxies without a project method body.
                        // Attribute the actual invocation to its source call site.
                        if (file != null && currentLine > 0 && itf && cls.endsWith("Repository") && packages.contains(packageName(cls)))
                            hit(cls,method,false);
                        super.visitMethodInsn(opcode,cls,method,descriptor,itf);
                    }
                    @Override public void visitInsn(int op) {
                        if (dispatch && (op == RETURN || op == ATHROW)) call("end","");
                        if (server && name.equals("start") && op == RETURN) {
                            mv.visitVarInsn(ALOAD,0);
                            call("ready","Ljava/lang/Object;");
                        }
                        if (owner.equals(CONNECTION)) {
                            if (op == ARETURN && firstString && (name.equals("prepareStatement") ||
                                    name.equals("clientPrepareStatement") || name.equals("serverPrepareStatement"))) {
                                mv.visitInsn(DUP);
                                mv.visitVarInsn(ALOAD,1);
                                call("prepare","Ljava/lang/Object;Ljava/lang/String;");
                            } else if (op == RETURN && desc.equals("()V") && (name.equals("commit")||name.equals("rollback"))) {
                                mv.visitLdcInsn(name.toUpperCase(Locale.ROOT));
                                call("transaction","Ljava/lang/String;");
                            }
                        }
                        if (STATEMENTS.contains(owner) && EXECUTE.contains(name) && op >= IRETURN && op <= RETURN) {
                            mv.visitVarInsn(ALOAD,0);
                            if (firstString) mv.visitVarInsn(ALOAD,1);
                            else mv.visitInsn(ACONST_NULL);
                            call("executed","Ljava/lang/Object;Ljava/lang/String;");
                        }
                        super.visitInsn(op);
                    }
                };
            }
        },0);
        return writer.toByteArray();
    }
}
