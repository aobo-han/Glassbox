package glassbox;

import java.lang.instrument.Instrumentation;
import java.lang.reflect.Method;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.HashSet;
import java.util.Set;
import java.util.Map;
import java.util.WeakHashMap;
import java.util.Collections;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import net.bytebuddy.agent.builder.AgentBuilder;
import net.bytebuddy.asm.Advice;
import net.bytebuddy.description.type.TypeDescription;
import net.bytebuddy.matcher.ElementMatcher;
import static net.bytebuddy.matcher.ElementMatchers.*;

public class Agent {
    static final Set<String> classes = new HashSet<>();
    public static final ThreadLocal<Integer> depth = ThreadLocal.withInitial(() -> 0);
    public static final ThreadLocal<Integer> count = ThreadLocal.withInitial(() -> 0);
    public static final ThreadLocal<Integer> sqlCount = ThreadLocal.withInitial(() -> 0);
    public static final ThreadLocal<String> request = ThreadLocal.withInitial(() -> "");
    public static final ThreadLocal<Boolean> sqlBusy = ThreadLocal.withInitial(() -> false);
    public static final Map<Object,String> statements = Collections.synchronizedMap(new WeakHashMap<>());
    static final Pattern SQL = Pattern.compile("^\\s*(SELECT|INSERT|UPDATE|DELETE)\\b", Pattern.CASE_INSENSITIVE);
    static final Pattern TABLE = Pattern.compile("\\b(?:FROM|INTO|UPDATE)\\s+[\"`]?([A-Za-z_][A-Za-z_0-9]*)", Pattern.CASE_INSENSITIVE);
    public static void premain(String args, Instrumentation inst) throws Exception {
        classes.addAll(Files.readAllLines(Path.of(args)));
        ElementMatcher.Junction<TypeDescription> app = none();
        for (String c : classes) if (!c.isBlank()) app = app.or(named(c)).or(nameStartsWith(c + "$"));
        new AgentBuilder.Default().with(AgentBuilder.RedefinitionStrategy.DISABLED)
            .ignore(nameStartsWith("net.bytebuddy.").or(nameStartsWith("glassbox.")))
            .type(named("org.springframework.web.servlet.DispatcherServlet"))
            .transform((b,t,l,m,p) -> b.visit(Advice.to(Request.class).on(named("doService"))))
            .type(app).transform((b,t,l,m,p) -> b.visit(Advice.to(Call.class).on(isMethod().and(not(isAbstract())).and(not(isSynthetic())))))
            .type(named("org.postgresql.jdbc.PgStatement").or(named("org.postgresql.jdbc.PgPreparedStatement"))
                .or(named("com.mysql.cj.jdbc.StatementImpl")).or(named("com.mysql.cj.jdbc.ClientPreparedStatement")))
            .transform((b,t,l,m,p) -> b.visit(Advice.to(Sql.class).on(namedOneOf("execute", "executeQuery", "executeUpdate", "executeLargeUpdate", "executeBatch").and(not(isAbstract())))))
            .type(named("org.postgresql.jdbc.PgConnection").or(named("com.mysql.cj.jdbc.ConnectionImpl")))
            .transform((b,t,l,m,p) -> b.visit(Advice.to(Prepare.class).on(namedOneOf("prepareStatement", "clientPrepareStatement").and(takesArgument(0, String.class)).and(not(isAbstract())))))
            .installOn(inst);
    }
    public static class Request {
        @Advice.OnMethodEnter public static void enter(@Advice.Argument(0) Object req) {
            try {
                Class<?> api = Class.forName("jakarta.servlet.http.HttpServletRequest", false, req.getClass().getClassLoader());
                Method header = api.getMethod("getHeader", String.class);
                String expected = System.getenv("GLASSBOX_CONTROL");
                String id = (String)header.invoke(req, "X-Glassbox-Request");
                if (expected != null && expected.equals(header.invoke(req, "X-Glassbox-Control")) && id != null && id.matches("[a-zA-Z0-9-]{1,80}")) {
                    request.set(id); depth.set(1); count.set(0); sqlCount.set(0);
                }
            } catch (Exception ignored) {}
        }
        @Advice.OnMethodExit(onThrowable=Throwable.class) public static void exit() {
            if (depth.get() != 0) System.out.println("GLASSBOX_END|" + request.get());
            depth.remove(); count.remove(); sqlCount.remove(); request.remove(); sqlBusy.remove();
        }
    }
    public static class Call {
        @Advice.OnMethodEnter public static void enter(@Advice.Origin Method method) {
            if (depth.get() == 0 || count.get() >= 60) return;
            boolean route = mapped(method);
            count.set(count.get()+1);
            System.out.println("GLASSBOX_CALL|" + request.get() + "|" + method.getDeclaringClass().getName() + "|" + method.getName() + "|" + route);
        }
    }
    public static boolean mapped(Method method) {
        try {
            if (mapping(method)) return true;
            for (Class<?> api : method.getDeclaringClass().getInterfaces()) {
                try { if (mapping(api.getMethod(method.getName(), method.getParameterTypes()))) return true; }
                catch (NoSuchMethodException ignored) {}
            }
        } catch (RuntimeException ignored) {}
        return false;
    }
    public static boolean mapping(Method method) {
        for (var a : method.getDeclaredAnnotations()) {
            String n = a.annotationType().getName();
            if (n.startsWith("org.springframework.web.bind.annotation.") && n.endsWith("Mapping")) return true;
        }
        return false;
    }
    public static class Prepare {
        @Advice.OnMethodExit public static void exit(@Advice.Argument(0) String sql, @Advice.Return(typing=net.bytebuddy.implementation.bytecode.assign.Assigner.Typing.DYNAMIC) Object stmt) {
            if (stmt != null) statements.put(stmt, sql);
        }
    }
    public static class Sql {
        @Advice.OnMethodEnter public static boolean enter(@Advice.This Object self, @Advice.AllArguments Object[] args) {
            if (depth.get() == 0 || sqlCount.get() >= 60 || sqlBusy.get()) return false;
            sqlBusy.set(true);
            String sql = args.length > 0 && args[0] instanceof String ? (String)args[0] : null;
            // Prepared statements retain the original parameterized SQL in driver fields.
            if (sql == null) sql = statements.get(self);
            if (sql != null) report(sql);
            return true;
        }
        @Advice.OnMethodExit(onThrowable=Throwable.class) public static void exit(@Advice.Enter boolean outer) {
            if (outer) sqlBusy.remove();
        }
        public static void report(String sql) {
            Matcher op = SQL.matcher(sql); if (!op.find()) return;
            Matcher table = TABLE.matcher(sql); String name = table.find() ? table.group(1) : "";
            for (StackTraceElement e : Thread.currentThread().getStackTrace()) {
                String c = e.getClassName().split("\\$")[0];
                if (classes.contains(c)) {
                    sqlCount.set(sqlCount.get()+1);
                    System.out.println("GLASSBOX_SQL|" + request.get() + "|" + c + "|" + e.getMethodName() + "|" + e.getLineNumber() + "|" + op.group(1).toUpperCase() + "|" + name);
                    break;
                }
            }
        }
    }
}
