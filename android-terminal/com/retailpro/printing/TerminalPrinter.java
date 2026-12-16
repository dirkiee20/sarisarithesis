package com.retailpro.printing;

import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.pdf.PdfRenderer;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelFileDescriptor;

import com.sunmi.peripheral.printer.InnerPrinterCallback;
import com.sunmi.peripheral.printer.InnerPrinterManager;
import com.sunmi.peripheral.printer.InnerResultCallback;
import com.sunmi.peripheral.printer.SunmiPrinterService;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;

import io.flutter.plugin.common.BinaryMessenger;
import io.flutter.plugin.common.MethodChannel;

/** Both apps send a finished document. No checkout, connectivity or storage permission required. */
public final class TerminalPrinter {
    private static final String SERVICE = "woyou.aidlservice.jiuiv5";
    private static final AtomicBoolean busy = new AtomicBoolean();
    private static final Handler main = new Handler(Looper.getMainLooper());

    public static void register(Context context, BinaryMessenger messenger) {
        Context app = context.getApplicationContext();
        new MethodChannel(messenger, "retailpro/terminal").setMethodCallHandler((call, result) -> {
            boolean available = app.getPackageManager().resolveService(
                new Intent(SERVICE + ".IWoyouService").setPackage(SERVICE), 0) != null;
            if ("available".equals(call.method)) {
                result.success(available);
            } else if (!"print".equals(call.method)) {
                result.notImplemented();
            } else if (!available) {
                result.error("missing", "No SUNMI printer service. Choose Android system printing.", null);
            } else if (!(call.arguments instanceof byte[])) {
                result.error("document", "Missing print document.", null);
            } else if (!busy.compareAndSet(false, true)) {
                result.error("busy", "Another print job is running.", null);
            } else {
                new Job(app, result, (byte[]) call.arguments).start();
            }
        });
    }

    private static final class Job extends InnerPrinterCallback {
        final Context app;
        final MethodChannel.Result result;
        final byte[] pdf;
        final InnerPrinterManager manager = InnerPrinterManager.getInstance();
        final Runnable timeout = () -> finish("Printer connection timed out.");
        boolean bound, started, done;
        volatile boolean disconnected;

        Job(Context app, MethodChannel.Result result, byte[] pdf) {
            this.app = app;
            this.result = result;
            this.pdf = pdf;
        }

        void start() {
            try {
                bound = manager.bindService(app, this);
                if (bound) main.postDelayed(timeout, 5000);
                else finish("Could not connect to the printer.");
            } catch (Exception e) {
                finish("Cannot open the terminal printer service.");
            }
        }

        void finish(String error) {
            if (done) return;
            done = true;
            main.removeCallbacks(timeout);
            if (bound) {
                try { manager.unBindService(app, this); } catch (Exception ignored) {}
            }
            busy.set(false);
            if (error == null) result.success(true);
            else result.error("printer", error, null);
        }

        @Override protected void onDisconnected() {
            disconnected = true;
            if (!started) finish("Printer disconnected.");
        }

        @Override protected void onConnected(SunmiPrinterService printer) {
            if (done || started) return;
            started = true;
            main.removeCallbacks(timeout);
            new Thread(() -> {
                try {
                    checkState(printer.updatePrinterState());
                    int dots = 384;
                    try {
                        if (printer.getPrinterPaper() == 2) dots = 576;
                    } catch (Exception ignored) { /* Older 58 mm firmware */ }
                    render(printer, dots);
                    send(cb -> printer.lineWrap(3, cb));
                    main.post(() -> finish(null));
                } catch (Exception e) {
                    String message = e instanceof IOException ? e.getMessage() : "Printer unavailable.";
                    main.post(() -> finish(message + " Check the paper before retrying."));
                }
            }, "RetailPro-print").start();
        }

        // Wait for each command to be accepted before sending the next strip.
        interface Command { void run(InnerResultCallback cb) throws Exception; }
        void send(Command command) throws Exception {
            if (disconnected) throw new IOException("Printer disconnected.");
            CountDownLatch completed = new CountDownLatch(1);
            AtomicBoolean accepted = new AtomicBoolean();
            command.run(new InnerResultCallback() {
                @Override public void onRunResult(boolean ok) {
                    accepted.set(ok);
                    completed.countDown();
                }
                @Override public void onRaiseException(int code, String msg) { completed.countDown(); }
                @Override public void onReturnString(String text) {}
                @Override public void onPrintResult(int code, String msg) {}
            });
            if (!completed.await(12, TimeUnit.SECONDS)) throw new IOException("Printer timed out.");
            if (!accepted.get()) throw new IOException("Printer rejected the job.");
        }

        // Render in bounded strips so long receipts stay below Binder's transaction limit.
        void render(SunmiPrinterService printer, int dots) throws Exception {
            File file = File.createTempFile("thermal", ".pdf", app.getCacheDir());
            try {
                try (FileOutputStream out = new FileOutputStream(file)) { out.write(pdf); }
                try (ParcelFileDescriptor fd = ParcelFileDescriptor.open(file, ParcelFileDescriptor.MODE_READ_ONLY);
                     PdfRenderer renderer = new PdfRenderer(fd)) {
                    file.delete();
                    if (renderer.getPageCount() == 0) throw new IOException("Empty document.");
                    for (int i = 0; i < renderer.getPageCount(); i++) {
                        try (PdfRenderer.Page page = renderer.openPage(i)) {
                            float scale = (float) dots / page.getWidth();
                            int height = (int) Math.ceil(page.getHeight() * scale);
                            for (int y = 0; y < height; y += 192) {
                                Bitmap strip = Bitmap.createBitmap(dots, Math.min(192, height - y), Bitmap.Config.ARGB_8888);
                                try {
                                    strip.eraseColor(Color.WHITE);
                                    Matrix matrix = new Matrix();
                                    matrix.setScale(scale, scale);
                                    matrix.postTranslate(0, -y);
                                    page.render(strip, null, matrix, PdfRenderer.Page.RENDER_MODE_FOR_PRINT);
                                    send(cb -> printer.printBitmap(strip, cb));
                                } finally { strip.recycle(); }
                            }
                        }
                    }
                }
            } finally { file.delete(); }
        }
    }

    static void checkState(int state) throws IOException {
        switch (state) {
            case 1: return;
            case 4: throw new IOException("Out of paper. Load a new roll.");
            case 5: throw new IOException("Printer is too hot. Let it cool.");
            case 6: throw new IOException("Close the printer cover.");
            case 7: throw new IOException("Printer cutter is jammed.");
            default: throw new IOException("Printer is not ready (status " + state + ").");
        }
    }
}
