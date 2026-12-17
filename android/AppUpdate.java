package app.cove.workspace;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.os.Build;
import android.widget.Toast;
import java.io.*;
import java.util.Arrays;
import java.security.MessageDigest;
import org.json.JSONObject;

/** Takes only an already verified local Riff package. Never accepts a URI. */
public final class AppUpdate extends BroadcastReceiver {
    static File folder(Context ctx) { return new File(ctx.getCacheDir(),"cove-release"); }
    static void submit(Context ctx, JSONObject info) throws Exception {
        File apk=new File(folder(ctx),"verified/Cove-arm64.apk");
        String app=ctx.getPackageName();
        PackageManager pm=ctx.getPackageManager();
        PackageInfo running=pm.getPackageInfo(app,PackageManager.GET_SIGNING_CERTIFICATES);
        PackageInfo next=pm.getPackageArchiveInfo(apk.getAbsolutePath(),PackageManager.GET_SIGNING_CERTIFICATES);
        if(next==null)throw new SecurityException("archive metadata");
        if(!next.packageName.equals(app)||next.getLongVersionCode()!=info.getLong("build")
                || next.getLongVersionCode()<=running.getLongVersionCode() || !info.getString("version").equals(next.versionName))
            throw new SecurityException("different app or version");
        if(apk.length()!=info.getLong("size"))throw new SecurityException("archive length");
        // Android may alias /data/user/0 and /data/data. Resolve only the OS-owned root.
        File expected=new File(ctx.getCacheDir().getCanonicalFile(),"cove-release/verified/Cove-arm64.apk");
        if(!apk.getCanonicalFile().equals(expected))throw new SecurityException("archive location");
        if(running.signingInfo==null || next.signingInfo==null)throw new SecurityException("no signer");
        if(next.signingInfo.getApkContentsSigners().length!=1 ||
                !Arrays.equals(running.signingInfo.getApkContentsSigners(),next.signingInfo.getApkContentsSigners()))
            throw new SecurityException("publisher changed");
        PackageInstaller installer=pm.getPackageInstaller();
        PackageInstaller.SessionParams params=new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(app);
        params.setSize(apk.length());
        if(Build.VERSION.SDK_INT>=31)params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
        int sessionId=installer.createSession(params);
        boolean committed=false;
        try(PackageInstaller.Session session=installer.openSession(sessionId)){
            MessageDigest digest=MessageDigest.getInstance("SHA-256");
            try(InputStream input=new FileInputStream(apk);OutputStream out=session.openWrite("base.apk",0,apk.length())){
                byte[] block=new byte[65536];
                int n;
                while((n=input.read(block))!=-1) { digest.update(block,0,n); out.write(block,0,n); }
                session.fsync(out);
            }
            StringBuilder observed=new StringBuilder();
            for(byte value:digest.digest())observed.append(String.format(java.util.Locale.ROOT,"%02x",value&255));
            if(!info.getString("sha256").equals(observed.toString()))throw new SecurityException("package changed");
            int flags=PendingIntent.FLAG_UPDATE_CURRENT;
            if(Build.VERSION.SDK_INT>=31)flags|=PendingIntent.FLAG_MUTABLE;
            Intent result=new Intent(ctx,AppUpdate.class).setAction(app+".UPDATE_RESULT");
            PendingIntent pending=PendingIntent.getBroadcast(ctx,sessionId,result,flags);
            session.commit(pending.getIntentSender());
            committed=true;
        } finally {
            if(!committed)installer.abandonSession(sessionId);
            if(apk.isFile())apk.delete();
        }
    }
    @Override public void onReceive(Context ctx, Intent input){
        if(!((ctx.getPackageName()+".UPDATE_RESULT").equals(input.getAction())))return;
        int status=input.getIntExtra(PackageInstaller.EXTRA_STATUS,PackageInstaller.STATUS_FAILURE);
        if(status==PackageInstaller.STATUS_PENDING_USER_ACTION){
            Intent confirmation=Build.VERSION.SDK_INT>=33?input.getParcelableExtra(Intent.EXTRA_INTENT,Intent.class):input.getParcelableExtra(Intent.EXTRA_INTENT);
            if(confirmation!=null){
                try {ctx.startActivity(confirmation.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));return;}
                catch(RuntimeException ignored){}
            }
        }
        if(status==PackageInstaller.STATUS_FAILURE_ABORTED)return;
        String text=status==PackageInstaller.STATUS_SUCCESS?RiffLanguage.text(ctx, R.string.updated):RiffLanguage.text(ctx, R.string.update_failed);
        Toast.makeText(ctx,text,Toast.LENGTH_LONG).show();
    }
}
