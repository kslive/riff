package app.cove.workspace;

import android.app.Activity;
import android.content.Intent;
import android.content.ActivityNotFoundException;
import android.os.Bundle;
import android.os.Build;
import android.speech.RecognizerIntent;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import org.json.JSONObject;
import java.io.*;
import java.util.ArrayList;
import java.util.concurrent.*;

public final class MainActivity extends Activity {
    static { System.loadLibrary("cove_core"); }
    static native String call(String input);
    private final ExecutorService background = Executors.newFixedThreadPool(4);
    private WebView web;
    private Nearby nearby;
    private final String ticket=java.util.UUID.randomUUID().toString();
    private static final String ORIGIN = "https://cove.invalid/";
    private static final int SCAN=1, DICTATE=2;

    @Override public void onCreate(Bundle b) {
        super.onCreate(b);
        FrameLayout root=new FrameLayout(this);
        nearby=new Nearby(this);
        web=new WebView(this);
        root.addView(web);
        setContentView(root);
        if (Build.VERSION.SDK_INT>=30) {
            getWindow().setDecorFitsSystemWindows(false);
            root.setOnApplyWindowInsetsListener((v,insets)->{
                android.graphics.Insets edges=insets.getInsets(WindowInsets.Type.systemBars()|WindowInsets.Type.displayCutout()|WindowInsets.Type.ime());
                v.setPadding(edges.left,edges.top,edges.right,edges.bottom);
                return insets;
            });
            root.requestApplyInsets();
            WindowInsetsController controls=getWindow().getInsetsController();
            if(controls!=null)controls.setSystemBarsAppearance(WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS,WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS);
        }
        WebSettings settings=web.getSettings();
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setJavaScriptEnabled(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(false);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setBlockNetworkLoads(true);
        settings.setGeolocationEnabled(false);
        web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView w, WebResourceRequest r){ return true; }
        });
        // Bundled scripts are hash-allowlisted. No remote pages or user-supplied HTML.
        web.addJavascriptInterface(new Bridge(),"CoveAndroid");
        try (InputStream in=getAssets().open("cove.html")) {
            ByteArrayOutputStream data=new ByteArrayOutputStream();
            byte[] buf=new byte[16384];
            for(int n;(n=in.read(buf))!=-1;) data.write(buf,0,n);
            String html = data.toString("UTF-8").replaceFirst("<head>", "<head><meta name=\"cove-native\" content=\""+ticket+"\">");
            web.loadDataWithBaseURL(ORIGIN,html,"text/html",null,ORIGIN);
        } catch(IOException e) { throw new IllegalStateException("Missing local assets"); }
    }
    private void evaluate(String script) {
        runOnUiThread(()->{ if(!isDestroyed()&&web!=null)web.evaluateJavascript(script,null); });
    }
    private void notice(String t) {
        evaluate("window.toast("+JSONObject.quote(t)+")");
    }
    final class Bridge {
        @JavascriptInterface public void send(String auth,int id,String message) {
            if(!ticket.equals(auth)||message==null||message.length()>65536)return;
            background.submit(()->{
                String res="{\"op\":\"peers\"}".equals(message)?nearby.result():call(message);
                if(res!=null)evaluate("window.coveReply("+id+","+JSONObject.quote(res)+")");
            });
        }
        @JavascriptInterface public void scan(String auth) {
            if(!ticket.equals(auth)) return;
            runOnUiThread(()->startActivityForResult(new Intent(MainActivity.this,ScanActivity.class),SCAN));
        }
        @JavascriptInterface public void appearance(String auth,boolean dark) {
            if(!ticket.equals(auth)) return;
            runOnUiThread(()->{
                int color=dark?0xff000000:0xffffffff;
                web.setBackgroundColor(color);
                getWindow().getDecorView().setBackgroundColor(color);
                getWindow().setStatusBarColor(color);
                getWindow().setNavigationBarColor(color);
                if(Build.VERSION.SDK_INT>=30) {
                    WindowInsetsController c=getWindow().getInsetsController();
                    int mask=WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    if(c!=null)c.setSystemBarsAppearance(dark?0:mask,mask);
                }
            });
        }
        @JavascriptInterface public void voice(String auth){
            if(!ticket.equals(auth))return;
            runOnUiThread(()->{
                Intent i=new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
                i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL,RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE,true);
                i.putExtra(RecognizerIntent.EXTRA_PROMPT,"Cove · Диктовка в черновик");
                try { startActivityForResult(i,DICTATE); }
                catch(ActivityNotFoundException e) { notice("Установи системный сервис распознавания речи"); }
            });
        }
    }
    @Override protected void onActivityResult(int request,int result,Intent data){
        super.onActivityResult(request,result,data);
        if(result!=RESULT_OK||data==null)return;
        if(request==SCAN){
            String code=data.getStringExtra("result");
            if(code!=null)evaluate("window.coveScan("+JSONObject.quote(code)+")");
        }else if(request==DICTATE){
            ArrayList<String> words=data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
            if(words!=null&&!words.isEmpty())evaluate("window.coveVoice("+JSONObject.quote(words.get(0))+")");
        }
    }
    @Override public void onBackPressed(){
        web.evaluateJavascript("window.back()",result->{if(!"true".equals(result))moveTaskToBack(true);});
    }
    @Override protected void onPause(){nearby.stop();super.onPause();web.onPause();}
    @Override protected void onResume(){super.onResume();web.onResume();nearby.start();}
    @Override protected void onDestroy(){
        nearby.stop();background.shutdownNow();
        web.removeJavascriptInterface("CoveAndroid");
        web.destroy();
        web=null;
        super.onDestroy();
    }
}
