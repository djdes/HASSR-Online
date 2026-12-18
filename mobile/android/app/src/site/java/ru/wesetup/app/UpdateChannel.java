package ru.wesetup.app;

final class UpdateChannel {
    static void register(MainActivity activity) {
        activity.registerPlugin(ApkUpdatePlugin.class);
    }
}
