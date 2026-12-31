package com.smith.riji;

import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.database.sqlite.SQLiteStatement;
import android.util.Base64;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 日迹本地数据库插件。
 *
 * <p>只提供最薄的 SQL 通道：建表 / 迁移全部由 TS 层用 SQL 负责，
 * 原生层不感知业务 schema。数据库文件 riji.db，SQLiteOpenHelper version 固定为 1，
 * onCreate/onUpgrade 空实现（TS 层用 CREATE TABLE IF NOT EXISTS + 自有版本表管理迁移）。
 *
 * <p>方法契约（TS 侧）：
 * <ul>
 *   <li>exec({sql, params?}) -&gt; {}：执行单条非查询语句（DDL/DML/PRAGMA 均可）。</li>
 *   <li>query({sql, params?}) -&gt; {rows: [{col: value}]}：INTEGER-&gt;long，
 *       REAL-&gt;double，TEXT-&gt;string，NULL-&gt;null，BLOB-&gt;Base64 string。</li>
 *   <li>execBatch({statements: [{sql, params?}]}) -&gt; {}：单事务内顺序执行，任一失败整体回滚。</li>
 * </ul>
 * params 元素为 string / number / null（boolean 按 1/0 绑定，兜底）。
 * 数字绑定区分 long/double：JSON 整数（Integer/Long）绑 long，浮点（Double/Float）绑 double。
 *
 * <p>线程：Capacitor 在插件后台线程上串行调用插件方法，天然串行化；
 * helper 初始化额外加 synchronized 兜底。
 */
@CapacitorPlugin(name = "RijiDb")
public class RijiDbPlugin extends Plugin {

    private static final String DB_NAME = "riji.db";
    private static final int DB_VERSION = 1;

    private DbHelper helper;

    private static class DbHelper extends SQLiteOpenHelper {
        DbHelper(Context context) {
            super(context, DB_NAME, null, DB_VERSION);
        }

        @Override
        public void onCreate(SQLiteDatabase db) {
            // 建表由 TS 层负责，这里故意留空。
        }

