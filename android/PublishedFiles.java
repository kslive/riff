package app.cove.workspace;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import android.webkit.MimeTypeMap;
import java.io.File;
import java.io.FileNotFoundException;
import java.util.List;

// Only grant the selected app a read-only URI for the exact exported snapshot.
public final class PublishedFiles extends ContentProvider {
    static File root(Context c){ return new File(c.getCacheDir(),"exported-results"); }
    static Uri uri(Context c,File f){
        return new Uri.Builder().scheme("content").authority(c.getPackageName()+".results")
            .appendPath(f.getParentFile().getName()).appendPath(f.getName()).build();
    }
    static boolean filename(String name){
        return name!=null && !name.isEmpty() && !name.startsWith(".") && name.length()<=224
            && name.indexOf('/')<0 && name.indexOf('\\')<0 && name.indexOf(':')<0 && !name.matches(".*\\p{Cntrl}.*");
    }
    private File locate(Uri uri) {
        List<String> bits=uri.getPathSegments();
        if(bits.size()!=2 || !bits.get(0).matches("[a-f0-9-]{36}") || !filename(bits.get(1)))return null;
        File path=new File(new File(root(getContext()),bits.get(0)),bits.get(1));
        try{
            File expected=new File(new File(new File(getContext().getCacheDir().getCanonicalFile(),"exported-results"),bits.get(0)),bits.get(1));
            return path.isFile() && path.getCanonicalFile().equals(expected)?path:null;
        }
        catch(java.io.IOException e){return null;}
    }
    @Override public boolean onCreate(){return true;}
    @Override public String getType(Uri uri){
        File f=locate(uri);
        return f==null ? null : fileType(f);
    }
    static String fileType(File f){
        String ext=f.getName().substring(f.getName().lastIndexOf('.')+1).toLowerCase(java.util.Locale.ROOT);
        String mime=MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        return mime==null?"application/octet-stream":mime;
    }
    @Override public ParcelFileDescriptor openFile(Uri uri,String mode) throws FileNotFoundException {
        File f=locate(uri);if(!"r".equals(mode)||f==null)throw new FileNotFoundException();
        return ParcelFileDescriptor.open(f,ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public Cursor query(Uri uri,String[] fields,String filter,String[] args,String sort){
        File f=locate(uri);
        if(fields==null)fields=new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};
        MatrixCursor results=new MatrixCursor(fields);
        if(f!=null){
            MatrixCursor.RowBuilder row=results.newRow();
            for(String col:fields){
                if(OpenableColumns.DISPLAY_NAME.equals(col))row.add(f.getName());
                else if(OpenableColumns.SIZE.equals(col))row.add(f.length());
                else row.add(null);
            }
        }
        return results;
    }
    @Override public Uri insert(Uri uri,ContentValues v){throw new UnsupportedOperationException();}
    @Override public int update(Uri uri,ContentValues v,String sel,String[] args){throw new UnsupportedOperationException();}
    @Override public int delete(Uri uri,String sel,String[] args){throw new UnsupportedOperationException();}
}
