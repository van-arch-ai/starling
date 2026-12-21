using System;
using System.IO;
using System.Windows.Forms;
using System.Drawing;
using System.Diagnostics;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

sealed partial class Starling : Form {
    readonly TabControl tabs = new TabControl();
    readonly Uri origin;
    readonly bool verify;
    readonly ToolStrip tools = new ToolStrip();
    readonly ToolStripLabel label = new ToolStripLabel();
    readonly string dir = AppDomain.CurrentDomain.BaseDirectory;
    CoreWebView2Environment engine;
    int result=1;
    Starling(Uri server, bool verifyMode) {
        origin = server;
        verify = verifyMode;
        Text="合聚变 · starling";
        Width=1400; Height=935; MinimumSize=new Size(780,560);
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition=FormStartPosition.CenterScreen;
        BackColor=Color.White;
        Font=new Font("Microsoft YaHei UI",9f);
        KeyPreview=true;
        tabs.Dock=DockStyle.Fill;
        tabs.Padding=new Point(16,6);
        tabs.MouseDown+=(s,e)=>{ if(e.Button==MouseButtons.Middle) for(int i=0;i<tabs.TabCount;i++)if(tabs.GetTabRect(i).Contains(e.Location)){Drop(tabs.TabPages[i]);break;} };
        tools.GripStyle=ToolStripGripStyle.Hidden;
        tools.Font=Font;tools.Padding=new Padding(6,4,8,4);tools.BackColor=Color.White;
        Add("＋ 新标签",()=>Open("#issues"));
        Add("后退",()=>{if(Current!=null&&Current.CanGoBack)Current.GoBack();});
        Add("前进",()=>{if(Current!=null&&Current.CanGoForward)Current.GoForward();});
        Add("刷新",()=>{if(Current!=null)Current.Reload();});
        Add("关闭标签",()=>Drop(tabs.SelectedTab));
        Add("新对话",()=>Open("#chat"));
        Add("知识库",()=>Open("#kb"));
        Add("文档",()=>Open("#docs"));
        InitTools();
        label.Text=origin.Authority;label.Alignment=ToolStripItemAlignment.Right;
        tools.Items.Add(label);
        Controls.Add(tabs);Controls.Add(tools);
        if(verify){ShowInTaskbar=false;Opacity=0; var timeout=new Timer{Interval=27000};timeout.Tick+=(s,e)=>{timeout.Stop();Finish(false,"timeout");};timeout.Start();}
        Shown+=async (s,e)=>{
            try{
                var profile=verify?Path.Combine(Path.GetTempPath(),"starling-client-test-"+Guid.NewGuid().ToString("N")):Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"starling","WebView2");
                engine=await CoreWebView2Environment.CreateAsync(null,profile);
                Open("#issues");
            }catch(Exception err){Finish(false,err.Message);}
        };
    }
    WebView2 Current {get{return tabs.SelectedTab==null?null:tabs.SelectedTab.Controls[0] as WebView2;}}
    void Add(string title,Action action){var b=new ToolStripButton(title);b.Click+=(s,e)=>action();tools.Items.Add(b);}
    void Drop(TabPage page){if(page==null||pins.Contains(page))return;
        if(tabs.TabCount==1){Close();return;}
        var old=((WebView2)page.Controls[0]).Source;
        if(old!=null&&Allowed(old.AbsoluteUri))closedTabs.Push(old);
        tabs.TabPages.Remove(page);page.Dispose();}
    void Finish(bool ok,string message){
        if(verify){result=ok?0:1;File.WriteAllText(Path.Combine(dir,"verify.log"),message);Close();}
        else if(!ok)MessageBox.Show(this,message,"合聚变",MessageBoxButtons.OK,MessageBoxIcon.Warning);
    }
    bool Allowed(string url){
        Uri dest;
        return Uri.TryCreate(url,UriKind.Absolute,out dest)&&dest.GetLeftPart(UriPartial.Authority)==origin.GetLeftPart(UriPartial.Authority);
    }
    void Follow(string url){
        Uri dest;
        if(Allowed(url)){Open(url);return;}
        if(Uri.TryCreate(url,UriKind.Absolute,out dest)&&(dest.Scheme=="https"||dest.Scheme=="http")&&MessageBox.Show(this,"在默认浏览器打开 "+dest.Host+"？","外部链接",MessageBoxButtons.YesNo)==DialogResult.Yes)
            Process.Start(new ProcessStartInfo(dest.AbsoluteUri){UseShellExecute=true});
    }
    async void Open(string url) {
        var view=new WebView2{Dock=DockStyle.Fill};
        var page=new TabPage("合聚变");
        page.Controls.Add(view);tabs.TabPages.Add(page);tabs.SelectedTab=page;
        try{
            await view.EnsureCoreWebView2Async(engine);
            if(view.IsDisposed)return;
            var w=view.CoreWebView2;
            w.Settings.AreHostObjectsAllowed=false;
            w.Settings.IsWebMessageEnabled=false;
            w.Settings.IsPasswordAutosaveEnabled=false;
            w.Settings.IsGeneralAutofillEnabled=false;
            w.NewWindowRequested+=(s,e)=>{e.Handled=true;string target=e.Uri;BeginInvoke(new Action(()=>Follow(target)));};
            w.NavigationStarting+=(s,e)=>{if(!Allowed(e.Uri)){e.Cancel=true;string target=e.Uri;BeginInvoke(new Action(()=>Follow(target)));}};
            w.DocumentTitleChanged+=(s,e)=>{
                page.Text=Caption(page,w.DocumentTitle);
            };
            view.KeyDown+=(s,e)=>{
                if(!e.Control)return;
                if(e.KeyCode==Keys.T){e.Handled=true;bool restore=e.Shift;BeginInvoke(new Action(()=>{if(restore)RestoreTab();else Open("#issues");}));}
                if(e.KeyCode==Keys.W){e.Handled=true;BeginInvoke(new Action(()=>Drop(page)));}
                if(e.KeyCode==Keys.Tab){e.Handled=true;tabs.SelectedIndex=(tabs.SelectedIndex+1)%tabs.TabCount;}
            };
            w.NavigationCompleted+=async(s,e)=>{
                if(!verify||IsDisposed||w.Source.EndsWith("about:blank"))return;
                try{
                    if(!e.IsSuccess){Finish(false,"navigation failed "+e.WebErrorStatus);return;}
                    for(int i=0;i<45;i++){
                        string ready=await w.ExecuteScriptAsync("!!document.querySelector('main header, .gate')");
                        if(ready=="true"){
                            if(page==tabs.TabPages[0]){if(tabs.TabCount==1){PinCurrent();PinCurrent();Open("#docs");}}
                            else Finish(true,"PASS WebView2 "+engine.BrowserVersionString+" tasks + pin + documents");
                            return;
                        }
                        await Task.Delay(180);
                    }
                    Finish(false,"workbench not ready");
                }catch(Exception ex){if(!IsDisposed)Finish(false,ex.Message);}
            };
            w.Navigate(new Uri(origin,url).AbsoluteUri);
        }catch(Exception ex){if(!view.IsDisposed)Finish(false,ex.Message);}
    }
    [STAThread]
    public static int Main(string[] args){
        Application.EnableVisualStyles();Application.SetCompatibleTextRenderingDefault(false);
        Uri server;
        if(!Uri.TryCreate(args.Length==0?"http://127.0.0.1:4387/":args[0],UriKind.Absolute,out server)||!(server.Scheme=="https"||server.Scheme=="http"&&server.IsLoopback))return 2;
        bool checking=args.Length>1&&args[1]=="--verify";
        if(checking&&(!server.IsLoopback||server.Port==4387))return 2;
        var app=new Starling(server,checking);
        Application.Run(app);
        return app.verify?app.result:0;
    }
}
