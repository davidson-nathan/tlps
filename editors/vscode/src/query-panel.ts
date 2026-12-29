import * as vscode from "vscode";
import { randomBytes } from "node:crypto";
import type { TlpsCli } from "./cli-client";

export class QueryPanel implements vscode.Disposable {
  private panel?: vscode.WebviewPanel;
  private controller?: AbortController;
  private document?: vscode.TextDocument;
  private timer?: ReturnType<typeof setTimeout>;
  private live = false;
  private query = ".";
  private scope: "values" | "schema" | "default" = "values";
  private readonly subscriptions: vscode.Disposable[];

  constructor(private readonly cli: TlpsCli, private readonly history: vscode.Memento,
    private readonly preview: (text: string, language: string) => Promise<void>,
    private readonly save: (text: string, extension: string) => Promise<void>) {
    this.subscriptions = [
      vscode.workspace.onDidChangeTextDocument(({ document }) => {
        if (document !== this.document) return;
        this.controller?.abort();
        if (this.live) this.schedule();
      }),
      vscode.workspace.onDidCloseTextDocument((document) => {
        if (document === this.document) {
          this.controller?.abort();
          this.document = undefined;
          void this.panel?.webview.postMessage({ type: "error", text: "The source document was closed." });
        }
      }),
    ];
  }

  open(document: vscode.TextDocument, query = "."): void {
    this.controller?.abort();
    if (this.timer) clearTimeout(this.timer);
    this.scope = "values";
    this.document = document;
    this.query = query;
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.Beside);
      void this.panel.webview.postMessage({ type: "init", query, source: document.fileName });
      return;
    }
    const panel = vscode.window.createWebviewPanel("tlps.query", "TLPS Query Playground", vscode.ViewColumn.Beside,
      { enableScripts: true, retainContextWhenHidden: true });
    this.panel = panel;
    panel.webview.html = queryHtml(randomBytes(16).toString("hex"));
    panel.onDidDispose(() => {
      this.controller?.abort();
      if (this.timer) clearTimeout(this.timer);
      this.panel = undefined;
    });
    panel.webview.onDidReceiveMessage((message: unknown) => {
      if (!message || typeof message !== "object") return;
      const m = message as { type?: string; query?: string; enabled?: boolean; format?: string; scope?: string };
      if (m.type === "ready") {
        void panel.webview.postMessage({ type: "init", query: this.query, source: this.document?.fileName ?? "",
          history: this.history.get<string[]>("tlps.queryHistory", []) });
      } else if (m.type === "live") {
        this.live = m.enabled === true;
      } else if ((m.type === "run" || m.type === "change" || m.type === "preview" || m.type === "save") &&
        typeof m.query === "string" && m.query.length <= 65536) {
        this.query = m.query;
        this.scope = m.scope === "schema" || m.scope === "default" ? m.scope : "values";
        if (m.type === "change") {
          this.controller?.abort();
          if (this.live) this.schedule();
        } else void this.run(m.type, m.format === "tlps" ? "tlps" : "json");
      }
    });
  }

  private schedule(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.run("live", "json"); }, 350);
  }

  private async run(action: string, format: "json" | "tlps"): Promise<void> {
    this.controller?.abort();
    const document = this.document;
    if (!document || !this.panel) return;
    const controller = new AbortController();
    this.controller = controller;
    const version = document.version;
    const query = this.query;
    void this.panel.webview.postMessage({ type: "running" });
    try {
      const result = await this.cli.query(document.getText(), query,
        { schema: this.scope === "schema", default: this.scope === "default" }, format, controller.signal);
      if (controller.signal.aborted || document.version !== version || !this.panel) return;
      void this.panel.webview.postMessage({ type: "result", text: result });
      if (action === "run") {
        const history = [query, ...this.history.get<string[]>("tlps.queryHistory", []).filter((q) => q !== query)].slice(0, 20);
        await this.history.update("tlps.queryHistory", history);
        void this.panel?.webview.postMessage({ type: "history", history });
      }
      if (action === "preview") await this.preview(result, format === "json" ? "json" : "tlps");
      if (action === "save") await this.save(result, format);
    } catch (error) {
      if (!controller.signal.aborted) void this.panel?.webview.postMessage({ type: "error", text: String(error instanceof Error ? error.message : error) });
    }
  }

  dispose(): void {
    this.controller?.abort();
    if (this.timer) clearTimeout(this.timer);
    this.panel?.dispose();
    for (const subscription of this.subscriptions) subscription.dispose();
  }
}

