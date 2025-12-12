import { exec } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs/promises';
import * as path from 'path';

const execAsync = promisify(exec);

export class PatchProcessor {
  private workingDir: string;

  constructor(workingDir?: string) {
    this.workingDir = workingDir || process.cwd();
  }

  /**
   * Applies a unidiff patch to local files
   */
  async applyPatch(unidiffPatch: string): Promise<void> {
    // Create temporary file for the patch
    const patchFile = path.join(this.workingDir, `.jules-patch-${Date.now()}.patch`);
    
    try {
      // Write patch to temporary file
      await fs.writeFile(patchFile, unidiffPatch, 'utf-8');

      // Apply patch using git apply
      try {
        await execAsync(`git apply ${patchFile}`, {
          cwd: this.workingDir,
        });
        console.log('Patch applied successfully');
      } catch (error: any) {
        // If git apply fails, try with --3way to resolve conflicts
        console.log('Standard patch application failed, trying 3-way merge...');
        try {
          await execAsync(`git apply --3way ${patchFile}`, {
            cwd: this.workingDir,
          });
          console.log('Patch applied with 3-way merge');
        } catch (retryError: any) {
          throw new Error(
            `Failed to apply patch: ${retryError.message}\n` +
            `Patch content:\n${unidiffPatch.substring(0, 500)}...`
          );
        }
      }
    } finally {
      // Clean up temporary file
      try {
        await fs.unlink(patchFile);
      } catch (e) {
        // Ignore errors when deleting temporary file
        console.warn('Failed to delete temporary patch file:', e);
      }
    }
  }

  /**
   * Extracts information about modified files from the patch
   */
  parsePatchFiles(unidiffPatch: string): string[] {
    const files: string[] = [];
    const lines = unidiffPatch.split('\n');
    
    for (const line of lines) {
      // Search for lines indicating modified files
      // Format: "diff --git a/path/to/file b/path/to/file"
      const match = line.match(/^diff --git a\/(.+?) b\//);
      if (match) {
        files.push(match[1]);
      }
    }
    
    return [...new Set(files)]; // Remove duplicates
  }

  /**
   * Validates that the patch is applicable before applying it
   */
  async validatePatch(unidiffPatch: string): Promise<boolean> {
    const patchFile = path.join(this.workingDir, `.jules-patch-validate-${Date.now()}.patch`);
    
    try {
      await fs.writeFile(patchFile, unidiffPatch, 'utf-8');
      
      // Try to apply in dry-run mode
      try {
        await execAsync(`git apply --check ${patchFile}`, {
          cwd: this.workingDir,
        });
        return true;
      } catch {
        return false;
      }
    } catch {
      return false;
    } finally {
      try {
        await fs.unlink(patchFile);
      } catch {
        // Ignore
      }
    }
  }
}
