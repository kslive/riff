package app.cove.workspace;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import java.util.Locale;

// A device setting, separate from the speech recognizer and remote Mac.
final class RiffLanguage {
    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("interface", Context.MODE_PRIVATE);
    }

    private static boolean supported(String value) {
        return "en".equals(value) || "ru".equals(value);
    }

    private static String choice(Context context) {
        String value = prefs(context).getString("language", "auto");
        return supported(value) ? value : "auto";
    }

    static String system(Context context) {
        Locale primary = context.getResources().getConfiguration().getLocales().get(0);
        return "ru".equals(primary.getLanguage()) ? "ru" : "en";
    }

    static void select(Context context, String value) {
        if (!supported(value) && !"auto".equals(value)) return;
        if (!value.equals(choice(context))) prefs(context).edit().putString("language", value).apply();
    }

    static String metadata(Context context) {
        return "<meta name=\"riff-system\" content=\"" + system(context) + "\">"
                + "<meta name=\"riff-language\" content=\"" + choice(context) + "\">";
    }

    static String text(Context context, int id) {
        String language = choice(context);
        if ("auto".equals(language)) language = system(context);
        Configuration config = new Configuration(context.getResources().getConfiguration());
        config.setLocale(Locale.forLanguageTag(language));
        return context.createConfigurationContext(config).getString(id);
    }
}
