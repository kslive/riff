package app.cove.workspace;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import org.json.JSONObject;
import java.io.*;
import java.util.HashMap;
import java.util.UUID;

final class Transfers {
    private static final class Entry {
        final File file;
        final String mime;
        final long size;
        Entry(File f, String mime, long size){this.file=f;this.mime=mime;this.size=size;}
        void remove(){ file.delete(); file.getParentFile().delete(); }
    }
    private final MainActivity owner;
    private final HashMap<String,Entry> active=new HashMap<>();
    private Entry pending;
    private final File root;
    Transfers(MainActivity a) {
        owner=a;
        root=PublishedFiles.root(a);
        File[] items=root.listFiles();
        if(items!=null)for(File folder:items){
            if(System.currentTimeMillis()-folder.lastModified()>86400000L&&folder.getName().matches("[a-f0-9-]{36}")){
                File[] children=folder.listFiles();
                if(children!=null)for(File child:children)child.delete();
                folder.delete();
            }
        }
    }
    synchronized String process(JSONObject req){
        String key=req.optString("key"),op=req.optString("op");
        try {
            if(!key.matches("[0-9a-f]{24}"))throw new IOException();
            if("file_begin".equals(op)){
                long size=req.getLong("size");
                String name=req.getString("name"),mime=req.getString("mime");
                if(size<0||size>134217728L||active.size()>=6||active.containsKey(key)
                    ||!PublishedFiles.filename(name)||!mime.matches("[a-z]+/[a-zA-Z0-9.+-]+"))throw new IOException();
                File sub=new File(root,UUID.randomUUID().toString());
                File f=new File(sub,name);
                if(!sub.mkdirs()||!f.createNewFile())throw new IOException();
                active.put(key,new Entry(f,mime,size));
            }else{
                Entry entry=active.get(key);
                if(entry==null)throw new IOException();
                if("file_append".equals(op)){
                    byte[] data=Base64.decode(req.getString("body"),Base64.NO_WRAP);
                    long position=entry.file.length();
                    if(data.length<1||data.length>262144||position!=req.getLong("offset")||position+data.length>entry.size)throw new IOException();
                    try(FileOutputStream stream=new FileOutputStream(entry.file,true)){stream.write(data);}
                }else if("file_abort".equals(op)){active.remove(key);entry.remove();}
                else if(entry.file.length()==entry.size && ("file_save".equals(op)||"file_open".equals(op))){
                    active.remove(key);
                    owner.runOnUiThread(()->present(entry,"file_save".equals(op)));
                }else throw new IOException();
            }
            return "{\"data\":true}";
        }catch(Exception e){
            Entry item=active.remove(key);
            if(item!=null)item.remove();
            return "{\"error\":"+JSONObject.quote(RiffLanguage.text(owner, R.string.transfer_incomplete))+"}";
        }
    }
    private void present(Entry entry,boolean save){
        try {
            if(save){
                if(pending!=null){entry.remove();owner.notice(RiffLanguage.text(owner, R.string.choose_folder));return;}
                pending=entry;
                Intent i=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE);
                // The host previews Markdown, tables and code as text/plain. DocumentsUI
                // would append .txt, so let its own MIME map match the original filename.
                i.setType(PublishedFiles.fileType(entry.file));
                i.putExtra(Intent.EXTRA_TITLE,entry.file.getName());
                owner.startActivityForResult(i,MainActivity.SAVE_FILE);
            }else{
                if(!entry.mime.matches("(?:text/(?:plain|html)|video/[a-z0-9-]+|image/(?:jpeg|png|gif|webp)|audio/[a-z0-9-]+|application/pdf)"))throw new IOException();
                Intent view=new Intent(Intent.ACTION_VIEW);
                view.setDataAndType(PublishedFiles.uri(owner,entry.file),entry.mime);
                view.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                owner.startActivity(view);
            }
        }catch(Exception e){
            if(pending==entry)pending=null;
            entry.remove();
            owner.notice(RiffLanguage.text(owner, R.string.open_failed));
        }
    }
    void complete(Uri uri){
        final Entry item=pending;
        pending=null;
        if(item==null)return;
        if(uri==null){item.remove();return;}
        new Thread(()->{
            try(InputStream in=new FileInputStream(item.file); OutputStream out=owner.getContentResolver().openOutputStream(uri,"wt")){
                if(out==null)throw new IOException();
                byte[] buf=new byte[32768];
                for(int n;(n=in.read(buf))!=-1;)out.write(buf,0,n);
                out.flush();
            } catch(Exception e){owner.notice(RiffLanguage.text(owner, R.string.save_failed));}
            finally{item.remove();}
        },"Riff export").start();
    }
}
