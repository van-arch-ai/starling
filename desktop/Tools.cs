using System;
using System.Collections.Generic;
using System.Speech.Recognition;
using System.Windows.Forms;
using System.Text;
using System.Linq;
using Microsoft.Web.WebView2.WinForms;

sealed partial class Starling {
    readonly Stack<Uri> closedTabs=new Stack<Uri>();
    readonly HashSet<TabPage> pins=new HashSet<TabPage>();
    SpeechRecognitionEngine speech;
    readonly ToolStripButton dictate=new ToolStripButton("语音输入");
    bool asked;

    void InitTools(){
        Add("固定 / 取消",PinCurrent);
        Add("恢复标签",RestoreTab);
        dictate.Click+=(s,e)=>Dictate();
        tools.Items.Add(dictate);
        FormClosing+=(s,e)=>EndDictation();
        tabs.SelectedIndexChanged+=(s,e)=>EndDictation();
    }
    string Caption(TabPage page,string title){
        var t=title.Split('·')[0].Trim().Replace("&","&&");
        return (pins.Contains(page)?"● ":"")+(t.Length>20?t.Substring(0,20)+"…":t);
    }
    void PinCurrent(){
        var page=tabs.SelectedTab;
        if(page==null||Current.CoreWebView2==null)return;
        if(!pins.Remove(page))pins.Add(page);
        page.Text=Caption(page,Current.CoreWebView2.DocumentTitle);
        tabs.TabPages.Remove(page);
        tabs.TabPages.Insert(pins.Contains(page)?0:tabs.TabPages.Count,page);
        tabs.SelectedTab=page;
    }
    void RestoreTab(){if(closedTabs.Count!=0)Open(closedTabs.Pop().AbsoluteUri);}
    void EndDictation(){
        var old=speech;
        speech=null;
        dictate.Text="语音输入";
        if(old!=null){
            try{old.RecognizeAsyncCancel();}catch(InvalidOperationException){}
            old.Dispose();
        }
    }
    const string target="textarea:not([readonly]):not(:disabled),input[name=title]:not(:disabled)";
    async void InsertWords(WebView2 view,string start,string answer){
        try{
            if(Current!=view||view.IsDisposed||view.CoreWebView2.Source!=start)return;
            if(String.IsNullOrWhiteSpace(answer)){MessageBox.Show(this,"未听清，请重新输入。");return;}
            if(MessageBox.Show(this,answer,"插入以下文字？",MessageBoxButtons.OKCancel)!=DialogResult.OK)return;
            string data=Convert.ToBase64String(Encoding.UTF8.GetBytes(answer));
            string script="(()=>{const a=document.activeElement;if(!a?.matches('"+target+"'))return false;const text=new TextDecoder().decode(Uint8Array.from(atob('"+data+"'),c=>c.charCodeAt(0)));if(a.maxLength>0&&a.value.length+text.length-(a.selectionEnd-a.selectionStart)>a.maxLength)return false;a.setRangeText(text,a.selectionStart,a.selectionEnd,'end');a.dispatchEvent(new Event('input',{bubbles:true}));return true})()";
            if(await view.CoreWebView2.ExecuteScriptAsync(script)!="true")MessageBox.Show(this,"输入框已改变或内容过长，未插入。");
        }catch(Exception ex){if(!IsDisposed)Finish(false,ex.Message);}
    }
    async void Dictate(){
        if(verify)return;
        if(speech!=null){EndDictation();return;}
        var view=Current;
        if(view==null||view.CoreWebView2==null)return;
        var w=view.CoreWebView2;
        try{
            if(await w.ExecuteScriptAsync("!!document.activeElement?.matches('"+target+"')")!="true"){
                MessageBox.Show(this,"先点选标题、描述、评论或聊天输入框。","语音输入");return;
            }
            if(!asked&&MessageBox.Show(this,"允许用 Windows 本地语音识别听写一句话？每次点按才会使用麦克风，文字需确认后插入。","本地语音输入",MessageBoxButtons.OKCancel)!=DialogResult.OK)return;
            asked=true;
            var info=SpeechRecognitionEngine.InstalledRecognizers().OrderByDescending(x=>x.Culture.Name=="zh-CN").FirstOrDefault();
            if(info==null)throw new Exception("请安装 Windows 语音识别语言。");
            var engine=new SpeechRecognitionEngine(info);
            speech=engine;
            engine.LoadGrammar(new DictationGrammar());
            engine.SetInputToDefaultAudioDevice();
            engine.InitialSilenceTimeout=TimeSpan.FromSeconds(5);
            string start=w.Source;
            engine.RecognizeCompleted+=(s,e)=>{
                if(IsDisposed||speech!=engine)return;
                var answer=e.Cancelled||e.Error!=null||e.Result==null?"":e.Result.Text;
                BeginInvoke(new Action(()=>{
                    if(speech!=engine)return;
                    EndDictation();
                    InsertWords(view,start,answer);
                }));
            };
            dictate.Text="停止听写";
            engine.RecognizeAsync(RecognizeMode.Single);
            var limit=new Timer{Interval=20000};
            limit.Tick+=(s,e)=>{limit.Stop();limit.Dispose();if(speech==engine)EndDictation();};
            limit.Start();
        }catch(Exception ex){EndDictation();Finish(false,ex.Message);}
    }
}
