package ch.duartesantos.opengym;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

/**
 * Runs HubUploader about every half hour while the phone has a network, whether or not the app is
 * open. Android's own job scheduler: no extra library, and it picks a moment that costs no battery
 * to speak of. Scheduled only while a hub is set (HubPlugin.configure), cancelled when it is cleared.
 */
public class HubJobService extends JobService {
    private static final int JOB_ID = 4711;
    private static final long EVERY_MS = 30 * 60 * 1000L;

    static void schedule(Context c) {
        JobScheduler js = (JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if (js == null) return;
        if (!HubUploader.configured(c)) {
            js.cancel(JOB_ID);
            return;
        }
        if (js.getPendingJob(JOB_ID) != null) return;
        try {
            js.schedule(new JobInfo.Builder(JOB_ID, new ComponentName(c, HubJobService.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                    .setPeriodic(EVERY_MS)
                    .setPersisted(true)
                    .build());
        } catch (RuntimeException e) {
            // A phone that refuses the job still uploads whenever the app is opened (HubPlugin.syncNow).
        }
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        new Thread(() -> {
            HubUploader.run(getApplicationContext());
            jobFinished(params, false);
        }, "hub-upload").start();
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        return false;   // the next period tries again
    }
}
