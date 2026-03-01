/**
 * Temp file manager - creates and tracks temporary CIF files
 */

import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as vscode from 'vscode';

const TEMP_SUBDIR = 'crystal-viewer-cif';

export class TempFileManager {
  private tempFiles: string[] = [];
  private tempDir: string;

  constructor() {
    const config = vscode.workspace.getConfiguration('crystalViewer');
    const customDir = config.get<string>('tempDirectory', '');

    if (customDir && fs.existsSync(customDir)) {
      this.tempDir = path.join(customDir, TEMP_SUBDIR);
    } else {
      this.tempDir = path.join(os.tmpdir(), TEMP_SUBDIR);
    }

    if (!fs.existsSync(this.tempDir)) {
      fs.mkdirSync(this.tempDir, { recursive: true });
    }
  }

  /**
   * Write content to a temp file and return the file path.
   */
  writeCifFile(content: string, name?: string, extension: string = '.cif'): string {
    const safeName = name
      ? name.replace(/[^a-zA-Z0-9_-]/g, '_')
      : `structure_${Date.now()}`;

    const fileName = `${safeName}${extension}`;
    const filePath = path.join(this.tempDir, fileName);

    // Don't overwrite if content is the same
    if (fs.existsSync(filePath)) {
      const existing = fs.readFileSync(filePath, 'utf-8');
      if (existing === content) {
        return filePath;
      }
      // Add timestamp suffix if name collision
      const uniqueName = `${safeName}_${Date.now()}.cif`;
      const uniquePath = path.join(this.tempDir, uniqueName);
      fs.writeFileSync(uniquePath, content, 'utf-8');
      this.tempFiles.push(uniquePath);
      return uniquePath;
    }

    fs.writeFileSync(filePath, content, 'utf-8');
    this.tempFiles.push(filePath);
    return filePath;
  }

  /**
   * Clean up all temporary files created in this session.
   */
  cleanup(): void {
    for (const file of this.tempFiles) {
      try {
        if (fs.existsSync(file)) {
          fs.unlinkSync(file);
        }
      } catch {
        // ignore cleanup errors
      }
    }
    this.tempFiles = [];

    // Remove temp dir if empty
    try {
      const remaining = fs.readdirSync(this.tempDir);
      if (remaining.length === 0) {
        fs.rmdirSync(this.tempDir);
      }
    } catch {
      // ignore
    }
  }

  /**
   * Get the temp directory path
   */
  getTempDir(): string {
    return this.tempDir;
  }
}
