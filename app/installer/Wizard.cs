using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

partial class Wizard {
    Window window;
    string target, installer, status, update = "";
    bool busy, complete;
    T Find<T>(string name) where T : class { return window.FindName(name) as T; }
    static Process[] Running(string directory) {
        string exe = Path.GetFullPath(Path.Combine(directory, "RSNote.exe"));
        return Process.GetProcessesByName("RSNote").Where(p => {
            try { return String.Equals(p.MainModule.FileName, exe, StringComparison.OrdinalIgnoreCase); }
            catch { if (p.HasExited) return false; throw new IOException("无法检查 RSNote 进程，请关闭程序后重试。"); }
        }).ToArray();
    }
    [STAThread] static int Main(string[] args) {
        try {
            if (args.Length == 2 && args[0] == "--check") return Running(args[1]).Length == 0 ? 0 : 32;
            if (args.Length < 3) return 2;
            var w = new Wizard();
            w.installer = args[0]; w.target = args[1];
            w.window = (Window)XamlReader.Load(Assembly.GetExecutingAssembly().GetManifestResourceStream("Setup.xaml"));
            w.FitWindow(SystemParameters.WorkArea);
            w.InitMotion();
            w.Find<TextBlock>("Version").Text = "WINDOWS  /  " + args[2];
            w.Find<TextBlock>("Headline").Text = "把灵感写成音乐";
            w.Find<TextBlock>("Message").Text = "安装 RSNote 编辑器与命令行工具。\n你的工程与草稿会保留。";
            w.Find<TextBlock>("Location").Text = w.target;
            w.Find<Button>("Primary").Content = "开始安装";
            foreach(var arg in args.Skip(3)) {
                if(arg == "/DESKTOP=no") w.Find<CheckBox>("Shortcut").IsChecked = false;
                int pid;
                if(arg.StartsWith("/UPDATE=") && Int32.TryParse(arg.Substring(8), out pid) && pid > 0) w.update = " /UPDATE=" + pid;
            }
#if MOTION_TEST
            return w.CaptureSequence(args[3]);
#else
            w.Find<Button>("Primary").Click += async (s,e) => { if(w.complete) w.window.Close(); else await w.Install(); };
            w.Find<Button>("Secondary").Click += (s,e) => w.window.Close();
            w.Find<Button>("Exit").Click += (s,e) => w.window.Close();
            w.window.Closing += (s,e) => { if(w.busy) e.Cancel = true; };
            w.window.MouseLeftButtonDown += (s,e) => { if(e.OriginalSource is Border || e.OriginalSource is TextBlock) w.window.DragMove(); };
            w.Find<Button>("Browse").Click += (s,e) => {
                using(var dialog = new System.Windows.Forms.FolderBrowserDialog()) {
                    dialog.Description = "选择 RSNote 安装文件夹"; dialog.SelectedPath = w.target;
                    if(dialog.ShowDialog() == System.Windows.Forms.DialogResult.OK) { w.target = dialog.SelectedPath; w.Find<TextBlock>("Location").Text = w.target; }
                }
            };
            if(args.Length >= 5 && args[3] == "--preview") {
                w.window.Show(); w.window.UpdateLayout();
                var shot = new RenderTargetBitmap(744,438,96,96,System.Windows.Media.PixelFormats.Pbgra32);
                shot.Render(w.window); var encoder = new PngBitmapEncoder(); encoder.Frames.Add(BitmapFrame.Create(shot));
                using(var output = File.Create(args[4])) encoder.Save(output);
                w.window.Close(); return 0;
            }
            new Application().Run(w.window); return 0;
#endif
        } catch(Exception ex) { if(args.Length > 0 && args[0] == "--check") return 33; MessageBox.Show(ex.Message, "RSNote 安装"); return 1; }
    }
    async Task Install() {
        try {
            target = Path.GetFullPath(target).TrimEnd('\\');
            if(target.Length < 4 || target.IndexOfAny(new[]{'"',';','\r','\n'}) >= 0) throw new IOException("请选择有效的安装文件夹。");
            var processes = Running(target);
            if(processes.Length > 0) {
                if(MessageBox.Show(window,"RSNote 正在运行。请先保存工程。\n点击确定将请求正常退出；取消可返回安装页面。\n如果编辑器询问是否保存，请在编辑器中完成操作。","保存后继续",MessageBoxButton.OKCancel,MessageBoxImage.Information) != MessageBoxResult.OK) return;
                foreach(var p in processes) if(!p.HasExited && p.MainWindowHandle != IntPtr.Zero) p.CloseMainWindow();
                SetBusy(true); Find<TextBlock>("Step").Text = "等待 RSNote 正常退出…";
                await Task.Run(() => { var until = DateTime.UtcNow.AddSeconds(60); while(Running(target).Length > 0) { if(DateTime.UtcNow >= until) throw new IOException("RSNote 尚未退出。请保存并退出后重试；安装文件未被覆盖。"); System.Threading.Thread.Sleep(250); } });
            }
            SetBusy(true);
            status = Path.Combine(Path.GetTempPath(), "rsnote-setup-" + Process.GetCurrentProcess().Id + ".status");
            var timer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(200) };
            Find<TextBlock>("Step").Text = "正在准备安装…";
            if(File.Exists(status)) File.Delete(status);
            timer.Tick += (s,e) => {
                try { ReadPhase(File.ReadAllText(status).Trim()); }
                catch(IOException) {} // NSIS may still be writing the status file.
                catch(UnauthorizedAccessException) {}
            };
            timer.Start();
            int result;
            try {
                var info = new ProcessStartInfo(installer, "/S" + update + " /DESKTOP=" + (Find<CheckBox>("Shortcut").IsChecked == true ? "yes" : "no") + " /STATUS=" + Process.GetCurrentProcess().Id + " /D=" + target) { UseShellExecute = false, CreateNoWindow = true };
                using(var child = Process.Start(info)) { await Task.Run(() => child.WaitForExit()); result = child.ExitCode; }
            } finally { timer.Stop(); if(File.Exists(status)) File.Delete(status); }
            if(result != 0) throw new IOException("安装未完成（代码 " + result + "）。请检查安装目录权限，并确认 RSNote 已退出后重试。");
            Finish();
        } catch(Exception ex) {
            Fail(ex.Message);
        }
    }
    readonly ScaleTransform progress = new ScaleTransform(0, 1);
    void FitWindow(Rect area) {
        double scale = Math.Min(1, Math.Min(area.Width / window.Width, area.Height / window.Height));
        window.Width *= scale;
        window.Height *= scale;
    }
    ScaleTransform[] notes;
    int phase;
    bool moving;
    void InitMotion() {
        Find<Border>("Bar").RenderTransform = progress;
        notes = Find<StackPanel>("Notes").Children.Cast<Border>().Select(note => {
            var scale = new ScaleTransform();
            note.RenderTransform = scale;
            return scale;
        }).ToArray();
        SystemParameters.StaticPropertyChanged += (s,e) => {
            if(e.PropertyName == "ClientAreaAnimation" || e.PropertyName == "HighContrast")
                window.Dispatcher.InvokeAsync(() => SyncMotion());
        };
    }
    static void Ease(ScaleTransform scale, DependencyProperty axis, double target, bool animate) {
        double from = (double)scale.GetValue(axis);
        scale.SetValue(axis, target);
        scale.BeginAnimation(axis, animate && from != target ? new DoubleAnimation(from, target, TimeSpan.FromMilliseconds(280)) {
            EasingFunction = new QuadraticEase { EasingMode = EasingMode.EaseOut }, FillBehavior = FillBehavior.Stop
        } : null);
    }
    void SyncMotion() {
        bool enabled = SystemParameters.ClientAreaAnimation && !SystemParameters.HighContrast;
        SetMotion(enabled);
    }
    void SetMotion(bool enabled) {
        moving = busy && enabled;
        for(int i = 0; i < notes.Length; i++) {
            if(!moving) {
                Ease(notes[i], ScaleTransform.ScaleYProperty, 1, enabled && complete);
                continue;
            }
            var beat = new DoubleAnimation(1, i % 2 == 0 ? 1.32 : .72, TimeSpan.FromMilliseconds(560 + i % 3 * 85)) {
                BeginTime = TimeSpan.FromMilliseconds(i * 70), AutoReverse = true,
                RepeatBehavior = RepeatBehavior.Forever, EasingFunction = new SineEase()
            };
            notes[i].BeginAnimation(ScaleTransform.ScaleYProperty, beat);
        }
        if(!enabled) progress.BeginAnimation(ScaleTransform.ScaleXProperty, null);
    }
    // NSIS reports phase starts only. The fourth milestone is a successful exit.
    void ReadPhase(string value) {
        if(value != "1" && value != "2" && value != "3") return;
        int next = value[0] - '0';
        if(next <= phase) return;
        phase = next;
        Find<TextBlock>("Step").Text = phase == 1 ? "展开应用与运行环境" :
            phase == 2 ? "写入音色库与命令行工具" : "配置快捷方式与命令";
        Find<TextBlock>("Count").Text = "0" + phase + " / 03";
        Ease(progress, ScaleTransform.ScaleXProperty, phase / 4.0, moving);
    }
    void Finish() {
        complete = true;
        Ease(progress, ScaleTransform.ScaleXProperty, 1, moving);
        SetBusy(false);
        Find<TextBlock>("Headline").Text = "准备好创作了";
        Find<TextBlock>("Message").Text = "从开始菜单打开 RSNote。\n在新终端输入 rsnote doctor 检查命令行。";
        Find<TextBlock>("Step").Text = "安装完成";
        Find<TextBlock>("Count").Text = "";
        Find<Button>("Primary").Content = "完成";
    }
    void Fail(string message) {
        SetBusy(false);
        Find<TextBlock>("Headline").Text = "暂时无法完成安装";
        Find<TextBlock>("Message").Text = message;
        Find<Button>("Primary").Content = "重试安装";
    }
    void SetBusy(bool value) {
        if(busy == value) return;
        busy = value;
        if(value) {
            phase = 0;
            Ease(progress, ScaleTransform.ScaleXProperty, 0, false);
            Find<TextBlock>("Headline").Text = "正在安装 RSNote";
            Find<TextBlock>("Message").Text = "安装期间请保持此窗口打开。\n你的工程与草稿会保留。";
            Find<TextBlock>("Count").Text = "";
        }
        SyncMotion();
        Find<StackPanel>("Options").Visibility = value || complete ? Visibility.Collapsed : Visibility.Visible;
        Find<StackPanel>("Progress").Visibility = value || complete ? Visibility.Visible : Visibility.Collapsed;
        Find<Button>("Secondary").Visibility = value || complete ? Visibility.Collapsed : Visibility.Visible;
        Find<Button>("Primary").Visibility = value ? Visibility.Collapsed : Visibility.Visible;
        Find<Grid>("Destination").Visibility = value ? Visibility.Visible : Visibility.Collapsed;
        foreach(var name in new[]{"Primary","Secondary","Exit"}) Find<Button>(name).IsEnabled = !value;
    }
}
