import { StateGraph, END, START } from "@langchain/langgraph";
import { JulesSessionAgent } from "../agents/jules-session-agent";
import { JulesSourceManager } from "../agents/jules-source-manager";
import { PatchProcessor } from "../agents/patch-processor";
import { GitOperationsAgent } from "../agents/git-operations";
import { CodeExecutorAgent } from "../agents/code-executor";
import simpleGit from 'simple-git';

interface JulesAgentState {
  prompt: string;
  title?: string;
  targetFile: string;
  sourceId?: string;
  branchName?: string;
  sessionId?: string;
  changeSet?: any;
  appliedFiles?: string[];
  commitHash?: string;
  buildOutput?: string;
  error?: string;
}

/**
 * Helper function to extract GitHub owner and repo from git remote
 */
async function getGitHubRepoInfo(): Promise<{ owner: string; repo: string } | null> {
  try {
    const git = simpleGit(process.cwd());
    const remotes = await git.getRemotes(true);
    
    // Find origin remote
    const origin = remotes.find(r => r.name === 'origin');
    if (!origin) {
      return null;
    }

    // Parse GitHub URL (supports both https and ssh formats)
    const url = origin.refs.fetch || origin.refs.push || '';
    
    // Match patterns like:
    // - https://github.com/owner/repo.git
    // - git@github.com:owner/repo.git
    // - https://github.com/owner/repo
    const match = url.match(/github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?$/);
    
    if (match) {
      return {
        owner: match[1],
        repo: match[2].replace(/\.git$/, ''),
      };
    }
    
    return null;
  } catch (error) {
    console.error('Error getting GitHub repo info:', error);
    return null;
  }
}

export class JulesOrchestrator {
  private sessionAgent: JulesSessionAgent;
  private sourceManager: JulesSourceManager;
  private patchProcessor: PatchProcessor;
  private gitOps: GitOperationsAgent;
  private codeExecutor: CodeExecutorAgent;
  private workflow: any;

  constructor() {
    this.sessionAgent = new JulesSessionAgent();
    this.sourceManager = new JulesSourceManager();
    this.patchProcessor = new PatchProcessor();
    this.gitOps = new GitOperationsAgent();
    this.codeExecutor = new CodeExecutorAgent();
    this.initializeWorkflow();
  }

