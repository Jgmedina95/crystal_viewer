/**
 * Crystal Viewer Extension - Entry Point
 *
 * Extracts CIF crystal structures from LLM output and
 * visualizes them in a Miew-powered 3D webview.
 */

import * as vscode from 'vscode';
import { extractCifBlocks, containsCif, CifBlock } from './cifParser';
import { TempFileManager } from './tempFileManager';
import { openInMatterViz } from './matterVizBridge';
import { simulateLlmStream } from './llmStreamSimulator';
import { streamFromLlm } from './llmStream';
import { TerminalWatcher } from './terminalWatcher';

let tempFileManager: TempFileManager;
let activeStreamDisposable: vscode.Disposable | undefined;
let terminalWatcher: TerminalWatcher;

export function activate(context: vscode.ExtensionContext) {
  tempFileManager = new TempFileManager();

  // --- Command: Extract CIF from selection/editor and view ---
  const extractAndView = vscode.commands.registerCommand(
    'crystalViewer.extractAndView',
    async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        vscode.window.showWarningMessage('No active editor. Open a file with LLM output first.');
        return;
      }

      // Use selection if available, otherwise full document
      const selection = editor.selection;
      const text = selection.isEmpty
        ? editor.document.getText()
        : editor.document.getText(selection);

      await extractAndOpen(text);
    }
  );

  // --- Command: Extract CIF from clipboard and view ---
  const extractFromClipboard = vscode.commands.registerCommand(
    'crystalViewer.extractFromClipboard',
    async () => {
      const text = await vscode.env.clipboard.readText();
      if (!text) {
        vscode.window.showWarningMessage('Clipboard is empty.');
        return;
      }
      await extractAndOpen(text);
    }
  );

  // --- Command: Watch editor for CIF blocks ---
  let watcher: vscode.Disposable | undefined;

  const watchEditor = vscode.commands.registerCommand(
    'crystalViewer.watchEditor',
    () => {
      if (watcher) {
        watcher.dispose();
        watcher = undefined;
        vscode.window.showInformationMessage('Crystal Viewer: Stopped watching for CIF blocks.');
        return;
      }

      vscode.window.showInformationMessage('Crystal Viewer: Watching editors for CIF blocks...');

      watcher = vscode.workspace.onDidChangeTextDocument(async (e) => {
        const config = vscode.workspace.getConfiguration('crystalViewer');
        if (!config.get<boolean>('autoDetect', false)) {
          return;
        }

        const text = e.document.getText();
        if (containsCif(text)) {
          const action = await vscode.window.showInformationMessage(
            'CIF crystal structure detected!',
            'View Structure',
            'Dismiss'
          );
          if (action === 'View Structure') {
            await extractAndOpen(text);
          }
        }
      });

      context.subscriptions.push(watcher);
    }
  );

  // --- Command: Simulate LLM stream from active editor and auto-view CIF ---
  const streamAndView = vscode.commands.registerCommand(
    'crystalViewer.streamAndView',
    async () => {
      // Cancel any previous stream
      if (activeStreamDisposable) {
        activeStreamDisposable.dispose();
        activeStreamDisposable = undefined;
      }

      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        vscode.window.showWarningMessage(
          'Open a file with LLM output text first, then run this command.'
        );
        return;
      }

      const sourceText = editor.document.getText();
      if (!sourceText.trim()) {
        vscode.window.showWarningMessage('The active editor is empty.');
        return;
      }

      vscode.window.showInformationMessage(
        'Crystal Viewer: Simulating LLM stream — will auto-open CIF when detected...'
      );

      activeStreamDisposable = await simulateLlmStream({
        sourceText,
        intervalMs: 30,
        charsPerTick: 5,
        onCifDetected: async (block) => {
          const structureName = block.dataName || 'structure';
          const cifPath = tempFileManager.writeCifFile(block.content, structureName);
          const success = await openInMatterViz(cifPath);
          if (success) {
            vscode.window.setStatusBarMessage(
              `$(check) CIF "${structureName}" auto-detected and opened in MatterViz`,
              5000
            );
          }
        },
      });

      context.subscriptions.push(activeStreamDisposable);
    }
  );

  // --- Command: Send prompt to real LLM via Copilot and auto-view CIF ---
  const llmAndView = vscode.commands.registerCommand(
    'crystalViewer.llmAndView',
    async () => {
      // Cancel any previous stream
      if (activeStreamDisposable) {
        activeStreamDisposable.dispose();
        activeStreamDisposable = undefined;
      }

      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        vscode.window.showWarningMessage(
          'Open a file with a prompt/CIF text first, then run this command.'
        );
        return;
      }

      const promptText = editor.document.getText();
      if (!promptText.trim()) {
        vscode.window.showWarningMessage('The active editor is empty.');
        return;
      }

      activeStreamDisposable = await streamFromLlm({
        prompt: promptText,
        onCifDetected: async (block) => {
          const structureName = block.dataName || 'structure';
          const cifPath = tempFileManager.writeCifFile(block.content, structureName);
          const success = await openInMatterViz(cifPath);
          if (success) {
            vscode.window.setStatusBarMessage(
              `$(check) CIF "${structureName}" from LLM opened in MatterViz`,
              5000
            );
          }
        },
      });

      context.subscriptions.push(activeStreamDisposable);
    }
  );

  // --- Terminal Watcher: auto-detect CIF in terminal output ---
  terminalWatcher = new TerminalWatcher(async (block) => {
    const structureName = block.dataName || 'structure';
    const cifPath = tempFileManager.writeCifFile(block.content, structureName);
    const success = await openInMatterViz(cifPath);
    if (success) {
      vscode.window.setStatusBarMessage(
        `$(check) CIF "${structureName}" detected in terminal — opened in MatterViz`,
        5000
      );
    }
  });

  const watchTerminalCmd = vscode.commands.registerCommand(
    'crystalViewer.watchTerminal',
    () => terminalWatcher.toggle()
  );

  context.subscriptions.push(
    extractAndView, extractFromClipboard, watchEditor,
    streamAndView, llmAndView, watchTerminalCmd, terminalWatcher
  );

  // Cleanup temp files on deactivation (registered via subscription)
  context.subscriptions.push({
    dispose: () => {
      const config = vscode.workspace.getConfiguration('crystalViewer');
      if (config.get<boolean>('cleanupOnExit', true)) {
        tempFileManager.cleanup();
      }
    },
  });
}

