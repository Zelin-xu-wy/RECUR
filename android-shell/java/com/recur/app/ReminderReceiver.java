package com.recur.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.util.Log;

/**
 * 学习提醒系统通知接收器：AlarmManager 到点后广播到这里，发一条本地通知。
 * 通知点击回 MainActivity；同 id 重复触发覆盖同一条通知。
 */
public class ReminderReceiver extends BroadcastReceiver {

    public static final String CHANNEL_ID = "recur_reminder_channel";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_TEXT = "text";
    public static final String EXTRA_ID = "reminder_id";
    private static final String TAG = "RECUR_WEB";

    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            String title = intent.getStringExtra(EXTRA_TITLE);
            String text = intent.getStringExtra(EXTRA_TEXT);
            int id = intent.getIntExtra(EXTRA_ID, 0);
            NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            ensureChannel(nm);

            Intent openIntent = new Intent(context, MainActivity.class);
            openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(context, id, openIntent,
                    Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? PendingIntent.FLAG_IMMUTABLE : 0);

            Notification n = new Notification.Builder(context, CHANNEL_ID)
                    .setContentTitle(title != null ? title : "学习提醒")
                    .setContentText(text != null ? text : "今日学习目标还没达标，回来看看")
                    .setSmallIcon(R.mipmap.ic_launcher)
                    .setContentIntent(pi)
                    .setAutoCancel(true)
                    .build();
            nm.notify(id, n);
            Log.i(TAG, "ReminderReceiver posted id=" + id);
        } catch (Throwable e) {
            Log.d(TAG, "ReminderReceiver failed: " + e);
        }
    }

    private void ensureChannel(NotificationManager nm) {
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "学习提醒",
                    NotificationManager.IMPORTANCE_DEFAULT);
            ch.setDescription("每日学习目标未达标提醒");
            nm.createNotificationChannel(ch);
        }
    }
}
