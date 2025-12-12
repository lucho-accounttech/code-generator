import simpleGit, { SimpleGit } from 'simple-git';

export class GitOperationsAgent {
  private git: SimpleGit;

  constructor(baseDir?: string) {
    this.git = simpleGit(baseDir || process.cwd());
  }

  async createBranch(branchName: string): Promise<void> {
    console.log(`Creating branch: ${branchName}`);
    try {
      // Check if branch exists
      const branches = await this.git.branchLocal();
      if (branches.all.includes(branchName)) {
        console.log(`Branch ${branchName} already exists, checking out...`);
        await this.git.checkout(branchName);
      } else {
        await this.git.checkoutLocalBranch(branchName);
      }
    } catch (error) {
      console.error('Error creating branch:', error);
      throw error;
    }
  }

  async commitChanges(message: string): Promise<string> {
    console.log(`Committing changes with message: ${message}`);
    try {
      await this.git.add('.');
      const commitResult = await this.git.commit(message);
      return commitResult.commit;
    } catch (error) {
      console.error('Error committing changes:', error);
      throw error;
    }
  }

  async getCurrentBranch(): Promise<string> {
    try {
      const status = await this.git.status();
      const currentBranch = status.current;
      
      // If we have a valid branch name, return it
      if (currentBranch && currentBranch !== 'HEAD') {
        return currentBranch;
      }
      
      // Try to get branch from branch list
      const branches = await this.git.branchLocal();
      if (branches.current && branches.current !== 'HEAD') {
        return branches.current;
      }
      
      // Try to get default branch (main or master)
      if (branches.all.includes('main')) {
        return 'main';
      }
      if (branches.all.includes('master')) {
        return 'master';
      }
      
      // If we have any branch, use the first one
      if (branches.all.length > 0) {
        return branches.all[0];
      }
      
      // Last resort: return main as default
      console.warn('Could not determine current branch, defaulting to "main"');
      return 'main';
    } catch (error) {
      console.error('Error getting current branch:', error);
      // Default to main if we can't determine
      return 'main';
    }
  }
}
