import * as vscode from "vscode";
import type { EngineSession, EngineStatus } from "./engine";

export class EngineStatusUi implements vscode.Disposable {
  private readonly item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 90);
  private readonly output = vscode.window.createOutputChannel("TLPS Engine");
  private readonly subscription: vscode.Disposable;

  constructor(session: EngineSession) {
    this.item.command = "tlps.showEngineStatus";
    this.subscription = session.onStatus((status) => this.update(status));
    this.item.show();
  }

  dispose(): void {
    this.subscription.dispose();
    this.item.dispose();
    this.output.dispose();
  }

  showOutput(): void {
    this.output.show(true);
  }

  private update(status: EngineStatus): void {
    const icon = status.state === "ready" ? "$(check)" : status.state === "starting" ? "$(sync~spin)" : "$(warning)";
    this.item.text = `${icon} TLPS`;
    this.item.tooltip = this.details(status);
    this.item.backgroundColor = status.state === "unavailable"
      ? new vscode.ThemeColor("statusBarItem.warningBackground")
      : undefined;
    this.output.appendLine(`${new Date().toISOString()} ${status.state}: ${this.details(status)}`);
  }

  private details(status: EngineStatus): string {
    if (status.state !== "ready") return status.message;
    return `${status.message}; ABI ${status.abiVersion}; language ${status.languageContract}; baseline ${status.publicBaseline}; canonical ${status.canonicalFormat}`;
  }
}
