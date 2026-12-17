package app.cove.workspace;

import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.SurfaceTexture;
import android.hardware.Camera;
import android.os.Bundle;
import android.view.*;
import android.widget.*;
import com.google.zxing.*;
import com.google.zxing.common.HybridBinarizer;
import com.google.zxing.qrcode.QRCodeReader;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

// Short-lived, foreground-only QR reader. Frames are never stored or transmitted.
@SuppressWarnings("deprecation")
public final class ScanActivity extends Activity implements TextureView.SurfaceTextureListener {
    private TextureView preview;
    private Camera camera;
    private final ExecutorService reader=Executors.newSingleThreadExecutor();
    private final AtomicBoolean busy=new AtomicBoolean();
    private boolean resumed;

    @Override public void onCreate(Bundle b){
        super.onCreate(b);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        FrameLayout root=new FrameLayout(this);
        root.setBackgroundColor(0xff11131c);
        preview=new TextureView(this);
        preview.setSurfaceTextureListener(this);
        root.addView(preview);
        Button close=new Button(this);
        close.setText(RiffLanguage.text(ScanActivity.this, R.string.scan));
        close.setOnClickListener(v->finish());
        FrameLayout.LayoutParams lp=new FrameLayout.LayoutParams(-2,-2,Gravity.CENTER_HORIZONTAL|Gravity.BOTTOM);
        lp.bottomMargin=(int)(54*getResources().getDisplayMetrics().density);
        root.addView(close,lp);
        setContentView(root);
        if(!granted())requestPermissions(new String[]{android.Manifest.permission.CAMERA},1);
    }
    private boolean granted(){return checkSelfPermission(android.Manifest.permission.CAMERA)==PackageManager.PERMISSION_GRANTED;}
    @Override public void onRequestPermissionsResult(int request,String[] perms,int[] result){
        super.onRequestPermissionsResult(request,perms,result);
        if(!granted())finish();else start();
    }
    private void start(){
        if(!resumed||camera!=null||!preview.isAvailable()||!granted())return;
        try{
            camera=Camera.open();
            Camera.Parameters params=camera.getParameters();
            Camera.Size best=null;
            for(Camera.Size sz:params.getSupportedPreviewSizes()){
                if(sz.width<=1280&&(best==null||sz.width>best.width))best=sz;
            }
            if(best!=null)params.setPreviewSize(best.width,best.height);
            if(params.getSupportedFocusModes().contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE))
                params.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
            camera.setParameters(params);
            int rot=getWindowManager().getDefaultDisplay().getRotation()*90;
            Camera.CameraInfo info=new Camera.CameraInfo();
            Camera.getCameraInfo(0,info);
            int angle=(info.orientation+360-rot)%360;
            camera.setDisplayOrientation(angle);
            Camera.Size size=camera.getParameters().getPreviewSize();
            float rw=preview.getWidth()/(float)(angle%180==0?size.width:size.height);
            float rh=preview.getHeight()/(float)(angle%180==0?size.height:size.width);
            preview.setScaleX(Math.min(rw,rh)/rw);preview.setScaleY(Math.min(rw,rh)/rh);
            camera.setPreviewTexture(preview.getSurfaceTexture());
            camera.setPreviewCallback((data,source)->{
                if(data==null||!busy.compareAndSet(false,true))return;
                reader.submit(()->{
                    try{
                        LuminanceSource image=new PlanarYUVLuminanceSource(data,size.width,size.height,0,0,size.width,size.height,false);
                        String text=new QRCodeReader().decode(new BinaryBitmap(new HybridBinarizer(image))).getText();
                        if(text.startsWith("cove1/")&&text.length()<220)
                            runOnUiThread(()->{setResult(RESULT_OK,new Intent().putExtra("result",text));finish();});
                    }catch(ReaderException ignored){}finally{busy.set(false);}
                });
            });
            camera.startPreview();
        }catch(Exception e){
            Toast.makeText(this,RiffLanguage.text(ScanActivity.this, R.string.camera_error),Toast.LENGTH_LONG).show();
            stop();finish();
        }
    }
    private void stop(){if(camera!=null){camera.setPreviewCallback(null);camera.release();camera=null;}}
    @Override protected void onResume(){super.onResume();resumed=true;start();}
    @Override protected void onPause(){resumed=false;stop();super.onPause();}
    @Override protected void onDestroy(){reader.shutdownNow();super.onDestroy();}
    public void onSurfaceTextureAvailable(SurfaceTexture s,int w,int h){start();}
    public void onSurfaceTextureSizeChanged(SurfaceTexture s,int w,int h){}
    public boolean onSurfaceTextureDestroyed(SurfaceTexture s){stop();return true;}
    public void onSurfaceTextureUpdated(SurfaceTexture s){}
}
