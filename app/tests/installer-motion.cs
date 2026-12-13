using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;

// Compiled only by installer-motion.ts. No install, browse, or process handlers are attached.
partial class Wizard {
    int CaptureSequence(string folder) {
        var app = new Application();
        window.ShowActivated = false;
        window.ShowInTaskbar = false;
        window.WindowStartupLocation = WindowStartupLocation.Manual;
        window.Left = SystemParameters.VirtualScreenLeft - window.Width - 100;
        window.Loaded += async (sender, args) => {
            try { await Exercise(folder); app.Shutdown(0); }
            catch(Exception ex) {
                File.WriteAllText(Path.Combine(folder, "error.txt"), ex.ToString());
                app.Shutdown(1);
            }
        };
        return app.Run(window);
    }
    static void Check(bool ok, string message) {
        if(!ok) throw new Exception(message);
    }
    async Task Exercise(string folder) {
        var clock = Stopwatch.StartNew();
        Action<string,int> capture = (name,dpi) => {
            window.UpdateLayout();
            var shot = new RenderTargetBitmap((int)window.Width*dpi/96, (int)window.Height*dpi/96,
                dpi, dpi, PixelFormats.Pbgra32);
            shot.Render(window);
            var encoder = new PngBitmapEncoder();
            encoder.Frames.Add(BitmapFrame.Create(shot));
            File.AppendAllText(Path.Combine(folder,"frames.tsv"), String.Format(
                "{0}\t{1}\t{2:F4}\t{3:F4}\t{4}\n", clock.ElapsedMilliseconds, name, progress.ScaleX, notes[3].ScaleY, moving));
            using(var output = File.Create(Path.Combine(folder,name+".png"))) encoder.Save(output);
        };
        capture("welcome",96);
        SetBusy(true);
        Check(!Find<Button>("Primary").IsEnabled && !Find<Button>("Exit").IsEnabled, "Busy controls");
        Find<TextBlock>("Step").Text = "等待 RSNote 正常退出…";
        capture("waiting",96);
        Fail("请检查安装目录权限，并确认 RSNote 已退出后重试。");
        Check(!moving && Find<Button>("Primary").IsEnabled, "Failure controls");
        capture("retry",96);
        SetBusy(true);
        // Exercise both branches without changing the machine's accessibility preferences.
        SetMotion(true);
        ReadPhase("1");
        await Task.Delay(400);
        var first = notes[3].ScaleY;
        capture("stage1",96);
        await Task.Delay(320);
        capture("stage1-beat",96);
        Check(Math.Abs(first - notes[3].ScaleY) > .01 && progress.ScaleX == .25, "Beat or plateau missing");
        ReadPhase("2");
        await Task.Delay(100);
        capture("stage2-transition",96);
        await Task.Delay(300);
        ReadPhase(""); ReadPhase("1"); ReadPhase("4");
        Check(progress.ScaleX == .5 && phase == 2, "Unexpected phase");
        capture("stage2",96);
        capture("stage2-200pct",192);
        ReadPhase("3");
        await Task.Delay(410);
        capture("stage3",96);
        SetMotion(false);
        Check(notes.All(n => !n.HasAnimatedProperties) && progress.ScaleX == .75, "Reduced motion");
        capture("reduced",96);
        Fail("重试");
        SetBusy(true);
        SetMotion(false);
        Check(progress.ScaleX == 0, "Retry reset");
        ReadPhase("2");
        Check(progress.ScaleX == .5 && !progress.HasAnimatedProperties, "Reduced progress");
        SetMotion(true);
        ReadPhase("3");
        await Task.Delay(460);
        Finish();
        await Task.Delay(400);
        Check(!moving && progress.ScaleX == 1 && notes.All(n => n.ScaleY == 1), "Completion");
        capture("complete",96);
        FitWindow(new Rect(0,0,640,360));
        await Task.Delay(100);
        Check(window.ActualHeight <= 361 && window.ActualWidth <= 641, "Small work area");
        capture("compact-200pct",192);
    }
}
