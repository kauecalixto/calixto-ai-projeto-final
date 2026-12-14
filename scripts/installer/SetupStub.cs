// Calixto AI — executável nativo do instalador (compilado com o csc.exe que já vem no Windows; roda sem nada instalado).
//
// Papéis (o mesmo programa, escolhido pelos argumentos / pelo nome do arquivo):
//   Setup.exe (com o payload anexado)  prepara o instalador: confere o SHA-256 do payload, extrai numa pasta temporária mostrando
//                                       uma tela de progresso e abre o assistente gráfico (Calixto.exe --installer). Ao fim, apaga o temporário.
//   --close-app <pasta> [--force]       fecha com educação o Calixto que roda DESSA pasta (o assistente usa antes de atualizar)
//   --register <pasta> <versão> <KB>    registra o app em "Aplicativos e recursos" (desinstalação pelo Windows)
//   Uninstall.exe / --uninstall         desinstala (tela própria; mantém os dados do usuário, a menos que ele peça o contrário)
//
// Formato do Setup.exe:  [este programa][payload.zip][sha256 do zip: 32 bytes][tamanho do zip: 8 bytes][CALIXTOSETUP1\0\0\0]
// Sem dependência além do .NET Framework 4.x do próprio Windows. Linguagem: C# 5 (o csc do Windows).

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Instalador do Calixto AI")]
[assembly: AssemblyProduct("Calixto AI")]
[assembly: AssemblyCompany("Calixto AI")]
[assembly: AssemblyCopyright("Calixto AI")]
[assembly: AssemblyVersion("@FILEVERSION@")]
[assembly: AssemblyFileVersion("@FILEVERSION@")]
[assembly: AssemblyInformationalVersion("@PRODUCTVERSION@")]

namespace CalixtoSetup
{
    // Idioma do instalador: pelo idioma de exibição do WINDOWS (nunca pelo que está configurado dentro do Calixto AI). As traduções são
    // arquivos locais (scripts/installer/locales/<código>.lang) embutidos no .exe como recursos "lang.<código>": nada de internet, e
    // acrescentar um idioma é só colocar um arquivo novo na pasta. Pedido explícito: /LANG=xx ou CALIXTO_SETUP_LANG (suporte e testes).
    internal static class Loc
    {
        private static Dictionary<string, string> cur = new Dictionary<string, string>();
        private static Dictionary<string, string> baseEn = new Dictionary<string, string>();
        internal static string Code = "en";

        private static List<string> Available()
        {
            List<string> l = new List<string>();
            foreach (string n in Assembly.GetExecutingAssembly().GetManifestResourceNames())
                if (n.StartsWith("lang.", StringComparison.OrdinalIgnoreCase)) l.Add(n.Substring(5));
            return l;
        }

        /// <summary>Etiqueta BCP 47 do Windows ("pt-BR", "zh-Hans-CN"...) para um idioma disponível, ou null. Chinês tradicional não usa o simplificado.</summary>
        internal static string Match(string tag, List<string> have)
        {
            if (string.IsNullOrEmpty(tag)) return null;
            string lower = tag.Trim().Replace('_', '-').ToLowerInvariant();
            if (lower.Length == 0) return null;
            Dictionary<string, string> map = new Dictionary<string, string>();
            foreach (string h in have) map[h.ToLowerInvariant()] = h;
            string primary = lower.Split('-')[0];
            string v;
            if (primary == "zh")
            {
                bool traditional = System.Text.RegularExpressions.Regex.IsMatch(lower, "(^|-)(hant|tw|hk|mo)(-|$)");
                if (traditional) return map.TryGetValue("zh-hant", out v) ? v : null;
                if (map.TryGetValue("zh-hans", out v)) return v;
                return map.TryGetValue("zh", out v) ? v : null;
            }
            if (map.TryGetValue(lower, out v)) return v;
            return map.TryGetValue(primary, out v) ? v : null;
        }

        internal static void Init(string[] args)
        {
            List<string> have = Available();
            string explicitTag = "";
            foreach (string a in args) if (a.StartsWith("/LANG=", StringComparison.OrdinalIgnoreCase)) explicitTag = a.Substring(6);
            if (explicitTag.Length == 0) explicitTag = Environment.GetEnvironmentVariable("CALIXTO_SETUP_LANG") ?? "";
            string pick = Match(explicitTag, have);
            // idioma de exibição do Windows; CALIXTO_SETUP_UICULTURE o simula nos testes
            string sys = Environment.GetEnvironmentVariable("CALIXTO_SETUP_UICULTURE");
            if (string.IsNullOrEmpty(sys)) sys = System.Globalization.CultureInfo.CurrentUICulture.Name;
            if (pick == null) pick = Match(sys, have);
            if (pick == null) pick = have.Contains("en") ? "en" : (have.Count > 0 ? have[0] : "en");
            Code = pick;
            baseEn = Read("en");
            cur = pick == "en" ? baseEn : Read(pick);
        }

