package be.familyskiquest.app;

import android.os.Bundle;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SkiTrackerPlugin.class);
        super.onCreate(savedInstanceState);
        if (bridge == null) return;
        // The page runs in its own process, which Android may take back during a long day.
        // Left unhandled, that closes the whole app, and the recorder with it.
        bridge.addWebViewListener(new WebViewListener() {
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (hasWindowFocus()) recreate();
                else finish(); // opened again, the app reads what was recorded meanwhile
                return true;
            }
        });
    }
}
