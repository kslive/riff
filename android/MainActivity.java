package app.cove.workspace;

import android.app.Activity;
import android.content.Intent;
import android.content.ActivityNotFoundException;
import android.os.Bundle;
import android.os.Build;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import org.json.JSONObject;
import java.io.*;
import java.util.ArrayList;

public final class MainActivity extends Activity {
    static { System.loadLibrary("cove_core"); }
    static native String call(String input);
    static native String saveNative();
    static native String updateNative(String input,String storage);
    private JSONObject pendingPackage;
    private static final int INSTALL_ACCESS=5;
    private int installReply;
    static native boolean loadNative(String data);
    private final BridgeDispatch calls = new BridgeDispatch();
    private WebView web;
    private Nearby nearby;
    private final AlertControls alerts = new AlertControls(this);
    private Transfers exports;
    private ValueCallback<android.net.Uri[]> chooser;
    static final int PICK_FILE=3,SAVE_FILE=4;
    private final String ticket=java.util.UUID.randomUUID().toString();
    private static final String ORIGIN = "https://cove.invalid/";
    private static final int SCAN=1;
    private final LocalDictation microphone = new LocalDictation(this);

    @Override public void onCreate(Bundle b) {
        super.onCreate(b);
        alerts.receive(getIntent());
        nearby=Nearby.shared(this);
        exports=new Transfers(this);
        web=new WebView(this);
        boolean night=(getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK)
                ==android.content.res.Configuration.UI_MODE_NIGHT_YES;
        boolean initialDark=getPreferences(MODE_PRIVATE).getBoolean("dark",night);
        web.setVerticalScrollBarEnabled(false);
        web.setHorizontalScrollBarEnabled(false);
        FrameLayout root;
        if (Build.VERSION.SDK_INT>=30) {
            getWindow().setDecorFitsSystemWindows(false);
            root=new ImeFrame(web);
        } else {
            root=new FrameLayout(this);
            root.addView(web);
        }
        // Cover the WebView until its first committed frame. Keep the same
        // Riff mark as the system splash instead of layering a second spinner.
        FrameLayout opening=new FrameLayout(this);
        opening.setBackgroundColor(initialDark?0xff000000:0xffffffff);
        ImageView mark=new ImageView(this);
        mark.setImageResource(R.mipmap.riff);
        mark.setContentDescription(localized(R.string.opening_riff));
        int size=Math.round(48*getResources().getDisplayMetrics().density);
        opening.addView(mark,new FrameLayout.LayoutParams(size,size,Gravity.CENTER));
        root.addView(opening);
        setContentView(root);
        root.requestApplyInsets();
        applyColors(initialDark);
        WebSettings settings=web.getSettings();
        // The entire app shares this WebView. Viewers handle their own zoom.
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptEnabled(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setBlockNetworkLoads(true);
        settings.setGeolocationEnabled(false);
        web.setWebViewClient(new WebViewClient(){
            @Override public void onPageFinished(WebView w,String url) {
                if(opening.getParent()==null||isDestroyed()||w!=web)return;
                w.postVisualStateCallback(0,new WebView.VisualStateCallback(){
                    @Override public void onComplete(long id) {
                        if(w==web&&opening.getParent()==root)root.removeView(opening);
                    }
                });
            }
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r){ return true; }
        });
        // Only the app's bundled scripts run. HTML results use an isolated, scriptless frame.
        web.setWebChromeClient(new WebChromeClient(){
            @Override public boolean onShowFileChooser(WebView w, ValueCallback<android.net.Uri[]> callback,FileChooserParams params){
                if(chooser!=null)chooser.onReceiveValue(null);
                chooser=callback;
                String[] types=params.getAcceptTypes();
                boolean photos=types.length==1 && types[0].startsWith("image/");
                boolean multiple=params.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE;
                if(photos && Build.VERSION.SDK_INT>=33){
                    Intent album=new Intent(android.provider.MediaStore.ACTION_PICK_IMAGES).setType("image/*");
                    if(multiple)album.putExtra(android.provider.MediaStore.EXTRA_PICK_IMAGES_MAX,6);
                    try{startActivityForResult(album,PICK_FILE);return true;}
                    catch(ActivityNotFoundException | SecurityException ignored){}
                }
                Intent pick=new Intent(Intent.ACTION_OPEN_DOCUMENT);
                pick.addCategory(Intent.CATEGORY_OPENABLE);
                pick.setType(photos?"image/*":"*/*");
                pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,multiple);
                try{startActivityForResult(pick,PICK_FILE);}
                catch(ActivityNotFoundException | SecurityException e){chooser=null;callback.onReceiveValue(null);notice(localized(R.string.picker_missing));}
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(),"CoveAndroid");
        try (InputStream in=getAssets().open("cove.html")) {
            ByteArrayOutputStream data=new ByteArrayOutputStream();
            byte[] buf=new byte[16384];
            for(int n;(n=in.read(buf))!=-1;) data.write(buf,0,n);
            String html = data.toString("UTF-8").replaceFirst("<head>", "<head><meta name=\"cove-native\" content=\""+ticket+"\">"+RiffLanguage.metadata(this));
            web.loadDataWithBaseURL(ORIGIN,html,"text/html",null,ORIGIN);
        } catch(IOException e) { throw new IllegalStateException("Missing local assets"); }
    }
    private String localized(int id) {
        return RiffLanguage.text(this, id);
    }
    private void applyColors(boolean dark) {
        int color=dark?0xff000000:0xffffffff;
        Window window=getWindow();
        web.setBackgroundColor(color);
        window.getDecorView().setBackgroundColor(color);
        window.setStatusBarColor(color);
        window.setNavigationBarColor(color);
        if(Build.VERSION.SDK_INT>=30) {
            WindowInsetsController controls=window.getInsetsController();
            int mask=WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    |WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            if(controls!=null)controls.setSystemBarsAppearance(dark?0:mask,mask);
        } else {
            View decor=window.getDecorView();
            int mask=View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            decor.setSystemUiVisibility((decor.getSystemUiVisibility() & ~mask)|(dark?0:mask));
        }
    }
    void evaluate(String script) {
        runOnUiThread(()->{ if(!isDestroyed()&&web!=null)web.evaluateJavascript(script,null); });
    }
    void notice(String t) {
        evaluate("window.toast("+JSONObject.quote(t)+")");
    }
    private void openWebLink(int id, String request) {
        String reply="{\"error\":"+JSONObject.quote(localized(R.string.link_error))+"}";
        try {
            String link = new JSONObject(request).getString("url");
            java.net.URI address = new java.net.URI(link);
            if (link.length()<=4096 && hasWindowFocus() && address.getHost()!=null && address.getRawUserInfo()==null &&
                ("https".equals(address.getScheme()) || "http".equals(address.getScheme()))) {
                Intent intent=new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(address.toASCIIString()));
                intent.addCategory(Intent.CATEGORY_BROWSABLE);
                startActivity(intent);
                reply="{\"data\":true}";
            }
        } catch (org.json.JSONException | java.net.URISyntaxException | ActivityNotFoundException | SecurityException ignored) {}
        evaluate("window.coveReply("+id+","+JSONObject.quote(reply)+")");
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        alerts.receive(intent);
    }
    @Override public void onRequestPermissionsResult(int code,String[] permissions,int[] results) {
        super.onRequestPermissionsResult(code,permissions,results);
        if(code==AlertControls.REQUEST) alerts.result();
        if(code==LocalDictation.REQUEST) microphone.result();
    }
    final class Bridge {
        @JavascriptInterface public boolean alertsEnabled(String auth) {
            return ticket.equals(auth) && AgentAlerts.enabled(MainActivity.this);
        }
        @JavascriptInterface public String alertsIssue(String auth) {
            return ticket.equals(auth) ? alerts.issue() : "";
        }
        @JavascriptInterface public boolean alertPreviews(String auth) {
            return ticket.equals(auth) && AgentAlerts.previews(MainActivity.this);
        }
        @JavascriptInterface public void alerts(String auth,String action) {
            if(ticket.equals(auth) && action!=null) runOnUiThread(()->alerts.action(action));
        }
        @JavascriptInterface public String takeAlert(String auth) {
            return ticket.equals(auth) ? alerts.take() : null;
        }
        @JavascriptInterface public void send(String auth,int id,String message) {
            if(!ticket.equals(auth)||message==null||message.length()>3200000)return;
            if(message.startsWith("{\"op\":\"voice_")){
                runOnUiThread(()->microphone.command(id,message));
                return;
            }
            if(message.startsWith("{\"op\":\"open_url\"")){
                runOnUiThread(()->openWebLink(id,message));
                return;
            }
            calls.submit(message,()->{
                if(message.startsWith("{\"op\":\"file_")){
                    try{
                        String response=exports.process(new JSONObject(message));
                        evaluate("window.coveReply("+id+","+JSONObject.quote(response)+")");
                    }catch(org.json.JSONException e){notice(localized(R.string.file_receive_error));}
                    return;
                }
                if("{\"op\":\"peers\"}".equals(message)){
                    evaluate("window.coveReply("+id+","+JSONObject.quote(nearby.result())+")");
                    return;
                }
                if(message.startsWith("{\"op\":\"ota_")){
                    try {
                        String reply=updateNative(message,AppUpdate.folder(MainActivity.this).getAbsolutePath());
                        JSONObject response=new JSONObject(reply);
                        if(new JSONObject(message).optString("op").equals("ota_prepare") && response.has("data")){
                            JSONObject meta=response.getJSONObject("data");
                            runOnUiThread(()->installPackage(id,meta));
                            return;
                        }
                        evaluate("window.coveReply("+id+","+JSONObject.quote(reply)+")");
                    }catch(Exception e){bridgeError(id,localized(R.string.update_verify_error));}
                    return;
                }
                // A transient Keystore failure is not an empty pairing list.
                // Discovery and update checks do not read the store.
                if(!PairingStore.restore(MainActivity.this) && message.startsWith("{\"op\":\"hosts\"")){
                    bridgeError(id,"pairing unavailable");
                    return;
                }
                String res=call(message);
                try {
                    String op=new JSONObject(message).optString("op");
                    if(("join".equals(op)||"forget".equals(op)) && res!=null && new JSONObject(res).has("data")
                        && !PairingStore.save(MainActivity.this)) notice(localized(R.string.pairing_save_error));
                } catch(org.json.JSONException ignored) {}
                if(res!=null)evaluate("window.coveReply("+id+","+JSONObject.quote(res)+")");
            });
        }
        @JavascriptInterface public void scan(String auth) {
            if(!ticket.equals(auth)) return;
            runOnUiThread(()->startActivityForResult(new Intent(MainActivity.this,ScanActivity.class),SCAN));
        }
        @JavascriptInterface public void language(String auth, String value) {
            if (!ticket.equals(auth)) return;
            RiffLanguage.select(MainActivity.this, value);
            runOnUiThread(() -> alerts.refreshLanguage());
        }
        @JavascriptInterface public int dismissedUpdate(String auth) {
            if (!ticket.equals(auth)) return 0;
            return getPreferences(MODE_PRIVATE).getInt("dismissedUpdate", 0);
        }
        @JavascriptInterface public boolean dismissUpdate(String auth, int build) {
            if (!ticket.equals(auth) || build <= 0) return false;
            // WebView can lose its pending writes if the app stops right after the tap.
            // Commit this one preference on the bridge thread before hiding the banner.
            return getPreferences(MODE_PRIVATE).edit().putInt("dismissedUpdate", build).commit();
        }
        @JavascriptInterface public void appearance(String auth,boolean dark) {
            if(!ticket.equals(auth)) return;
            runOnUiThread(()->{
                if(isDestroyed() || web==null)return;
                applyColors(dark);
                android.content.SharedPreferences prefs=getPreferences(MODE_PRIVATE);
                if(prefs.contains("dark")&&prefs.getBoolean("dark",dark)==dark)return;
                prefs.edit().putBoolean("dark",dark).apply();
                // Use the same theme for the system splash before WebView starts, including upgrades.
                if(Build.VERSION.SDK_INT>=31){
                    android.app.UiModeManager modes=getSystemService(android.app.UiModeManager.class);
                    if(modes!=null)modes.setApplicationNightMode(dark
                            ?android.app.UiModeManager.MODE_NIGHT_YES:android.app.UiModeManager.MODE_NIGHT_NO);
                }
            });
        }
    }
    private void bridgeError(int id,String message){
        String error="{\"error\":"+JSONObject.quote(message)+"}";
        evaluate("window.coveReply("+id+","+JSONObject.quote(error)+")");
    }
    private void installPackage(int id,JSONObject info){
        if(isFinishing()||isDestroyed()||pendingPackage!=null){bridgeError(id,localized(R.string.update_foreground));return;}
        if(!getPackageManager().canRequestPackageInstalls()){
            Intent settings=new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,android.net.Uri.parse("package:"+getPackageName()));
            pendingPackage=info;
            installReply=id;
            try{startActivityForResult(settings,INSTALL_ACCESS);}
            catch(RuntimeException e){pendingPackage=null;bridgeError(id,localized(R.string.install_permission));}
            return;
        }
        calls.background.submit(()->{
            try{
                AppUpdate.submit(this,info);
                evaluate("window.coveReply("+id+",'{\"data\":true}')");
            }catch(Exception error){bridgeError(id,localized(R.string.install_error));}
        });
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(request==INSTALL_ACCESS){
            JSONObject meta=pendingPackage;
            pendingPackage=null;
            if(meta!=null && getPackageManager().canRequestPackageInstalls())installPackage(installReply,meta);
            else bridgeError(installReply,localized(R.string.install_denied));
            return;
        }
        if(request==SAVE_FILE){exports.complete(result==RESULT_OK&&data!=null?data.getData():null);return;}
        if(request==PICK_FILE){
            ValueCallback<android.net.Uri[]> receiver=chooser;
            if(receiver!=null){
                ArrayList<android.net.Uri> selected=new ArrayList<>();
                if(result==RESULT_OK&&data!=null){
                    if(data.getClipData()!=null){
                        if(data.getClipData().getItemCount()>6)notice(localized(R.string.picker_limit));
                        for(int i=0;i<Math.min(6,data.getClipData().getItemCount());i++){
                            android.net.Uri u=data.getClipData().getItemAt(i).getUri();
                            if(u!=null&&"content".equals(u.getScheme()))selected.add(u);
                        }
                    }
                    if(selected.isEmpty()&&data.getData()!=null&&"content".equals(data.getData().getScheme()))selected.add(data.getData());
                }
                if(selected.isEmpty()){
                    chooser=null;
                    receiver.onReceiveValue(null);
                    if(result==RESULT_OK)notice(localized(R.string.picker_unreadable));
                }else calls.background.execute(()->{
                    android.net.Uri[] files=new android.net.Uri[selected.size()];
                    for(int i=0;i<files.length;i++)files[i]=PickedPhotos.readable(getApplicationContext(),selected.get(i));
                    runOnUiThread(()->{
                        if(chooser!=receiver||web==null)return;
                        chooser=null;
                        receiver.onReceiveValue(files);
                    });
                });
            }
            return;
        }
        if(result!=RESULT_OK||data==null)return;
        if(request==SCAN){
            String code=data.getStringExtra("result");
            if(code!=null)evaluate("window.coveScan("+JSONObject.quote(code)+")");
        }
    }
    @Override public void onBackPressed(){
        web.evaluateJavascript("window.back()",result->{if(!"true".equals(result))moveTaskToBack(true);});
    }
    // A fold can change the physical display during IME resize.
    @Override public void onConfigurationChanged(android.content.res.Configuration config) {
        super.onConfigurationChanged(config);
        if(web==null)return;
        final WebView view=web;
        evaluate("window.riffSystemLanguage?.("+JSONObject.quote(RiffLanguage.system(this))+")");
        view.requestApplyInsets();
        view.postDelayed(()->{
            if(view!=web||!view.isAttachedToWindow())return;
            view.evaluateJavascript("window.coveWindowChanged?.()",ignored->{
                if(view!=web||!view.isAttachedToWindow())return;
                view.postVisualStateCallback(0,new WebView.VisualStateCallback(){
                    @Override public void onComplete(long id) { if(web==view) view.postInvalidateOnAnimation(); }
                });
            });
        },125);
    }
    @Override protected void onPause(){microphone.visible(false);alerts.visible(false);nearby.release(this);super.onPause();web.onPause();}
    @Override protected void onResume(){super.onResume();web.onResume();nearby.acquire(this);alerts.visible(true);microphone.visible(true);}
    @Override protected void onDestroy(){
        nearby.release(this);calls.close();
        if(chooser!=null){chooser.onReceiveValue(null);chooser=null;}
        web.removeJavascriptInterface("CoveAndroid");
        web.destroy();
        web=null;
        super.onDestroy();
    }
}