        private static Dictionary<string, string> Read(string code)
        {
            Dictionary<string, string> d = new Dictionary<string, string>();
            using (Stream s = Assembly.GetExecutingAssembly().GetManifestResourceStream("lang." + code))
            {
                if (s == null) return d;
                using (StreamReader r = new StreamReader(s, new UTF8Encoding(false)))
                {
                    string line;
                    while ((line = r.ReadLine()) != null)
                    {
                        if (line.Length == 0 || line[0] == '#') continue;
                        int i = line.IndexOf('=');
                        if (i <= 0) continue;
                        d[line.Substring(0, i).Trim()] = line.Substring(i + 1).Replace("\\n", "\n");
                    }
                }
            }
            return d;
        }

        internal static string T(string key, params object[] a)
        {
            string v;
            if (!cur.TryGetValue(key, out v) && !baseEn.TryGetValue(key, out v)) v = key;
            for (int i = 0; i < a.Length; i++) v = v.Replace("{" + i + "}", Convert.ToString(a[i]));
            return v;
        }
    }

    internal static class Program
    {
        // a sub-chave pode ser trocada por CALIXTO_REG_SUBKEY (testes não mexem na entrada real do Windows)
        internal static string RegKey
        {
            get
            {
                string sub = Environment.GetEnvironmentVariable("CALIXTO_REG_SUBKEY");
                return @"Software\Microsoft\Windows\CurrentVersion\Uninstall\" + (string.IsNullOrEmpty(sub) ? "CalixtoAI" : sub);
            }
        }
        internal static readonly byte[] Magic = Encoding.ASCII.GetBytes("CALIXTOSETUP1\0\0\0");
        internal static string LogFile;

        [STAThread]
        private static int Main(string[] args)
        {
            try
            {
                InitLog();
                Loc.Init(args);
                string self = Process.GetCurrentProcess().MainModule.FileName;
                string name = Path.GetFileNameWithoutExtension(self);
                if (HasArg(args, "--print-lang")) { PrintUtf8(Loc.Code); return 0; }
                if (HasArg(args, "--print-string")) { PrintUtf8(Loc.T(ArgAfter(args, "--print-string"))); return 0; }
                if (HasArg(args, "--close-app")) return Helpers.CloseApp(ArgAfter(args, "--close-app"), HasArg(args, "--force"));
                if (HasArg(args, "--register")) return Helpers.Register(args);
                if (HasArg(args, "--unregister")) return Helpers.Unregister();
                if (HasArg(args, "--uninstall") || name.Equals("Uninstall", StringComparison.OrdinalIgnoreCase)) return Uninstaller.Run(self, args);
                return Bootstrap.Run(self, args);
            }
            catch (Exception ex)
            {
                Log("ERRO FATAL: " + ex);
                if (!HasArg(args, "/S"))
                    MessageBox.Show(Loc.T("err.fatal", LogFile), "Calixto AI", MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 1;
            }
        }

        /// <summary>Escreve em UTF-8 na saída padrão (verbos de verificação; a página de código do console não importa).</summary>
        private static void PrintUtf8(string text)
        {
            byte[] b = new UTF8Encoding(false).GetBytes(text);
            using (Stream o = Console.OpenStandardOutput()) o.Write(b, 0, b.Length);
        }

        internal static bool HasArg(string[] a, string n) { foreach (string x in a) if (string.Equals(x, n, StringComparison.OrdinalIgnoreCase)) return true; return false; }
        internal static string ArgAfter(string[] a, string n)
        {
            for (int i = 0; i < a.Length - 1; i++) if (string.Equals(a[i], n, StringComparison.OrdinalIgnoreCase)) return a[i + 1];
            return "";
        }

        private static void InitLog()
        {
            string env = Environment.GetEnvironmentVariable("CALIXTO_SETUP_LOG");
            if (!string.IsNullOrEmpty(env)) { LogFile = env; return; }
            // LOCALAPPDATA do ambiente primeiro (é o que o assistente usa; permite isolar o log em testes), senão a pasta do Windows
            string local = Environment.GetEnvironmentVariable("LOCALAPPDATA");
            if (string.IsNullOrEmpty(local)) local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            string dir = Path.Combine(local, "Calixto AI", "installer-logs");
            try { Directory.CreateDirectory(dir); } catch { }
            LogFile = Path.Combine(dir, "installer-" + DateTime.Now.ToString("yyyyMMdd-HHmmss") + ".log");
            // guarda só os 10 registros mais recentes (sem acumular arquivos)
            try
            {
                string[] old = Directory.GetFiles(dir, "installer-*.log");
                Array.Sort(old);
                for (int i = 0; i < old.Length - 9; i++) { try { File.Delete(old[i]); } catch { } }
            }
            catch { }
        }

        internal static void Log(string m)
        {
            try { File.AppendAllText(LogFile, DateTime.Now.ToString("HH:mm:ss.fff") + " [stub] " + m + Environment.NewLine, Encoding.UTF8); } catch { }
        }
    }

