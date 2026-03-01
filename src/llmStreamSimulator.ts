/**
 * LLM Stream Simulator
 *
 * Simulates an LLM streaming tokens into a VS Code editor,
 * character-by-character (with small batches for speed).
 * When a complete CIF block is detected, it fires a callback.
 */

import * as vscode from 'vscode';
import { extractCifBlocks, CifBlock } from './cifParser';

export interface StreamSimulatorOptions {
  /** Full text to stream (the "LLM output") */
  sourceText: string;
  /** Milliseconds between token bursts (default: 30) */
  intervalMs?: number;
  /** Characters per burst (default: 5) */
  charsPerTick?: number;
  /** Called when a complete CIF block is detected in the streamed text */
  onCifDetected: (block: CifBlock) => void;
}

/**
 * Stream text into a new untitled editor, simulating LLM token output.
 * Automatically detects complete CIF blocks and fires the callback.
 * Returns a Disposable that can cancel the stream.
 */
export async function simulateLlmStream(
  options: StreamSimulatorOptions
): Promise<vscode.Disposable> {
  const {
    sourceText,
    intervalMs = 30,
    charsPerTick = 5,
    onCifDetected,
  } = options;

  // Create a new untitled document to stream into
  const doc = await vscode.workspace.openTextDocument({
    content: '',
    language: 'plaintext',
  });

  const editor = await vscode.window.showTextDocument(doc, {
    viewColumn: vscode.ViewColumn.One,
    preserveFocus: false,
  });

  let cursor = 0;
  let cancelled = false;
  let streamFinished = false;

  // Track which CIF blocks we've already reported (by startOffset)
  const reportedOffsets = new Set<number>();

  // Track candidate CIF blocks that look complete but whose content
  // may still be growing (more atoms streaming in).
  // key: startOffset, value: { block, stableContent, stableTicks }
  const candidates = new Map<number, {
    block: CifBlock;
    lastContent: string;
    stableTicks: number;
  }>();

  // How many consecutive ticks a block must stay unchanged before we fire
  const STABLE_TICKS_REQUIRED = 8;

  // Status bar item for progress feedback
  const statusItem = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    100
  );
  statusItem.text = '$(sync~spin) LLM streaming...';
  statusItem.show();

  function checkAndFireBlocks(currentText: string, isFinished: boolean) {
    const blocks = extractCifBlocks(currentText);

    for (const block of blocks) {
      if (reportedOffsets.has(block.startOffset)) {
        continue;
      }

      if (!isCifBlockMinimallyComplete(block.content)) {
        continue;
      }

      // If the stream is finished, or if there's clearly non-CIF text
      // after this block, fire immediately — the block is done.
      const textAfterBlock = currentText.substring(block.endOffset).trim();
      if (isFinished || hasNonCifTextAfter(textAfterBlock)) {
        reportedOffsets.add(block.startOffset);
        candidates.delete(block.startOffset);
        onCifDetected(block);
        continue;
      }

      // Otherwise track stability — the block content must stop changing
      const existing = candidates.get(block.startOffset);
      if (existing) {
        if (existing.lastContent === block.content) {
          existing.stableTicks++;
          if (existing.stableTicks >= STABLE_TICKS_REQUIRED) {
            reportedOffsets.add(block.startOffset);
            candidates.delete(block.startOffset);
            onCifDetected(block);
          }
        } else {
          // Content changed — reset stability counter
          existing.lastContent = block.content;
          existing.block = block;
          existing.stableTicks = 0;
        }
      } else {
        candidates.set(block.startOffset, {
          block,
          lastContent: block.content,
          stableTicks: 0,
        });
      }
    }
  }

  const tick = async () => {
    if (cancelled) {
      statusItem.dispose();
      return;
    }

    if (cursor >= sourceText.length) {
      // Stream is done — fire any remaining candidates
      if (!streamFinished) {
        streamFinished = true;
        const currentText = doc.getText();
        checkAndFireBlocks(currentText, true);
        statusItem.text = '$(check) LLM stream complete';
        setTimeout(() => statusItem.dispose(), 3000);
      }
      return;
    }

    // Grab next chunk
    const end = Math.min(cursor + charsPerTick, sourceText.length);
    const chunk = sourceText.substring(cursor, end);
    cursor = end;

    // Append chunk at end of document
    const edit = new vscode.WorkspaceEdit();
    const lastLine = doc.lineCount - 1;
    const lastChar = doc.lineAt(lastLine).text.length;
    const endPos = new vscode.Position(lastLine, lastChar);
    edit.insert(doc.uri, endPos, chunk);
    await vscode.workspace.applyEdit(edit);

    // Scroll to follow the output
    const newLastLine = doc.lineCount - 1;
    editor.revealRange(
      new vscode.Range(newLastLine, 0, newLastLine, 0),
      vscode.TextEditorRevealType.Default
    );

    // Check for completed CIF blocks
    const currentText = doc.getText();
    checkAndFireBlocks(currentText, false);

    // Schedule next tick
    setTimeout(tick, intervalMs);
  };

  // Start streaming
  setTimeout(tick, intervalMs);

  return {
    dispose: () => {
      cancelled = true;
      statusItem.dispose();
    },
  };
}

/**
 * Minimal completeness: has cell params + at least one atom data row.
 * This is a prerequisite, but we still wait for the block to stabilize
 * before firing.
 */
function isCifBlockMinimallyComplete(content: string): boolean {
  const hasCellParam = content.includes('_cell_length_a');
  const hasAtomSite = content.includes('_atom_site_');

  if (!hasCellParam || !hasAtomSite) {
    return false;
  }

  const lines = content.split('\n');
  let pastAtomSiteHeaders = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('_atom_site_')) {
      pastAtomSiteHeaders = true;
      continue;
    }
    if (pastAtomSiteHeaders && trimmed && !trimmed.startsWith('_') && trimmed !== 'loop_') {
      return true;
    }
  }

  return false;
}

/**
 * Check if text after a CIF block clearly contains non-CIF content,
 * meaning the CIF block is definitely finished in the stream.
 */
function hasNonCifTextAfter(textAfter: string): boolean {
  if (!textAfter) {
    return false;
  }

  // Look at the first non-empty line after the block
  const lines = textAfter.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      continue;
    }
    // If the line is NOT a CIF construct, the block is done
    const isCifLine =
      trimmed.startsWith('_') ||
      trimmed.startsWith('#') ||
      trimmed.startsWith('data_') ||
      trimmed === 'loop_' ||
      trimmed.startsWith("'") ||
      trimmed.startsWith('"') ||
      trimmed.startsWith(';') ||
      /^[A-Z][a-z]?\s/.test(trimmed); // atom data row like "Y  Y0  1  ..."
    if (!isCifLine) {
      return true;
    }
  }
  return false;
}