        @Override
        public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
            // 迁移由 TS 层负责，这里故意留空。
        }
    }

    @Override
    public void load() {
        helper = new DbHelper(getContext().getApplicationContext());
    }

    @Override
    protected void handleOnDestroy() {
        if (helper != null) {
            helper.close();
            helper = null;
        }
    }

    private synchronized SQLiteDatabase writableDb() {
        if (helper == null) {
            helper = new DbHelper(getContext().getApplicationContext());
        }
        return helper.getWritableDatabase();
    }

    private synchronized SQLiteDatabase readableDb() {
        if (helper == null) {
            helper = new DbHelper(getContext().getApplicationContext());
        }
        return helper.getReadableDatabase();
    }

    /** 把 params 数组绑定到编译好的语句上（下标从 1 开始）。 */
    private static void bindParams(SQLiteStatement stmt, JSONArray params) throws JSONException {
        if (params == null) {
            return;
        }
        for (int i = 0; i < params.length(); i++) {
            int index = i + 1;
            Object value = params.get(i);
            if (value == null || value == JSONObject.NULL) {
                stmt.bindNull(index);
            } else if (value instanceof String) {
                stmt.bindString(index, (String) value);
            } else if (value instanceof Boolean) {
                stmt.bindLong(index, (Boolean) value ? 1L : 0L);
            } else if (value instanceof Double || value instanceof Float) {
                stmt.bindDouble(index, ((Number) value).doubleValue());
            } else if (value instanceof Number) {
                // Integer / Long 等 JSON 整数
                stmt.bindLong(index, ((Number) value).longValue());
            } else {
                throw new IllegalArgumentException(
                    "Unsupported param type at index " + i + ": " + value.getClass().getSimpleName());
            }
        }
    }

    /**
     * query 的参数转换：framework 的 rawQuery 只接受 String[] 绑定参数，
     * 数字转成字符串后靠 SQLite 列亲和性（column affinity）在比较时转回数值，
     * 对常规 WHERE col = ? / LIMIT ? 均成立。
     * null 参数无法用 rawQuery 绑定（会 NPE），这里显式拒绝并提示改用 IS NULL。
     */
    private static String[] paramsToSelectionArgs(JSONArray params) throws JSONException {
        if (params == null || params.length() == 0) {
            return null;
        }
        String[] args = new String[params.length()];
        for (int i = 0; i < params.length(); i++) {
            Object value = params.get(i);
            if (value == null || value == JSONObject.NULL) {
                throw new IllegalArgumentException(
                    "query param at index " + i + " is null; use IS NULL in SQL instead of binding null");
            } else if (value instanceof Boolean) {
                args[i] = (Boolean) value ? "1" : "0";
            } else if (value instanceof String || value instanceof Number) {
                args[i] = String.valueOf(value);
            } else {
                throw new IllegalArgumentException(
                    "Unsupported param type at index " + i + ": " + value.getClass().getSimpleName());
            }
        }
        return args;
    }

    private static String requireSql(PluginCall call) {
        String sql = call.getString("sql");
        if (sql == null || sql.trim().isEmpty()) {
            throw new IllegalArgumentException("Missing required parameter: sql");
        }
        return sql;
    }

    @PluginMethod
    public void exec(PluginCall call) {
        try {
            String sql = requireSql(call);
            JSArray params = call.getArray("params");
            SQLiteDatabase db = writableDb();
            try (SQLiteStatement stmt = db.compileStatement(sql)) {
                bindParams(stmt, params);
                // execute() 对 DDL/DML/PRAGMA 都可用（PRAGMA 返回行会被丢弃，
                // 不像 execSQL 那样可能因返回行抛错）。
                stmt.execute();
            }
            call.resolve(new JSObject());
        } catch (Exception e) {
            call.reject("exec failed: " + e.getMessage(), e);
        }
    }

    @PluginMethod
    public void query(PluginCall call) {
        Cursor cursor = null;
        try {
            String sql = requireSql(call);
            JSArray params = call.getArray("params");
            SQLiteDatabase db = readableDb();
            cursor = db.rawQuery(sql, paramsToSelectionArgs(params));
            String[] columns = cursor.getColumnNames();
            JSONArray rows = new JSONArray();
            while (cursor.moveToNext()) {
                JSObject row = new JSObject();
                for (int i = 0; i < columns.length; i++) {
                    switch (cursor.getType(i)) {
                        case Cursor.FIELD_TYPE_INTEGER:
                            row.put(columns[i], cursor.getLong(i));
                            break;
                        case Cursor.FIELD_TYPE_FLOAT:
                            row.put(columns[i], cursor.getDouble(i));
                            break;
                        case Cursor.FIELD_TYPE_STRING:
                            row.put(columns[i], cursor.getString(i));
                            break;
                        case Cursor.FIELD_TYPE_BLOB:
                            row.put(columns[i], Base64.encodeToString(cursor.getBlob(i), Base64.NO_WRAP));
                            break;
                        case Cursor.FIELD_TYPE_NULL:
                        default:
                            // JSObject.put(key, (String) null) 会删掉该键，必须用 JSONObject.NULL。
                            row.put(columns[i], JSONObject.NULL);
                            break;
                    }
                }
                rows.put(row);
            }
            JSObject result = new JSObject();
            result.put("rows", rows);
            call.resolve(result);
        } catch (Exception e) {
            call.reject("query failed: " + e.getMessage(), e);
        } finally {
            if (cursor != null) {
                cursor.close();
            }
        }
    }

    @PluginMethod
    public void execBatch(PluginCall call) {
        SQLiteDatabase db = null;
        try {
            JSArray statements = call.getArray("statements");
            if (statements == null) {
                throw new IllegalArgumentException("Missing required parameter: statements");
            }
            db = writableDb();
            db.beginTransaction();
            try {
                for (int i = 0; i < statements.length(); i++) {
                    JSONObject statement = statements.getJSONObject(i);
                    String sql = statement.optString("sql", null);
                    if (sql == null || sql.trim().isEmpty()) {
                        throw new IllegalArgumentException("statements[" + i + "] missing sql");
                    }
                    JSONArray params = statement.optJSONArray("params");
                    try (SQLiteStatement stmt = db.compileStatement(sql)) {
                        bindParams(stmt, params);
                        stmt.execute();
                    }
                }
                db.setTransactionSuccessful();
            } finally {
                db.endTransaction();
            }
            call.resolve(new JSObject());
        } catch (Exception e) {
            call.reject("execBatch failed: " + e.getMessage(), e);
        }
    }
}