    // ----------------------------------------------------------------------------------------------------------------
    // Janela de dica/progresso: escura, sem borda, com a marca do Calixto. Usada no preparo do instalador e na desinstalação.
    // ----------------------------------------------------------------------------------------------------------------
    internal class ProgressForm : Form
    {
        private readonly Label title = new Label();
        private readonly Label sub = new Label();
        private int percent;
        private string text = "";
        [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);

        public ProgressForm(string heading)
        {
            FormBorderStyle = FormBorderStyle.None;
            StartPosition = FormStartPosition.CenterScreen;
            ClientSize = new Size(480, 200);
            BackColor = Color.FromArgb(14, 16, 24);
            ShowInTaskbar = true;
            Text = "Calixto AI";
            DoubleBuffered = true;
            try { Icon = Icon.ExtractAssociatedIcon(Process.GetCurrentProcess().MainModule.FileName); } catch { }
            title.Text = heading; title.ForeColor = Color.FromArgb(232, 236, 244);
            title.Font = new Font("Segoe UI Semibold", 15f); title.AutoSize = false; title.TextAlign = ContentAlignment.MiddleCenter;
            title.SetBounds(20, 52, 440, 34); Controls.Add(title);
            sub.ForeColor = Color.FromArgb(142, 150, 168); sub.Font = new Font("Segoe UI", 9.5f); sub.AutoSize = false;
            sub.TextAlign = ContentAlignment.MiddleCenter; sub.SetBounds(20, 90, 440, 22); Controls.Add(sub);
            Paint += delegate(object s, PaintEventArgs e) { DrawChrome(e.Graphics); };
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            int on = 1;
            try { DwmSetWindowAttribute(Handle, 20, ref on, 4); } catch { }
        }

        public void SetProgress(int pct, string status)
        {
            if (InvokeRequired) { try { BeginInvoke(new Action<int, string>(SetProgress), pct, status); } catch { } return; }
            percent = Math.Max(0, Math.Min(100, pct)); text = status; sub.Text = status; Invalidate();
        }

        private void DrawChrome(Graphics g)
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            using (Pen p = new Pen(Color.FromArgb(48, 255, 255, 255))) g.DrawRectangle(p, 0, 0, Width - 1, Height - 1);
            // marca: quadrado azul-violeta com o "C" em vidro e a estrela dourada (a mesma do ícone do app)
            Rectangle mark = new Rectangle(228, 10, 24, 24);
            using (GraphicsPath gp = Round(mark, 7))
            using (LinearGradientBrush lb = new LinearGradientBrush(mark, Color.FromArgb(91, 134, 255), Color.FromArgb(122, 63, 224), 45f)) g.FillPath(lb, gp);
            using (Pen c = new Pen(Color.FromArgb(240, 248, 255), 3f)) { c.StartCap = LineCap.Round; c.EndCap = LineCap.Round; g.DrawArc(c, 234, 16, 12, 12, 40, 280); }
            // barra de progresso: um fio com a estrela dourada na ponta
            int x0 = 40, x1 = 440, y = 150;
            using (Pen back = new Pen(Color.FromArgb(40, 255, 255, 255), 3f) { StartCap = LineCap.Round, EndCap = LineCap.Round }) g.DrawLine(back, x0, y, x1, y);
            int xe = x0 + (int)((x1 - x0) * (percent / 100.0));
            if (xe > x0)
            {
                using (LinearGradientBrush wire = new LinearGradientBrush(new Point(x0, y), new Point(Math.Max(x0 + 2, xe), y), Color.FromArgb(56, 189, 248), Color.FromArgb(168, 85, 247)))
                using (Pen fill = new Pen(wire, 3f) { StartCap = LineCap.Round, EndCap = LineCap.Round }) g.DrawLine(fill, x0, y, xe, y);
            }
            using (Brush gold = new SolidBrush(Color.FromArgb(253, 224, 138))) g.FillPolygon(gold, StarPoints(xe, y, 8f, 2.4f));
        }

        private static PointF[] StarPoints(float cx, float cy, float outer, float inner)
        {
            PointF[] pts = new PointF[8];
            for (int i = 0; i < 8; i++)
            {
                double a = Math.PI / 4 * i - Math.PI / 2; float r = (i % 2 == 0) ? outer : inner;
                pts[i] = new PointF(cx + (float)(Math.Cos(a) * r), cy + (float)(Math.Sin(a) * r));
            }
            return pts;
        }

        private static GraphicsPath Round(Rectangle r, int radius)
        {
            GraphicsPath p = new GraphicsPath(); int d = radius * 2;
            p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
            p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90); p.AddArc(r.X, r.Bottom - d, d, d, 90, 90); p.CloseFigure(); return p;
        }

