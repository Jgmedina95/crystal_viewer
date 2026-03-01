/**
 * LLM Stream — sends a prompt to a real LLM via the VS Code Language Model API
 * and streams the response into an editor, auto-detecting CIF blocks.
 */

import * as vscode from 'vscode';
import { extractCifBlocks, CifBlock } from './cifParser';

export interface LlmStreamOptions {
  /** The prompt to send (e.g. contents of outputllm.txt) */
  prompt: string;
  /** Called when a complete CIF block is detected in the streamed response */
  onCifDetected: (block: CifBlock) => void;
}

/**
 * Send a prompt to a VS Code language model, stream the response into
 * a new editor, and fire onCifDetected when a CIF block is complete.
 * Returns a Disposable to cancel the stream.
 */
export async function streamFromLlm(
  options: LlmStreamOptions
): Promise<vscode.Disposable> {
  const { prompt, onCifDetected } = options;

  // --- Pick a model ---
  const models = await vscode.lm.selectChatModels();

  if (models.length === 0) {
    vscode.window.showErrorMessage(
      'No language models available. Make sure GitHub Copilot is installed and signed in.'
    );
    return { dispose: () => {} };
  }

  // Log all available models so the user can see what's there
  const modelIds = models.map(m => `${m.id} (${m.vendor}/${m.family})`);
  console.log('Available LM models:', modelIds.join(', '));

  // Let the user pick if there are multiple models
  let model: vscode.LanguageModelChat;
  if (models.length === 1) {
    model = models[0];
  } else {
    const items = models.map(m => ({
      label: m.id,
      description: `${m.vendor} / ${m.family}`,
      model: m,
    }));
    const pick = await vscode.window.showQuickPick(items, {
      placeHolder: 'Select a language model for CIF generation',
    });
    if (!pick) {
      return { dispose: () => {} };
    }
    model = pick.model;
  }

  vscode.window.showInformationMessage(
    `Crystal Viewer: Sending prompt to ${model.id}...`
  );

  // --- Create output editor ---
  const doc = await vscode.workspace.openTextDocument({
    content: '',
    language: 'plaintext',
  });

  const editor = await vscode.window.showTextDocument(doc, {
    viewColumn: vscode.ViewColumn.One,
    preserveFocus: false,
  });

  // --- Status bar ---
  const statusItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    100
  );
  statusItem.text = `$(sync~spin) LLM responding (${model.id})...`;
  statusItem.show();

  // --- CIF detection state ---
  const reportedOffsets = new Set<number>();
  const candidates = new Map<number, {
    block: CifBlock;
    lastContent: string;
    stableSince: number; // timestamp
  }>();
  const STABLE_MS = 500; // block must be unchanged for 500ms to be considered done

  function checkAndFireBlocks(currentText: string, isFinished: boolean) {
    const blocks = extractCifBlocks(currentText);

    for (const block of blocks) {
      if (reportedOffsets.has(block.startOffset)) {
        continue;
      }

      if (!isCifBlockMinimallyComplete(block.content)) {
        continue;
      }

      // If stream is done, or non-CIF text follows the block, fire immediately
      const textAfterBlock = currentText.substring(block.endOffset).trim();
      if (isFinished || hasNonCifTextAfter(textAfterBlock)) {
        reportedOffsets.add(block.startOffset);
        candidates.delete(block.startOffset);
        onCifDetected(block);
        continue;
      }

      // Track stability by timestamp
      const now = Date.now();
      const existing = candidates.get(block.startOffset);
      if (existing) {
        if (existing.lastContent === block.content) {
          if (now - existing.stableSince >= STABLE_MS) {
            reportedOffsets.add(block.startOffset);
            candidates.delete(block.startOffset);
            onCifDetected(block);
          }
        } else {
          existing.lastContent = block.content;
          existing.block = block;
          existing.stableSince = now;
        }
      } else {
        candidates.set(block.startOffset, {
          block,
          lastContent: block.content,
          stableSince: now,
        });
      }
    }
  }

  // --- Build messages ---
  // Wrap in a system-level context so the model understands this is a
  // legitimate computational-chemistry / crystallography task.
  const messages = [
    vscode.LanguageModelChatMessage.User(
      `You are a helpful computational chemistry assistant specializing in crystallography. ` +
      `When asked to produce or modify a CIF (Crystallographic Information File), output the ` +
      `complete CIF content directly — do NOT wrap it in markdown code fences. ` +
      `Output only the CIF file content between <Answer> tags when requested.\n\n` +
      prompt
    ),
  ];

  // --- Stream response ---
  let cancelled = false;
  const tokenSource = new vscode.CancellationTokenSource();

  // Run in background
  (async () => {
    try {
      const response = await model.sendRequest(messages, {}, tokenSource.token);

      for await (const chunk of response.text) {
        if (cancelled) {
          break;
        }

        // Append chunk to document
        const edit = new vscode.WorkspaceEdit();
        const lastLine = doc.lineCount - 1;
        const lastChar = doc.lineAt(lastLine).text.length;
        const endPos = new vscode.Position(lastLine, lastChar);
        edit.insert(doc.uri, endPos, chunk);
        await vscode.workspace.applyEdit(edit);

        // Scroll to follow
        const newLastLine = doc.lineCount - 1;
        editor.revealRange(
          new vscode.Range(newLastLine, 0, newLastLine, 0),
          vscode.TextEditorRevealType.Default
        );

        // Check for CIF blocks
        const currentText = doc.getText();
        checkAndFireBlocks(currentText, false);
      }

      // Stream finished — fire any remaining candidates
      const finalText = doc.getText();
      checkAndFireBlocks(finalText, true);

      statusItem.text = '$(check) LLM response complete';
      setTimeout(() => statusItem.dispose(), 3000);
    } catch (err) {
      if (!cancelled) {
        statusItem.dispose();
        vscode.window.showErrorMessage(`LLM request failed: ${err}`);
      }
    }
  })();

  return {
    dispose: () => {
      cancelled = true;
      tokenSource.cancel();
      tokenSource.dispose();
      statusItem.dispose();
    },
  };
}

/**
 * Minimal completeness: has cell params + at least one atom data row.
 */
function isCifBlockMinimallyComplete(content: string): boolean {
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

/**
 * Check if text after a CIF block contains non-CIF content.
 */
function hasNonCifTextAfter(textAfter: string): boolean {
  if (!textAfter) {
    return false;
  }
  const lines = textAfter.split('\n');
  for (const line of lines) {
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