  private initializeWorkflow() {
    const workflow = new StateGraph<JulesAgentState>({
      channels: {
        prompt: { reducer: (x: string) => x ?? "" },
        title: { reducer: (x: string | undefined) => x },
        targetFile: { reducer: (x: string) => x ?? "app/page.tsx" },
        sourceId: { reducer: (x: string | undefined) => x },
        branchName: { reducer: (x: string | undefined) => x },
        sessionId: { reducer: (x: string | undefined) => x },
        changeSet: { reducer: (x: any) => x },
        appliedFiles: { reducer: (x: string[] | undefined) => x },
        commitHash: { reducer: (x: string | undefined) => x },
        buildOutput: { reducer: (x: string | undefined) => x },
        error: { reducer: (x: string | undefined) => x },
      }
    });

    // Node 1: Get Source ID
    workflow.addNode("get_source", async (state: JulesAgentState) => {
      console.log("Step: Getting Source ID");
      try {
        // Try to get owner/repo from git remote, fallback to env vars
        let owner: string;
        let repo: string;
        
        const repoInfo = await getGitHubRepoInfo();
        if (repoInfo) {
          owner = repoInfo.owner;
          repo = repoInfo.repo;
          console.log(`Detected repository: ${owner}/${repo}`);
        } else {
          owner = process.env.GITHUB_REPO_OWNER || '';
          repo = process.env.GITHUB_REPO_NAME || '';
          console.log(`Using repository from env: ${owner}/${repo}`);
        }
        
        if (!owner || !repo) {
          throw new Error(
            'Could not determine repository owner/repo. ' +
            'Please set GITHUB_REPO_OWNER and GITHUB_REPO_NAME environment variables, ' +
            'or ensure the repository has a GitHub remote configured.'
          );
        }
        
        const sourceId = await this.sourceManager.findSourceForRepo(owner, repo);
        
        if (!sourceId) {
          throw new Error(
            `Repository ${owner}/${repo} not found in Jules sources. ` +
            `Please connect the repository in Jules first.`
          );
        }
        
        console.log(`Found source ID: ${sourceId}`);
        return { sourceId };
      } catch (e: any) {
        return { error: `Failed to get source: ${e.message}` };
      }
    });

    // Node 2: Create Local Branch
    workflow.addNode("create_branch", async (state: JulesAgentState) => {
      console.log("Step: Creating Branch");
      if (state.error) return {};
      
      try {
        const branchName = `feature/${state.title?.toLowerCase().replace(/\s+/g, '-') || 'update-' + Date.now()}`;
        await this.gitOps.createBranch(branchName);
        console.log(`Branch created: ${branchName}`);
        return { branchName };
      } catch (e: any) {
        return { error: `Failed to create branch: ${e.message}` };
      }
    });

    // Node 3: Create or Reuse Jules Session
    workflow.addNode("create_session", async (state: JulesAgentState) => {
      console.log("Step: Checking for existing sessions...");
      if (state.error) return {};
      
      try {
        // Get current branch
        let currentBranch = await this.gitOps.getCurrentBranch();
        
        // Validate branch name - Jules doesn't accept "HEAD" or empty strings
        if (!currentBranch || currentBranch === 'HEAD' || currentBranch.trim() === '') {
          console.warn(`Invalid branch name "${currentBranch}", defaulting to "main"`);
          currentBranch = 'main';
        }
        
        console.log(`Using branch: ${currentBranch}`);
        
        // Check if there's an active session we can reuse
        const existingSession = await this.sessionAgent.findActiveSession(
          state.sourceId!,
          currentBranch
        );
        
        if (existingSession) {
          const sessionId = existingSession.name?.split('/').pop() || existingSession.id || '';
          console.log(`✅ Found active session: ${sessionId} (state: ${existingSession.state})`);
          console.log(`♻️  Reusing existing session instead of creating a new one.`);
          console.log(`⚠️  Note: You have a limit of 15 sessions per day. Reusing sessions helps conserve your quota.`);
          
          // Send the new prompt to the existing session
          try {
            await this.sessionAgent.sendMessage(sessionId, state.prompt);
            console.log(`📤 Sent new prompt to existing session.`);
          } catch (e: any) {
            console.warn(`⚠️  Could not send message to existing session: ${e.message}`);
            // Continue anyway, the session might still have the original prompt
          }
          
          return { sessionId };
        }
        
        // No active session found, create a new one
        console.log(`No active session found. Creating new session on branch: ${currentBranch}`);
        console.log(`⚠️  Warning: You have a limit of 15 sessions per day. This will use 1 of your daily quota.`);
        
        const sessionId = await this.sessionAgent.createSession({
          prompt: state.prompt,
          title: state.title,
          sourceId: state.sourceId!,
          startingBranch: currentBranch,
          requirePlanApproval: false,
        });
        
        console.log(`✅ Session created: ${sessionId}`);
        console.log(`Session will be processed asynchronously. Polling will begin shortly...`);
        return { sessionId };
      } catch (e: any) {
        return { error: `Failed to create session: ${e.message}` };
      }
    });

    // Node 4: Polling and Extract ChangeSet
    workflow.addNode("poll_changeset", async (state: JulesAgentState) => {
      console.log("Step: Polling for ChangeSet");
      if (state.error) return {};
      
      try {
        console.log(`Polling session ${state.sessionId} for ChangeSet...`);
        const changeSet = await this.sessionAgent.pollForChangeSet(
          state.sessionId!,
          600000, // 10 minutes timeout
          5000    // Poll every 5 seconds
        );
        
        if (!changeSet) {
          return { error: 'No ChangeSet found in session activities' };
        }
        
        console.log('ChangeSet found!');
        return { changeSet };
      } catch (e: any) {
        return { error: `Failed to get ChangeSet: ${e.message}` };
      }
    });

    // Node 5: Apply Patches
    workflow.addNode("apply_patches", async (state: JulesAgentState) => {
      console.log("Step: Applying Patches");
      if (state.error || !state.changeSet) return {};
      
      try {
        const unidiffPatch = state.changeSet.gitPatch.unidiffPatch;
        
        // Validate patch before applying
        console.log('Validating patch...');
        const isValid = await this.patchProcessor.validatePatch(unidiffPatch);
        if (!isValid) {
          return { error: 'Patch validation failed - patch may not be applicable to current codebase' };
        }
        
        // Apply patch
        console.log('Applying patch...');
        await this.patchProcessor.applyPatch(unidiffPatch);
        
        // Get list of modified files
        const modifiedFiles = this.patchProcessor.parsePatchFiles(unidiffPatch);
        console.log(`Patch applied to ${modifiedFiles.length} file(s):`, modifiedFiles);
        
        return { appliedFiles: modifiedFiles };
      } catch (e: any) {
        return { error: `Failed to apply patches: ${e.message}` };
      }
    });

    // Node 6: Commit Changes
    workflow.addNode("commit_changes", async (state: JulesAgentState) => {
      console.log("Step: Committing Changes");
      if (state.error) return {};
      
      try {
        const commitMessage = 
          state.changeSet?.gitPatch?.suggestedCommitMessage || 
          state.prompt;
        
        console.log(`Committing with message: ${commitMessage}`);
        const hash = await this.gitOps.commitChanges(commitMessage);
        console.log(`Commit created: ${hash}`);
        return { commitHash: hash };
      } catch (e: any) {
        return { error: `Failed to commit: ${e.message}` };
      }
    });

    // Node 7: Build and Test
    workflow.addNode("build_and_test", async (state: JulesAgentState) => {
      console.log("Step: Building and Testing");
      if (state.error) return {};
      
      try {
        const build = await this.codeExecutor.buildProject();
        console.log('Build completed successfully');
        return { buildOutput: build };
      } catch (e: any) {
        return { error: `Build/Test failed: ${e.message}` };
      }
    });

    // Define edges
    workflow.addEdge("get_source" as any, "create_branch" as any);
    workflow.addEdge("create_branch" as any, "create_session" as any);
    workflow.addEdge("create_session" as any, "poll_changeset" as any);
    workflow.addEdge("poll_changeset" as any, "apply_patches" as any);
    workflow.addEdge("apply_patches" as any, "commit_changes" as any);
    workflow.addEdge("commit_changes" as any, "build_and_test" as any);
    workflow.addEdge("build_and_test" as any, END);

    workflow.addEdge(START, "get_source" as any);

    this.workflow = workflow.compile();
  }

  async run(input: { prompt: string; title?: string; targetFile?: string }) {
    const result = await this.workflow.invoke({
      prompt: input.prompt,
      title: input.title,
      targetFile: input.targetFile || "app/page.tsx"
    });
    return result;
  }
}