        // arrastar a janela sem barra de título
        [DllImport("user32.dll")] private static extern bool ReleaseCapture();
        [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr h, int m, int w, int l);
        protected override void OnMouseDown(MouseEventArgs e) { base.OnMouseDown(e); if (e.Button == MouseButtons.Left) { ReleaseCapture(); SendMessage(Handle, 0xA1, 2, 0); } }
    }

    // ----------------------------------------------------------------------------------------------------------------
    // Leitura do payload anexado ao Setup.exe (stream somente leitura sobre um trecho do arquivo)
    // ----------------------------------------------------------------------------------------------------------------
    internal class SubStream : Stream
    {
        private readonly Stream inner; private readonly long start, length; private long pos;
        public SubStream(Stream s, long start, long length) { inner = s; this.start = start; this.length = length; }
        public override bool CanRead { get { return true; } }
        public override bool CanSeek { get { return true; } }
        public override bool CanWrite { get { return false; } }
        public override long Length { get { return length; } }
        public override long Position { get { return pos; } set { pos = value; } }
        public override void Flush() { }
        public override int Read(byte[] buffer, int offset, int count)
        {
            long left = length - pos; if (left <= 0) return 0;
            if (count > left) count = (int)left;
            inner.Position = start + pos; int n = inner.Read(buffer, offset, count); pos += n; return n;
        }
        public override long Seek(long offset, SeekOrigin origin)
        {
            if (origin == SeekOrigin.Begin) pos = offset; else if (origin == SeekOrigin.Current) pos += offset; else pos = length + offset;
            return pos;
        }
        public override void SetLength(long value) { throw new NotSupportedException(); }
        public override void Write(byte[] buffer, int offset, int count) { throw new NotSupportedException(); }
    }

    // ----------------------------------------------------------------------------------------------------------------
    // Preparo: verifica, extrai e chama o assistente
    // ----------------------------------------------------------------------------------------------------------------
    internal static class Bootstrap
    {
        private const int ExitDamaged = 20; // instalador danificado (soma de verificação não confere / arquivo incompleto)
        private const int ExitExtract = 21; // falha ao preparar os arquivos (disco cheio, sem permissão na pasta temporária...)

        public static int Run(string self, string[] args)
        {
            bool silent = Program.HasArg(args, "/S");
            if (silent)
            {
                return Work(self, args, null);
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            ProgressForm form = new ProgressForm("Calixto AI");
            form.SetProgress(0, Loc.T("splash.preparing"));
            int code = 1;
            Thread worker = new Thread(delegate ()
            {
                try { code = Work(self, args, form); }
                catch (Exception ex) { Program.Log("falha no preparo: " + ex); code = 1; }
                try { form.BeginInvoke(new Action(form.Close)); } catch { }
            });
            worker.IsBackground = false;
            worker.Start();
            Application.Run(form);
            worker.Join();
            return code;
        }

        private static void Fail(ProgressForm form, string friendly, string technical)
        {
            Program.Log("FALHA: " + technical);
            if (form != null)
                MessageBox.Show(friendly + "\n\n" + Loc.T("err.support") + "\n" + Program.LogFile, "Calixto AI", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }

        private static int Work(string self, string[] args, ProgressForm form)
        {
            string temp = Path.Combine(Path.GetTempPath(), "CalixtoSetup-" + Guid.NewGuid().ToString("N").Substring(0, 8));
            try
            {
                long payloadLen; byte[] expected;
                long total;
                using (FileStream fs = new FileStream(self, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                {
                    long footer = Program.Magic.Length + 8 + 32;
                    total = fs.Length;
                    if (total < footer) { Fail(form, Loc.T("err.incomplete"), "arquivo menor que o rodapé"); return ExitDamaged; }
                    byte[] foot = new byte[footer]; fs.Position = total - footer; fs.Read(foot, 0, foot.Length);
                    for (int i = 0; i < Program.Magic.Length; i++)
                        if (foot[32 + 8 + i] != Program.Magic[i]) { Fail(form, Loc.T("err.incomplete"), "marca do rodapé ausente"); return ExitDamaged; }
                    expected = new byte[32]; Array.Copy(foot, 0, expected, 0, 32);
                    payloadLen = BitConverter.ToInt64(foot, 32);
                    long start = total - footer - payloadLen;
                    if (payloadLen <= 0 || start <= 0) { Fail(form, Loc.T("err.incomplete"), "tamanho do payload inválido"); return ExitDamaged; }

                    // 1) integridade: o SHA-256 do payload precisa ser o gravado na hora do empacotamento
                    if (form != null) form.SetProgress(0, Loc.T("splash.verifying"));
                    using (SubStream ss = new SubStream(fs, start, payloadLen))
                    using (SHA256 sha = SHA256.Create())
                    {
                        byte[] buf = new byte[1 << 20]; long done = 0; int n;
                        while ((n = ss.Read(buf, 0, buf.Length)) > 0)
                        {
                            sha.TransformBlock(buf, 0, n, null, 0); done += n;
                            if (form != null) form.SetProgress((int)(done * 25 / payloadLen), Loc.T("splash.verifying"));
                        }
                        sha.TransformFinalBlock(buf, 0, 0);
                        byte[] got = sha.Hash;
                        for (int i = 0; i < 32; i++)
                            if (got[i] != expected[i]) { Fail(form, Loc.T("err.corrupt"), "SHA-256 do payload não confere"); return ExitDamaged; }
                    }
                    Program.Log("payload verificado: " + payloadLen + " bytes");

                    // 2) extração para uma pasta temporária
                    try { Directory.CreateDirectory(temp); }
                    catch (Exception ex) { Fail(form, Loc.T("err.extract"), "temp: " + ex.Message); return ExitExtract; }
                    using (SubStream ss = new SubStream(fs, start, payloadLen))
                    using (ZipArchive zip = new ZipArchive(ss, ZipArchiveMode.Read))
                    {
                        long all = 0; foreach (ZipArchiveEntry en in zip.Entries) all += en.Length;
                        long done = 0; string root = Path.GetFullPath(temp) + Path.DirectorySeparatorChar;
                        foreach (ZipArchiveEntry en in zip.Entries)
                        {
                            string dest = Path.GetFullPath(Path.Combine(temp, en.FullName.Replace('/', Path.DirectorySeparatorChar)));
                            if (!dest.StartsWith(root, StringComparison.OrdinalIgnoreCase)) { Fail(form, Loc.T("err.invalidFile"), "caminho fora da pasta: " + en.FullName); return ExitDamaged; }
                            if (en.FullName.EndsWith("/")) { Directory.CreateDirectory(dest); continue; }
                            Directory.CreateDirectory(Path.GetDirectoryName(dest));
                            try
                            {
                                using (Stream src = en.Open())
                                using (FileStream dst = new FileStream(dest, FileMode.Create, FileAccess.Write))
                                {
                                    byte[] b = new byte[1 << 18]; int r;
                                    while ((r = src.Read(b, 0, b.Length)) > 0) { dst.Write(b, 0, r); done += r; }
                                }
                            }
                            catch (IOException ex) { Fail(form, Loc.T("err.extract"), "extração: " + ex.Message); return ExitExtract; }
                            if (form != null) form.SetProgress(25 + (int)(done * 70 / Math.Max(1, all)), Loc.T("splash.preparing"));
                        }
                    }
                }

                // 3) assistente gráfico (o próprio Calixto.exe do payload, em modo instalador)
                string exe = Path.Combine(temp, "Calixto.exe");
                if (!File.Exists(exe)) { Fail(form, Loc.T("err.incomplete"), "Calixto.exe ausente no payload"); return ExitDamaged; }
                if (form != null) form.SetProgress(98, Loc.T("splash.opening"));
                ProcessStartInfo psi = new ProcessStartInfo(exe);
                StringBuilder a = new StringBuilder("--installer --payload \"" + temp + "\" --stub \"" + self + "\" --lang " + Loc.Code);
                foreach (string x in args) a.Append(" \"").Append(x.Replace("\"", "")).Append("\"");
                psi.Arguments = a.ToString(); psi.UseShellExecute = false; psi.WorkingDirectory = temp;
                psi.EnvironmentVariables["CALIXTO_SETUP_LOG"] = Program.LogFile;
                psi.EnvironmentVariables["CALIXTO_SETUP_STUB"] = self;
                psi.EnvironmentVariables.Remove("ELECTRON_RUN_AS_NODE");
                Process wizard = Process.Start(psi);
                // a tela de preparo some quando o assistente avisa que desenhou a primeira tela (ou depois de um tempo máximo)
                DateTime until = DateTime.UtcNow.AddSeconds(30);
                string ready = Path.Combine(temp, ".wizard-ready");
                while (!wizard.HasExited && !File.Exists(ready) && DateTime.UtcNow < until) Thread.Sleep(100);
                if (form != null) { try { form.BeginInvoke(new Action(form.Hide)); } catch { } }
                wizard.WaitForExit();
                Program.Log("assistente terminou com código " + wizard.ExitCode);
                return wizard.ExitCode;
            }
            finally
            {
                // não deixa arquivos temporários para trás
                for (int i = 0; i < 20; i++)
                {
                    try { if (Directory.Exists(temp)) Directory.Delete(temp, true); break; }
                    catch { Thread.Sleep(300); }
                }
                if (Directory.Exists(temp)) Program.Log("aviso: a pasta temporária não pôde ser removida: " + temp);
            }
        }
    }

    // ----------------------------------------------------------------------------------------------------------------
    // Ajudantes nativos chamados pelo assistente
    // ----------------------------------------------------------------------------------------------------------------
    internal static class Helpers
    {
        private static bool Under(string path, string dir)
        {
            try
            {
                string d = Path.GetFullPath(dir).TrimEnd('\\') + "\\";
                return Path.GetFullPath(path).StartsWith(d, StringComparison.OrdinalIgnoreCase);
            }
            catch { return false; }
        }

        /// <summary>Fecha o Calixto que roda de <paramref name="dir"/>. 0 = nada mais rodando; 1 = ainda há processos.</summary>
        public static int CloseApp(string dir, bool force)
        {
            if (string.IsNullOrEmpty(dir)) return 2;
            List<Process> mine = new List<Process>();
            foreach (Process p in Process.GetProcessesByName("Calixto"))
            {
                try { if (Under(p.MainModule.FileName, dir)) mine.Add(p); } catch { }
            }
            Program.Log("close-app: " + mine.Count + " processo(s) em " + dir + (force ? " (forçado)" : ""));
            foreach (Process p in mine)
            {
                try { if (force) p.Kill(); else p.CloseMainWindow(); } catch { }
            }
            int waitMs = force ? 8000 : 25000;
            int envMs; if (int.TryParse(Environment.GetEnvironmentVariable("CALIXTO_CLOSE_WAIT_MS"), out envMs) && envMs > 0) waitMs = envMs; // testes
            DateTime until = DateTime.UtcNow.AddMilliseconds(waitMs);
            while (DateTime.UtcNow < until)
            {
                bool any = false;
                foreach (Process p in mine) { try { if (!p.HasExited) any = true; } catch { } }
                if (!any) return 0;
                Thread.Sleep(200);
            }
            return 1;
        }

        public static int Register(string[] args)
        {
            // --register <pasta> <versão> <tamanho em KB>
            int i = Array.FindIndex(args, delegate (string s) { return string.Equals(s, "--register", StringComparison.OrdinalIgnoreCase); });
            if (i < 0 || args.Length < i + 4) return 2;
            string dir = args[i + 1]; string version = args[i + 2]; int kb; int.TryParse(args[i + 3], out kb);
            string uninstall = Path.Combine(dir, "Uninstall.exe");
            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(Program.RegKey))
            {
                k.SetValue("DisplayName", "Calixto AI");
                k.SetValue("DisplayVersion", version);
                k.SetValue("Publisher", "Calixto AI");
                k.SetValue("InstallLocation", dir);
                k.SetValue("DisplayIcon", Path.Combine(dir, "Calixto.exe"));
                k.SetValue("UninstallString", "\"" + uninstall + "\"");
                k.SetValue("QuietUninstallString", "\"" + uninstall + "\" /S");
                k.SetValue("InstallDate", DateTime.Now.ToString("yyyyMMdd"));
                k.SetValue("EstimatedSize", kb, RegistryValueKind.DWord);
                k.SetValue("NoModify", 1, RegistryValueKind.DWord);
                k.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
            Program.Log("registrado em Aplicativos e recursos: " + dir + " " + version);
            return 0;
        }

        public static int Unregister()
        {
            try { Registry.CurrentUser.DeleteSubKeyTree(Program.RegKey, false); } catch { }
            return 0;
        }
    }

    // ----------------------------------------------------------------------------------------------------------------
    // Desinstalação
    // ----------------------------------------------------------------------------------------------------------------
    internal static class Uninstaller
    {
        public static int Run(string self, string[] args)
        {
            bool silent = Program.HasArg(args, "/S");
            bool fromTemp = Program.HasArg(args, "--from-temp");
            string dir = Program.ArgAfter(args, "--dir");
            if (string.IsNullOrEmpty(dir))
            {
                using (RegistryKey k = Registry.CurrentUser.OpenSubKey(Program.RegKey))
                    dir = k == null ? Path.GetDirectoryName(self) : (string)k.GetValue("InstallLocation", Path.GetDirectoryName(self));
            }
            // roda de uma cópia em %TEMP% para poder apagar a própria pasta de instalação (onde este arquivo mora)
            if (!fromTemp)
            {
                string tmp = Path.Combine(Path.GetTempPath(), "CalixtoUninstall-" + Guid.NewGuid().ToString("N").Substring(0, 8));
                Directory.CreateDirectory(tmp);
                string copy = Path.Combine(tmp, "Uninstall.exe");
                File.Copy(self, copy, true);
                string resultFile = Path.Combine(tmp, "result.txt");
                StringBuilder a = new StringBuilder("--uninstall --from-temp --dir \"" + dir + "\" --parent-pid " + Process.GetCurrentProcess().Id + " --result-file \"" + resultFile + "\"");
                foreach (string x in args) if (x.StartsWith("/") || x == "--keep-data" || x == "--remove-data") a.Append(" ").Append(x);
                ProcessStartInfo psi = new ProcessStartInfo(copy, a.ToString()); psi.UseShellExecute = false;
                Process p = Process.Start(psi);
                if (!silent) return 0; // este arquivo mora na pasta que vai ser apagada: sai já, para não travá-la
                // modo silencioso: espera o resultado (o filho o grava assim que tudo foi removido, menos ESTE arquivo, que ele apaga depois que eu sair)
                while (!p.HasExited && !File.Exists(resultFile)) Thread.Sleep(100);
                for (int i = 0; i < 20 && !File.Exists(resultFile) && p.HasExited; i++) Thread.Sleep(50);
                int code;
                if (File.Exists(resultFile) && int.TryParse(File.ReadAllText(resultFile).Trim(), out code)) return code;
                return p.HasExited ? p.ExitCode : 1;
            }
            string result = Program.ArgAfter(args, "--result-file");
            int rc = Do(self, dir, silent, args, Program.ArgAfter(args, "--parent-pid"), result);
            PublishResult(result, rc);
            return rc;
        }

        private static bool published;
        private static void PublishResult(string file, int code)
        {
            if (published || string.IsNullOrEmpty(file)) return;
            published = true;
            try { File.WriteAllText(file, code.ToString()); } catch { }
        }

        private static bool Alive(string pidText)
        {
            int pid; if (!int.TryParse(pidText, out pid)) return false;
            try { Process p = Process.GetProcessById(pid); return !p.HasExited; } catch { return false; }
        }

        /// <summary>Apaga a pasta; se um arquivo (o do processo pai) precisa ficar por enquanto, apaga todo o resto.</summary>
        private static bool DeleteTree(string dir, string keepFile, out string last)
        {
            last = "";
            for (int i = 0; i < 15; i++)
            {
                try
                {
                    if (keepFile == null) { if (Directory.Exists(dir)) Directory.Delete(dir, true); return true; }
                    foreach (string f in Directory.GetFiles(dir, "*", SearchOption.AllDirectories))
                        if (!string.Equals(Path.GetFullPath(f), Path.GetFullPath(keepFile), StringComparison.OrdinalIgnoreCase)) File.Delete(f);
                    string[] subs = Directory.GetDirectories(dir, "*", SearchOption.AllDirectories);
                    Array.Sort(subs, delegate (string x, string y) { return y.Length.CompareTo(x.Length); }); // do mais fundo para o mais raso
                    foreach (string s in subs) { try { Directory.Delete(s, false); } catch { } }
                    return true;
                }
                catch (Exception ex) { last = ex.Message; Thread.Sleep(400); }
            }
            return false;
        }

        private static int Do(string self, string dir, bool silent, string[] args, string parentPid, string resultFile)
        {
            bool removeData = Program.HasArg(args, "--remove-data");
            string appData = Environment.GetEnvironmentVariable("APPDATA") ?? "";
            if (!Directory.Exists(dir) || !File.Exists(Path.Combine(dir, "Calixto.exe")))
            {
                Program.Log("uninstall: nada instalado em " + dir);
                Helpers.Unregister();
                if (!silent) MessageBox.Show(Loc.T("un.notFound"), "Calixto AI", MessageBoxButtons.OK, MessageBoxIcon.Information);
                SelfClean(self);
                return 0;
            }
            if (!silent)
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (UninstallDialog dlg = new UninstallDialog())
                {
                    if (dlg.ShowDialog() != DialogResult.OK) { SelfClean(self); return 3; }
                    removeData = dlg.RemoveData;
                }
            }
            ProgressForm form = null;
            if (!silent)
            {
                form = new ProgressForm(Loc.T("un.progressTitle"));
                form.SetProgress(5, Loc.T("un.closing"));
                form.Show();
            }
            Action<int, string> step = delegate (int p, string t) { if (form != null) { form.SetProgress(p, t); Application.DoEvents(); } };

            if (Helpers.CloseApp(dir, false) != 0)
            {
                step(10, Loc.T("un.closing"));
                if (Helpers.CloseApp(dir, true) != 0)
                {
                    Program.Log("uninstall: o Calixto continua aberto");
                    if (form != null) form.Close();
                    if (!silent) MessageBox.Show(Loc.T("un.stillOpen"), "Calixto AI", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    SelfClean(self);
                    return 4;
                }
            }
            step(30, Loc.T("un.shortcuts"));
            string shortcutRoot = Environment.GetEnvironmentVariable("CALIXTO_SHORTCUT_DIR");
            List<string> links = new List<string>();
            if (!string.IsNullOrEmpty(shortcutRoot))
            {
                links.Add(Path.Combine(shortcutRoot, "Desktop", "Calixto AI.lnk")); links.Add(Path.Combine(shortcutRoot, "StartMenu", "Calixto AI.lnk"));
            }
            else
            {
                links.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Calixto AI.lnk"));
                links.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Calixto AI.lnk"));
            }
            foreach (string l in links) { try { if (File.Exists(l)) File.Delete(l); } catch (Exception ex) { Program.Log("atalho: " + ex.Message); } }

            step(50, Loc.T("un.files"));
            // se quem me chamou (o Uninstall.exe da pasta) ainda está rodando, o arquivo dele não pode ser apagado agora: fica para depois
            string keep = Alive(parentPid) ? Path.Combine(dir, "Uninstall.exe") : null;
            string last;
            bool ok = DeleteTree(dir, keep, out last);
            if (!ok)
            {
                Program.Log("uninstall: arquivos em uso: " + last);
                if (form != null) form.Close();
                if (!silent) MessageBox.Show(Loc.T("un.inUse"), "Calixto AI", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                SelfClean(self);
                return 5;
            }
            if (removeData)
            {
                step(75, Loc.T("un.data"));
                foreach (string d in new string[] { "calixto-ai", "@calixto", "@opencanvas" })
                    try { string p = Path.Combine(appData, d); if (Directory.Exists(p)) Directory.Delete(p, true); } catch (Exception ex) { Program.Log("dados: " + ex.Message); }
            }
            step(92, Loc.T("un.finishing"));
            Helpers.Unregister();
            step(100, Loc.T("un.done"));
            if (form != null) { Thread.Sleep(400); form.Close(); }
            Program.Log("uninstall concluído: " + dir + (removeData ? " (com dados)" : " (dados mantidos)"));
            PublishResult(resultFile, 0); // quem chamou em modo silencioso já pode sair e receber o resultado
            if (keep != null)
            {
                // o pai precisa terminar para soltar o próprio arquivo; depois o resto da pasta vai embora
                DateTime until = DateTime.UtcNow.AddSeconds(20);
                while (Alive(parentPid) && DateTime.UtcNow < until) Thread.Sleep(150);
                string rest; DeleteTree(dir, null, out rest);
                if (Directory.Exists(dir)) Program.Log("aviso: restou " + dir + ": " + rest);
            }
            if (!silent)
                MessageBox.Show(Loc.T(removeData ? "un.doneData" : "un.doneKeep"), "Calixto AI", MessageBoxButtons.OK, MessageBoxIcon.Information);
            SelfClean(self);
            return 0;
        }

        private static void SelfClean(string self)
        {
            // esta cópia mora em %TEMP%: apaga a pasta dela depois que o processo terminar
            try
            {
                string d = Path.GetDirectoryName(self);
                if (d == null || !Path.GetFileName(d).StartsWith("CalixtoUninstall-")) return;
                ProcessStartInfo psi = new ProcessStartInfo("cmd.exe", "/c ping -n 3 127.0.0.1 >nul & rd /s /q \"" + d + "\"");
                psi.CreateNoWindow = true; psi.UseShellExecute = false; psi.WindowStyle = ProcessWindowStyle.Hidden;
                Process.Start(psi);
            }
            catch { }
        }
    }

    internal class UninstallDialog : Form
    {
        private readonly CheckBox data = new CheckBox();
        [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int value, int size);
        public bool RemoveData { get { return data.Checked; } }

        public UninstallDialog()
        {
            Text = Loc.T("un.dlgTitle"); FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen; ClientSize = new Size(520, 270); BackColor = Color.FromArgb(14, 16, 24);
            try { Icon = Icon.ExtractAssociatedIcon(Process.GetCurrentProcess().MainModule.FileName); } catch { }
            Label h = new Label { Text = Loc.T("un.heading"), ForeColor = Color.FromArgb(232, 236, 244), Font = new Font("Segoe UI Semibold", 15f), AutoSize = false };
            h.SetBounds(28, 24, 464, 34); Controls.Add(h);
            Label b = new Label { Text = Loc.T("un.body"), ForeColor = Color.FromArgb(160, 168, 186), Font = new Font("Segoe UI", 10f), AutoSize = false };
            b.SetBounds(28, 68, 464, 64); Controls.Add(b);
            data.Text = Loc.T("un.removeData"); data.ForeColor = Color.FromArgb(250, 180, 140);
            data.Font = new Font("Segoe UI", 9.5f); data.AutoSize = false; data.SetBounds(28, 140, 464, 40); Controls.Add(data);
            Button ok = new Button { Text = Loc.T("un.uninstall"), DialogResult = DialogResult.OK, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(59, 130, 246), ForeColor = Color.White, Font = new Font("Segoe UI Semibold", 10f) };
            ok.FlatAppearance.BorderSize = 0; ok.SetBounds(284, 208, 112, 36); Controls.Add(ok);
            Button no = new Button { Text = Loc.T("un.cancel"), DialogResult = DialogResult.Cancel, FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(34, 38, 52), ForeColor = Color.FromArgb(200, 206, 220), Font = new Font("Segoe UI", 10f) };
            no.FlatAppearance.BorderSize = 0; no.SetBounds(404, 208, 88, 36); Controls.Add(no);
            AcceptButton = no; CancelButton = no; // Enter = cancelar (o padrão seguro)
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            base.OnHandleCreated(e);
            int on = 1;
            try { DwmSetWindowAttribute(Handle, 20, ref on, 4); } catch { }
        }
    }
}
