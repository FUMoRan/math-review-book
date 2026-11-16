package com.fumoran.mathreview;

import android.app.Activity;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.webkit.WebViewAssetLoader;

import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.Locale;

/**
 * 数学复习本 Android 壳：
 * - 用 WebViewAssetLoader 把 assets 里的网页以 https 源提供，localStorage / IndexedDB / fetch 均正常
 * - 文件选择器：导入 JSON、选择图片（AI 识题 / 配图）
 * - 原生保存：网页里的「导出」走这里写入系统「下载」目录
 */
public class MainActivity extends Activity {

    private static final String HOST = "appassets.androidplatform.net";
    private static final int REQ_FILE = 1001;

    private WebView webView;
    private WebViewAssetLoader assetLoader;
    private ValueCallback<Uri[]> filePathCallback;

    private File pendingFile;
    private String pendingName;
    private OutputStream pendingOut;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        webView = new WebView(this);
        setContentView(webView);

        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_ALWAYS_ALLOW);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setTextZoom(100);
        s.setUserAgentString(s.getUserAgentString() + " MathReviewApp/1.0");

        assetLoader = new WebViewAssetLoader.Builder()
                .setDomain(HOST)
                // 自定义 MIME：保证 woff2 字体、JSON 等都能被 WebView 正确解析
                .addPathHandler("/", this::serveAsset)
                .build();

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (HOST.equals(url.getHost())) return false;
                // 站外链接（如 AI 服务商文档）交给系统浏览器
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, url));
                } catch (Exception ignored) {
                }
                return true;
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback,
                                             FileChooserParams params) {
                if (filePathCallback != null) {
                    filePathCallback.onReceiveValue(null);
                }
                filePathCallback = callback;

                Intent intent = new Intent(Intent.ACTION_GET_CONTENT);
                intent.addCategory(Intent.CATEGORY_OPENABLE);
                // 统一用 */*：部分文件管理器会把 application/json 的备份文件隐藏起来
                intent.setType("*/*");
                if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
                    intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                }
                try {
                    startActivityForResult(intent, REQ_FILE);
                    return true;
                } catch (Exception e) {
                    filePathCallback = null;
                    return false;
                }
            }
        });

        webView.addJavascriptInterface(new Bridge(), "MQAndroid");

        syncSystemBars(false);
        webView.loadUrl("https://" + HOST + "/index.html");
    }

    /* ---------------- 返回键：先让网页关弹层，再退出 ---------------- */
    @Override
    public void onBackPressed() {
        WebView wv = webView;
        if (wv == null) {
            super.onBackPressed();
            return;
        }
        wv.evaluateJavascript(
                "(function(){try{return !!(window.__mqOnBack&&window.__mqOnBack());}catch(e){return false;}})()",
                value -> {
                    if ("true".equals(value)) return;
                    if (wv.canGoBack()) wv.goBack();
                    else moveTaskToBack(true);
                });
    }

    /* ---------------- 文件选择结果 ---------------- */
    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode != REQ_FILE) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        Uri[] results = null;
        if (resultCode == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                int count = data.getClipData().getItemCount();
                results = new Uri[count];
                for (int i = 0; i < count; i++) {
                    results[i] = data.getClipData().getItemAt(i).getUri();
                }
            } else if (data.getData() != null) {
                results = new Uri[]{data.getData()};
            }
        }
        if (filePathCallback != null) {
            filePathCallback.onReceiveValue(results);
            filePathCallback = null;
        }
    }

    /* ---------------- 静态资源 ---------------- */
    private WebResourceResponse serveAsset(String path) {
        if (path == null || path.isEmpty() || "/".equals(path)) path = "index.html";
        if (path.startsWith("/")) path = path.substring(1);
        try {
            InputStream stream = getAssets().open(path);
            String mime = mimeOf(path);
            String encoding = null;
            if (mime.startsWith("text/") || mime.contains("javascript")
                    || mime.contains("json") || mime.contains("svg")) {
                encoding = "utf-8";
            }
            return new WebResourceResponse(mime, encoding, stream);
        } catch (IOException e) {
            return null;
        }
    }

    private static String mimeOf(String path) {
        String p = path.toLowerCase(Locale.ROOT);
        if (p.endsWith(".html") || p.endsWith(".htm")) return "text/html";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "application/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".json") || p.endsWith(".map")) return "application/json";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".woff")) return "font/woff";
        if (p.endsWith(".ttf")) return "font/ttf";
        if (p.endsWith(".otf")) return "font/otf";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".ico")) return "image/x-icon";
        return "application/octet-stream";
    }

    /* ---------------- 系统栏配色 ---------------- */
    private void syncSystemBars(final boolean dark) {
        runOnUiThread(() -> {
            Window w = getWindow();
            int bg = dark ? Color.parseColor("#12141a") : Color.parseColor("#f6f7fb");
            w.setStatusBarColor(bg);
            w.setNavigationBarColor(bg);
            View decor = w.getDecorView();
            if (dark) {
                decor.setSystemUiVisibility(0);
            } else {
                decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR
                        | (Build.VERSION.SDK_INT >= 26 ? View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR : 0));
            }
        });
    }

    /* ---------------- 网页 ↔ 原生桥 ---------------- */
    private class Bridge {

        @JavascriptInterface
        public void setDark(final boolean dark) {
            syncSystemBars(dark);
        }

        @JavascriptInterface
        public void saveStart(String name) {
            abortSave();
            pendingName = safeName(name);
            File dir = getCacheDir();
            pendingFile = new File(dir, "export-" + System.currentTimeMillis() + ".json");
            try {
                pendingOut = new BufferedOutputStream(new FileOutputStream(pendingFile));
            } catch (Exception e) {
                pendingOut = null;
                pendingFile = null;
            }
        }

        @JavascriptInterface
        public void saveChunk(String base64) {
            if (pendingOut == null || base64 == null) return;
            try {
                pendingOut.write(Base64.decode(base64, Base64.DEFAULT));
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void saveEnd() {
            try {
                if (pendingOut != null) {
                    pendingOut.flush();
                    pendingOut.close();
                }
            } catch (Exception ignored) {
            }
            pendingOut = null;

            final File file = pendingFile;
            final String name = pendingName;
            pendingFile = null;
            pendingName = null;
            if (file == null || !file.exists() || name == null) return;

            new Thread(() -> {
                try {
                    String where = publishToDownloads(file, name);
                    toast("已保存到 " + where);
                } catch (Exception e) {
                    toast("保存失败：" + e.getMessage());
                } finally {
                    //noinspection ResultOfMethodCallIgnored
                    file.delete();
                }
            }).start();
        }

        @JavascriptInterface
        public void saveAbort() {
            abortSave();
        }
    }

    private void abortSave() {
        try {
            if (pendingOut != null) pendingOut.close();
        } catch (Exception ignored) {
        }
        pendingOut = null;
        if (pendingFile != null) {
            //noinspection ResultOfMethodCallIgnored
            pendingFile.delete();
        }
        pendingFile = null;
        pendingName = null;
    }

    private static String safeName(String name) {
        String n = (name == null || name.trim().isEmpty()) ? "备份.json" : name.trim();
        n = n.replaceAll("[\\\\/:*?\"<>|]", "_");
        if (!n.toLowerCase().endsWith(".json")) n += ".json";
        return n;
    }

    /** 写入系统「下载」目录；返回给用户看的路径 */
    private String publishToDownloads(File src, String name) throws Exception {
        if (Build.VERSION.SDK_INT >= 29) {
            ContentValues cv = new ContentValues();
            cv.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
            cv.put(MediaStore.MediaColumns.MIME_TYPE, "application/json");
            cv.put(MediaStore.MediaColumns.RELATIVE_PATH,
                    Environment.DIRECTORY_DOWNLOADS + "/数学复习本");
            cv.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
            if (uri == null) throw new Exception("无法创建下载文件");
            try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                if (os == null) throw new Exception("无法写入下载文件");
                copy(src, os);
            }
            cv.clear();
            cv.put(MediaStore.MediaColumns.IS_PENDING, 0);
            getContentResolver().update(uri, cv, null, null);
            return "下载/数学复习本/" + name;
        }

        File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) dir = getFilesDir();
        File target = new File(dir, name);
        try (OutputStream os = new FileOutputStream(target)) {
            copy(src, os);
        }
        return target.getAbsolutePath();
    }

    private static void copy(File src, OutputStream os) throws Exception {
        try (InputStream is = new FileInputStream(src)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = is.read(buf)) > 0) os.write(buf, 0, n);
        }
        os.flush();
    }

    private void toast(final String msg) {
        mainHandler.post(() -> Toast.makeText(MainActivity.this, msg, Toast.LENGTH_LONG).show());
    }

    /* ---------------- 生命周期 ---------------- */
    @Override
    protected void onPause() {
        if (webView != null) webView.onPause();
        super.onPause();
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (webView != null) webView.onResume();
    }

    @Override
    protected void onDestroy() {
        abortSave();
        if (webView != null) {
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }
}
