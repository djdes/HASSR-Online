package ru.wesetup.app;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.util.DisplayMetrics;
import android.view.View;

import org.robolectric.shadows.ShadowLooper;

import java.io.File;
import java.io.FileOutputStream;
import java.util.Random;
import java.util.concurrent.TimeUnit;

/** Снимки нативных экранов из Robolectric (native graphics) — в app/build/native-screenshots/. */
final class Screenshots {

    private Screenshots() {
    }

    static File save(View root, String name) throws Exception {
        ShadowLooper.idleMainLooper();
        DisplayMetrics metrics = root.getResources().getDisplayMetrics();
        root.measure(View.MeasureSpec.makeMeasureSpec(metrics.widthPixels, View.MeasureSpec.EXACTLY),
                View.MeasureSpec.makeMeasureSpec(metrics.heightPixels, View.MeasureSpec.EXACTLY));
        root.layout(0, 0, metrics.widthPixels, metrics.heightPixels);
        Bitmap bitmap = Bitmap.createBitmap(metrics.widthPixels, metrics.heightPixels, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bitmap);
        canvas.drawColor(Color.WHITE);
        root.draw(canvas);
        File out = new File("build/native-screenshots");
        //noinspection ResultOfMethodCallIgnored
        out.mkdirs();
        File file = new File(out, name);
        try (FileOutputStream stream = new FileOutputStream(file)) {
            bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream);
        }
        return file;
    }

    static void idle(long millis) {
        ShadowLooper.idleMainLooper(millis, TimeUnit.MILLISECONDS);
    }

    /**
     * «Кадр камеры» для снимков: стена кухни и белая наклейка с QR-узором —
     * в Robolectric камеры нет, а без картинки экран сканера выглядит пустым.
     */
    static Bitmap cameraScene(int width, int height, float density) {
        Bitmap scene = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(scene);
        Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
        paint.setShader(new android.graphics.LinearGradient(0, 0, width, height,
                Color.parseColor("#7E8794"), Color.parseColor("#3D434C"), android.graphics.Shader.TileMode.CLAMP));
        canvas.drawRect(0, 0, width, height, paint);
        paint.setShader(null);
        // Плитка на стене.
        paint.setColor(Color.parseColor("#22FFFFFF"));
        float tile = Math.min(width, height) / 5f;
        for (float x = 0; x < width; x += tile) canvas.drawRect(x, 0, x + 2, height, paint);
        for (float y = 0; y < height; y += tile) canvas.drawRect(0, y, width, y + 2, paint);
        // Наклейка.
        float side = Math.min(Math.min(width, height) * 0.42f, 210 * density);
        float cx = width / 2f;
        float cy = height * 0.47f;
        RectF card = new RectF(cx - side / 2f, cy - side / 2f, cx + side / 2f, cy + side / 2f);
        paint.setColor(Color.parseColor("#F7F7F4"));
        canvas.drawRoundRect(card, side * 0.06f, side * 0.06f, paint);
        int modules = 25;
        float pad = side * 0.1f;
        float cell = (side - pad * 2) / modules;
        paint.setColor(Color.parseColor("#14161C"));
        Random random = new Random(7);
        for (int row = 0; row < modules; row++) {
            for (int col = 0; col < modules; col++) {
                if (finder(row, col, modules) || (!inFinderZone(row, col, modules) && random.nextInt(100) < 47)) {
                    canvas.drawRect(card.left + pad + col * cell, card.top + pad + row * cell,
                            card.left + pad + (col + 1) * cell, card.top + pad + (row + 1) * cell, paint);
                }
            }
        }
        return scene;
    }

    private static boolean inFinderZone(int row, int col, int n) {
        return (row < 8 && col < 8) || (row < 8 && col >= n - 8) || (row >= n - 8 && col < 8);
    }

    private static boolean finder(int row, int col, int n) {
        int[][] origins = {{0, 0}, {0, n - 7}, {n - 7, 0}};
        for (int[] o : origins) {
            int r = row - o[0];
            int c = col - o[1];
            if (r < 0 || c < 0 || r > 6 || c > 6) continue;
            boolean ring = r == 0 || r == 6 || c == 0 || c == 6;
            boolean core = r >= 2 && r <= 4 && c >= 2 && c <= 4;
            return ring || core;
        }
        return false;
    }
}