export function queryHtml(nonce: string): string {
  return String.raw`<!DOCTYPE html><html><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'">
<style nonce="${nonce}">
body{padding:16px;color:var(--vscode-foreground);font-family:var(--vscode-font-family)}
textarea,pre,select{box-sizing:border-box;width:100%;font-family:var(--vscode-editor-font-family);color:var(--vscode-editor-foreground);background:var(--vscode-editor-background);border:1px solid var(--vscode-input-border,gray);padding:10px}
.editor{position:relative}.editor pre,.editor textarea{font-size:var(--vscode-editor-font-size,13px);line-height:1.5;white-space:pre-wrap;overflow-wrap:break-word;margin:0}
.editor pre{position:absolute;inset:0;pointer-events:none;overflow:hidden;border-color:transparent}
.editor textarea{position:relative;background:transparent;color:transparent;caret-color:var(--vscode-editor-foreground);resize:vertical}
.editor textarea::selection{color:transparent;background:var(--vscode-editor-selectionBackground)}
.keyword{color:var(--vscode-symbolIcon-functionForeground,#dcb67a)}.string{color:var(--vscode-debugTokenExpression-string,#ce9178)}
#format,#scope{width:auto}button{margin:6px 5px 6px 0;padding:6px 12px;border:0;color:var(--vscode-button-foreground);background:var(--vscode-button-background);cursor:pointer}
#result{white-space:pre-wrap;overflow-wrap:anywhere;min-height:100px}label{display:inline-block;margin:6px 0}small{opacity:.8}
</style></head><body><h2>Query Playground</h2><small id="source"></small>
<label>Input <select id="scope" aria-label="Query input"><option value="values">Document values</option><option value="schema">Schema</option><option value="default">Default value</option></select></label>
<h3>Query</h3><div class="editor"><pre id="highlight" aria-hidden="true"></pre><textarea id="query" rows="4" spellcheck="false" aria-label="TLPS query"></textarea></div>
<label><input type="checkbox" id="live"> Run automatically</label>
<button id="run">Run query</button>
<label>Output <select id="format"><option value="json">JSON</option><option value="tlps">TLPS</option></select></label>
<button id="preview">Open preview</button><button id="save">Export</button>
<h3>Result</h3><pre id="result" role="status"></pre><h3>Recent queries</h3><select id="history" aria-label="Recent queries"><option value="">Select a query</option></select>
<script nonce="${nonce}">
const api=acquireVsCodeApi(), q=document.getElementById('query'), h=document.getElementById('highlight'), result=document.getElementById('result'), hist=document.getElementById('history');
function highlight(){h.replaceChildren();const re=/"[^"]*"|\b(?:select|map|has|sort_by|keys|length|type|sort|unique|add|reverse|empty|true|false|null)\b/g;let last=0,m;while((m=re.exec(q.value))){h.append(document.createTextNode(q.value.slice(last,m.index)));const s=document.createElement('span');s.className=m[0][0]==='"'?'string':'keyword';s.textContent=m[0];h.append(s);last=re.lastIndex;}h.append(document.createTextNode(q.value.slice(last)+'\n'));h.scrollTop=q.scrollTop;}
function send(type){api.postMessage({type,query:q.value,format:document.getElementById('format').value,scope:document.getElementById('scope').value});}
function history(items){hist.replaceChildren(new Option('Select a query',''));for(const item of items||[])hist.add(new Option(item,item));}
q.addEventListener('input',()=>{highlight();send('change');});q.addEventListener('scroll',()=>{h.scrollTop=q.scrollTop;});
q.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key==='Enter'){e.preventDefault();send('run');}});
for(const action of ['run','preview','save'])document.getElementById(action).onclick=()=>send(action);
document.getElementById('scope').onchange=()=>{const format=document.getElementById('format');format.options[1].disabled=document.getElementById('scope').value==='schema';if(format.options[1].disabled)format.value='json';send('change');};
document.getElementById('live').onchange=e=>api.postMessage({type:'live',enabled:e.target.checked});
hist.onchange=()=>{if(hist.value){q.value=hist.value;highlight();send('change');}};
window.addEventListener('message',e=>{const m=e.data;if(m.type==='init'){document.getElementById('scope').value='values';document.getElementById('format').options[1].disabled=false;q.value=m.query;document.getElementById('source').textContent=m.source;highlight();if(m.history)history(m.history);}else if(m.type==='history')history(m.history);else if(m.type==='running')result.textContent='Running…';else if(m.type==='result'||m.type==='error')result.textContent=m.text;});
api.postMessage({type:'ready'});
</script></body></html>`;
}
