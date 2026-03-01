/**
 * Terminal Watcher — monitors VS Code terminal output in real-time
 * for CIF blocks and auto-opens them in MatterViz.
 *
 * Uses the stable Shell Integration API:
 *   - onDidStartTerminalShellExecution → execution.read()
 *   - Streams terminal data as it arrives
 */

import * as vscode from 'vscode';
import { extractCifBlocks, CifBlock } from './cifParser';

// Strip ANSI escape sequences from terminal output
const ANSI_REGEX = /\x1b\[[0-9;]*[a-zA-Z]|\x1b\].*?(?:\x07|\x1b\\)|\x1b[()][0-9A-B]|\x1b[>=<]|\x1b\[[0-9;]*[HJKm]|\r/g;

function stripAnsi(text: string): string {
  return text.replace(ANSI_REGEX, '');
}

// Debug output channel
let log: vscode.OutputChannel | undefined;
function dbg(msg: string) {
  if (!log) {
    log = vscode.window.createOutputChannel('CIF Watcher Debug');
  }
  log.appendLine(`[${new Date().toISOString().slice(11,23)}] ${msg}`);
}

export class TerminalWatcher implements vscode.Disposable {
  private disposables: vscode.Disposable[] = [];
  private statusBarItem: vscode.StatusBarItem;
  private active = false;
  private onCifDetected: (block: CifBlock) => void;

  // Per-terminal buffers to accumulate output across chunks
  private terminalBuffers = new Map<vscode.Terminal, string>();

  // Track CIF blocks we've already reported (by content hash + position)
  private reportedKeys = new Set<string>();

  // Stability tracking: wait for block content to stop changing
  private candidates = new Map<string, {
    block: CifBlock;
    lastContent: string;
    stableSince: number;
  }>();
  private stabilityTimer: ReturnType<typeof setInterval> | undefined;
  private readonly STABLE_MS = 800;

  constructor(onCifDetected: (block: CifBlock) => void) {
    this.onCifDetected = onCifDetected;

    this.statusBarItem = vscode.window.createStatusBarItem(
      vscode.StatusBarAlignment.Right,
      50
    );
    this.statusBarItem.command = 'crystalViewer.watchTerminal';
    this.updateStatusBar();
  }

  /**
   * Toggle the watcher on/off.
   */
  toggle(): void {
    if (this.active) {
      this.stop();
    } else {
      this.start();
    }
  }

  isActive(): boolean {
    return this.active;
  }

  private start(): void {
    this.active = true;
    this.updateStatusBar();
    this.terminalBuffers.clear();
    this.reportedKeys.clear();
    this.candidates.clear();

    // Listen for shell command executions starting
    const startListener = vscode.window.onDidStartTerminalShellExecution(
      async (event) => {
        if (!this.active) {
          return;
        }
        await this.watchExecution(event.terminal, event.execution);
      }
    );

    // Also listen for command completions to flush any remaining data
    const endListener = vscode.window.onDidEndTerminalShellExecution(
      (event) => {
        if (!this.active) {
          return;
        }
        const buffer = this.terminalBuffers.get(event.terminal);
        if (buffer) {
          this.checkForCif(buffer, true);
          this.terminalBuffers.delete(event.terminal);
        }
      }
    );

    // Clean up buffers when terminals close
    const closeListener = vscode.window.onDidCloseTerminal((terminal) => {
      this.terminalBuffers.delete(terminal);
    });

    // Periodically check candidate stability
    this.stabilityTimer = setInterval(() => this.checkStability(), 200);

    this.disposables.push(startListener, endListener, closeListener);

    vscode.window.showInformationMessage(
      'Crystal Viewer: Terminal watcher ON — CIF blocks will auto-open in MatterViz'
    );
  }

  private stop(): void {
    this.active = false;
    this.updateStatusBar();
    this.terminalBuffers.clear();
    this.candidates.clear();

    if (this.stabilityTimer) {
      clearInterval(this.stabilityTimer);
      this.stabilityTimer = undefined;
    }

    // Dispose all listeners
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables = [];

    vscode.window.showInformationMessage(
      'Crystal Viewer: Terminal watcher OFF'
    );
  }

  private async watchExecution(
    terminal: vscode.Terminal,
    execution: vscode.TerminalShellExecution
  ): Promise<void> {
    // Initialize or get existing buffer for this terminal
    if (!this.terminalBuffers.has(terminal)) {
      this.terminalBuffers.set(terminal, '');
    }

    try {
      const stream = execution.read();
      for await (const data of stream) {
        if (!this.active) {
          break;
        }

        // Strip ANSI escape codes and append to buffer
        const clean = stripAnsi(data);
        const current = this.terminalBuffers.get(terminal) || '';
        const updated = current + clean;
        this.terminalBuffers.set(terminal, updated);

        dbg(`chunk +${clean.length} chars, buffer now ${updated.length} chars`);

        // Check for CIF blocks (not final yet — command still running)
        this.checkForCif(updated, false);
      }
    } catch {
      // Stream ended or was cancelled — that's fine
    }
  }

  private checkForCif(text: string, isFinal: boolean): void {
    const blocks = extractCifBlocks(text);
    dbg(`extractCifBlocks found ${blocks.length} block(s), isFinal=${isFinal}`);

    for (const block of blocks) {
      const hash = simpleHash(block.content);
      // Use hash + startOffset so identical CIFs at different positions are both detected
      const key = `${hash}@${block.startOffset}`;

      if (this.reportedKeys.has(key)) {
        dbg(`  block @${block.startOffset} already reported (key=${key})`);
        continue;
      }

      if (!this.isCifMinimallyComplete(block.content)) {
        dbg(`  block @${block.startOffset} NOT minimally complete (${block.content.length} chars)`);
        continue;
      }

      // Check if non-CIF text follows (meaning the block is done)
      const textAfter = text.substring(block.endOffset).trim();
      const hasNonCif = this.hasNonCifTextAfter(textAfter);
      dbg(`  block @${block.startOffset} complete=${true}, endOffset=${block.endOffset}, textAfter=${textAfter.length} chars, hasNonCif=${hasNonCif}, isFinal=${isFinal}`);
      if (textAfter.length > 0) {
        dbg(`  textAfter first 100: ${textAfter.substring(0, 100)}`);
      }

      if (isFinal || hasNonCif) {
        this.reportedKeys.add(key);
        this.candidates.delete(key);
        dbg(`  >>> FIRING onCifDetected for block @${block.startOffset}`);
        this.onCifDetected(block);
        continue;
      }

      // Track stability
      const existing = this.candidates.get(key);
      if (!existing) {
        dbg(`  block @${block.startOffset} added to stability candidates`);
        this.candidates.set(key, {
          block,
          lastContent: block.content,
          stableSince: Date.now(),
        });
      }
    }
  }

  private checkStability(): void {
    const now = Date.now();
    for (const [key, candidate] of this.candidates) {
      if (now - candidate.stableSince >= this.STABLE_MS) {
        this.reportedKeys.add(key);
        this.candidates.delete(key);
        this.onCifDetected(candidate.block);
      }
    }
  }

  private isCifMinimallyComplete(content: string): boolean {
    if (!content.includes('_cell_length_a') || !content.includes('_atom_site_')) {
      return false;
    }
    const lines = content.split('\n');
    let pastHeaders = false;
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('_atom_site_')) {
        pastHeaders = true;
        continue;
      }
      if (pastHeaders && trimmed && !trimmed.startsWith('_') && trimmed !== 'loop_') {
        return true;
      }
    }
    return false;
  }

  private hasNonCifTextAfter(textAfter: string): boolean {
    if (!textAfter) {
      return false;
    }
    for (const line of textAfter.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed) {
        continue;
      }
      const isCifLine =
        trimmed.startsWith('_') ||
        trimmed.startsWith('#') ||
        trimmed.startsWith('data_') ||
        trimmed === 'loop_' ||
        trimmed.startsWith("'") ||
        trimmed.startsWith('"') ||
        trimmed.startsWith(';') ||
        /^[A-Z][a-z]?\s/.test(trimmed);
      if (!isCifLine) {
        return true;
      }
    }
    return false;
  }

  private updateStatusBar(): void {
    if (this.active) {
      this.statusBarItem.text = '$(eye) CIF Watch: ON';
      this.statusBarItem.tooltip = 'Click to stop watching terminals for CIF blocks';
      this.statusBarItem.backgroundColor = new vscode.ThemeColor(
        'statusBarItem.warningBackground'
      );
    } else {
      this.statusBarItem.text = '$(eye-closed) CIF Watch: OFF';
      this.statusBarItem.tooltip = 'Click to start watching terminals for CIF blocks';
      this.statusBarItem.backgroundColor = undefined;
    }
    this.statusBarItem.show();
  }

  dispose(): void {
    this.stop();
    this.statusBarItem.dispose();
  }
}

function simpleHash(str: string): string {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + ch;
    hash |= 0;
  }
  return hash.toString(36);
}
