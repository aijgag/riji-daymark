package com.smith.riji;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Capacitor 7 要求在 super.onCreate 之前注册本地插件，
        // 否则 Bridge 初始化时拿不到插件类。
        registerPlugin(RijiDbPlugin.class);
        registerPlugin(HealthConnectPlugin.class);
        registerPlugin(UsageStatsPlugin.class);
        registerPlugin(ReminderPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