/**
 * Core flow: extract CIF blocks from text, let user pick if multiple,
 * write to temp file, and open in CCView.
 */
async function extractAndOpen(text: string): Promise<void> {
  const blocks = extractCifBlocks(text);

  if (blocks.length === 0) {
    vscode.window.showWarningMessage(
      'No CIF crystal structure found in the text. ' +
      'Make sure the LLM output contains a valid CIF block (data_xxx with _cell_ or _atom_site_ tags).'
    );
    return;
  }

  let selected: CifBlock;

  if (blocks.length === 1) {
    selected = blocks[0];
  } else {
    // Let user pick which structure to view
    const items = blocks.map((block, i) => ({
      label: block.dataName || `Structure ${i + 1}`,
      description: `${block.content.split('\n').length} lines`,
      block,
    }));

    const pick = await vscode.window.showQuickPick(items, {
      placeHolder: `Found ${blocks.length} crystal structures. Select one to view:`,
    });

    if (!pick) {
      return;
    }
    selected = pick.block;
  }

  const structureName = selected.dataName || 'structure';

  // Write CIF to a temp file and open in MatterViz
  const cifPath = tempFileManager.writeCifFile(selected.content, structureName);

  const success = await openInMatterViz(cifPath);
  if (success) {
    vscode.window.setStatusBarMessage(
      `$(check) Crystal structure "${structureName}" opened in MatterViz`,
      3000
    );
  }
}

export function deactivate() {
  // Cleanup handled by subscription dispose above
}
