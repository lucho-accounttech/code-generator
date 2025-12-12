# Integration Plan: Jules API with Sessions

## Executive Summary

This document details the work plan to refactor the CodeGenerator project to use **Jules API** instead of OpenAI. Jules API uses an asynchronous session-based model that requires significant architectural changes, but allows working directly with Git repositories and automatically creating branches.

**Status**: ✅ Feasible  
**Complexity**: High  
**Estimated Time**: 2-3 weeks  
**Risk**: Medium-High (API in alpha, possible changes)

---

## 1. Feasibility Analysis

### 1.1 Key Architectural Differences

| Aspect | Current Implementation (OpenAI) | Jules API |
|--------|----------------------------------|-----------|
| **Communication model** | Synchronous - immediate response | Asynchronous - requires polling |
| **Code generation** | Direct plain text | Git patches (unidiff format) |
| **Workflow** | Prompt → Code → Write file | Session → Activities → Extract patches |
| **Branch management** | Created locally with simple-git | Can be created in connected repository |
| **Response time** | 5-30 seconds | 2-10 minutes (variable) |
| **LangChain integration** | Native (`ChatOpenAI`) | Not available (requires custom implementation) |
| **Response format** | Complete code | Unidiff patches that must be applied |

### 1.2 Advantages of Jules API

✅ **Direct repository work**: Jules can work directly with connected Git repositories  
✅ **Automatic branch creation**: Can create branches in the remote repository  
✅ **Structured patches**: Changes come as standard Git patches  
✅ **Planning**: Jules can generate plans before executing changes  
✅ **Automatic Pull Requests**: Option to automatically create PRs  

### 1.3 Challenges

⚠️ **API in Alpha**: The API may change without notice  
⚠️ **Asynchronous model**: Requires implementing polling and state management  
⚠️ **No LangChain integration**: No official adapter, requires custom implementation  
⚠️ **Variable response time**: May take minutes to complete  
⚠️ **Requires connected repository**: Needs to configure source in Jules  
⚠️ **Code extraction**: Unidiff patches require additional processing  

---

## 2. Proposed Architecture

### 2.1 Flow Diagram

```
┌─────────────────┐
│  User Prompt    │
│  (Next.js UI)   │
└────────┬────────┘
         │
         ▼
┌─────────────────────────────────────┐
│     Next.js API Route               │
│     /api/generate                   │
└────────┬────────────────────────────┘
         │
         ▼
┌─────────────────────────────────────┐
│     Jules Orchestrator              │
│     (Refactored)                    │
└────────┬────────────────────────────┘
         │
         ├─► 1. Get/Create Source
         │
         ├─► 2. Create Local Branch
         │
         ├─► 3. Create Jules Session
         │
         ├─► 4. Send Message to Session
         │
         ├─► 5. Poll Activities
         │
         ├─► 6. Extract ChangeSet
         │
         ├─► 7. Apply Patches
         │
         ├─► 8. Commit Changes
         │
         └─► 9. Build & Test
```

### 2.2 New Required Components

#### 2.2.1 `JulesSessionAgent`
New agent that handles communication with Jules API:
- Create sessions
- Send messages
- Poll activities
- Extract ChangeSets from activities

#### 2.2.2 `JulesSourceManager`
Manages repository connections in Jules:
- List available sources
- Get source ID for current repository
- Verify repository connection

#### 2.2.3 `PatchProcessor`
Processes and applies unidiff patches:
- Parse unidiff patches
- Apply changes to local files
- Validate patches before applying

#### 2.2.4 `JulesOrchestrator` (Refactored)
Main orchestrator with new flow:
- Integrates all components
- Handles asynchronous states
- Implements polling with exponential backoff

---

## 3. Implementation Plan

### Phase 1: Configuration and Setup (2-3 days)

#### 1.1 Configure Environment Variables
```bash
# .env.local
JULES_API_KEY=your_jules_api_key
JULES_API_URL=https://jules.googleapis.com/v1alpha
JULES_REPO_SOURCE=  # Will be obtained dynamically
GITHUB_REPO_OWNER=  # Optional, to identify repo
GITHUB_REPO_NAME=   # Optional, to identify repo
```

#### 1.2 Install Dependencies
```bash
npm install diff patch-package
npm install --save-dev @types/diff
```

#### 1.3 Create File Structure
```
app/lib/
├── agents/
│   ├── jules-session-agent.ts    # NEW
│   ├── jules-source-manager.ts   # NEW
│   ├── patch-processor.ts        # NEW
│   ├── code-generator.ts         # MODIFY (remove OpenAI)
│   ├── git-operations.ts         # MODIFY (add methods for patches)
│   └── code-executor.ts          # NO CHANGES
└── langchain/
    └── jules-orchestrator.ts     # REFACTOR
```

### Phase 2: Core Components Implementation (5-7 days)

#### 2.1 Implement `JulesSourceManager`

**File**: `app/lib/agents/jules-source-manager.ts`

```typescript
export class JulesSourceManager {
  private apiKey: string;
  private apiUrl: string;

  constructor() {
    this.apiKey = process.env.JULES_API_KEY || '';
    this.apiUrl = process.env.JULES_API_URL || 'https://jules.googleapis.com/v1alpha';
  }

  /**
   * Lists all sources (repositories) connected to Jules
   */
  async listSources(): Promise<Source[]> {
    const response = await fetch(`${this.apiUrl}/sources`, {
      headers: {
        'x-goog-api-key': this.apiKey,
      },
    });
    
    if (!response.ok) {
      throw new Error(`Failed to list sources: ${response.statusText}`);
    }
    
    const data = await response.json();
    return data.sources || [];
  }

  /**
   * Finds the source ID for the current repository
   * Compares owner/repo with available sources
   */
  async findSourceForRepo(owner: string, repo: string): Promise<string | null> {
    const sources = await this.listSources();
    
    for (const source of sources) {
      if (source.githubRepo?.owner === owner && 
          source.githubRepo?.repo === repo) {
        return source.name; // Format: "sources/github-owner-repo"
      }
    }
    
    return null;
  }

  /**
   * Gets detailed information about a source
   */
  async getSource(sourceId: string): Promise<Source> {
    const response = await fetch(`${this.apiUrl}/${sourceId}`, {
      headers: {
        'x-goog-api-key': this.apiKey,
      },
    });
    
    if (!response.ok) {
      throw new Error(`Failed to get source: ${response.statusText}`);
    }
    
    return await response.json();
  }
}

interface Source {
  name: string;
  id: string;
  githubRepo?: {
    owner: string;
    repo: string;
    isPrivate: boolean;
    defaultBranch: {
      displayName: string;
    };
    branches: Array<{ displayName: string }>;
  };
}
```

#### 2.2 Implement `JulesSessionAgent`

**File**: `app/lib/agents/jules-session-agent.ts`

```typescript
export class JulesSessionAgent {
  private apiKey: string;
  private apiUrl: string;

  constructor() {
    this.apiKey = process.env.JULES_API_KEY || '';
    this.apiUrl = process.env.JULES_API_URL || 'https://jules.googleapis.com/v1alpha';
  }

  /**
   * Creates a new session in Jules
   */
  async createSession(params: {
    prompt: string;
    title?: string;
    sourceId: string;
    startingBranch: string;
    requirePlanApproval?: boolean;
  }): Promise<string> {
    const response = await fetch(`${this.apiUrl}/sessions`, {
      method: 'POST',
      headers: {
        'x-goog-api-key': this.apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt: params.prompt,
        title: params.title,
        sourceContext: {
          source: params.sourceId,
          githubRepoContext: {
            startingBranch: params.startingBranch,
          },
        },
        requirePlanApproval: params.requirePlanApproval || false,
      }),
    });

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Failed to create session: ${response.status} - ${error}`);
    }

    const data = await response.json();
    // Extract session ID from name (format: "sessions/1234567")
    return data.name.split('/')[1];
  }

  /**
   * Sends a message to an existing session
   */
  async sendMessage(sessionId: string, prompt: string): Promise<void> {
    const response = await fetch(
      `${this.apiUrl}/sessions/${sessionId}:sendMessage`,
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': this.apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ prompt }),
      }
    );

    if (!response.ok) {
      const error = await response.text();
      throw new Error(`Failed to send message: ${response.status} - ${error}`);
    }
  }

  /**
   * Lists activities for a session
   */
  async listActivities(
    sessionId: string,
    pageSize: number = 50
  ): Promise<Activity[]> {
    const response = await fetch(
      `${this.apiUrl}/sessions/${sessionId}/activities?pageSize=${pageSize}`,
      {
        headers: {
          'x-goog-api-key': this.apiKey,
        },
      }
    );

    if (!response.ok) {
      throw new Error(`Failed to list activities: ${response.statusText}`);
    }

    const data = await response.json();
    return data.activities || [];
  }

  /**
   * Gets a specific activity
   */
  async getActivity(sessionId: string, activityId: string): Promise<Activity> {
    const response = await fetch(
      `${this.apiUrl}/sessions/${sessionId}/activities/${activityId}`,
      {
        headers: {
          'x-goog-api-key': this.apiKey,
        },
      }
    );

    if (!response.ok) {
      throw new Error(`Failed to get activity: ${response.statusText}`);
    }

    return await response.json();
  }

  /**
   * Polls activities until finding a ChangeSet
   * Returns the ChangeSet when available
   */
  async pollForChangeSet(
    sessionId: string,
    timeout: number = 600000, // 10 minutes
    pollInterval: number = 5000 // 5 seconds
  ): Promise<ChangeSet | null> {
    const startTime = Date.now();
    let lastActivityId: string | null = null;

    while (Date.now() - startTime < timeout) {
      const activities = await this.listActivities(sessionId);
      
      // Search for ChangeSet in new activities
      for (const activity of activities) {
        if (lastActivityId && activity.id === lastActivityId) {
          break; // Already reviewed up to here
        }

        if (activity.artifacts) {
          for (const artifact of activity.artifacts) {
            if (artifact.changeSet) {
              return artifact.changeSet;
            }
          }
        }
      }

      // Update last reviewed activity
      if (activities.length > 0) {
        lastActivityId = activities[0].id;
      }

      // Check if session is complete
      const completedActivity = activities.find(
        (a) => a.description?.toLowerCase().includes('completed') ||
               a.description?.toLowerCase().includes('failed')
      );

      if (completedActivity) {
        // If completed without ChangeSet, return null
        return null;
      }

      // Wait before next poll
      await new Promise((resolve) => setTimeout(resolve, pollInterval));
    }

    throw new Error('Timeout waiting for ChangeSet');
  }
}

interface Activity {
  name: string;
  id: string;
  originator: string;
  description?: string;
  createTime: string;
  artifacts?: Array<{
    changeSet?: ChangeSet;
  }>;
}

interface ChangeSet {
  source: string;
  gitPatch: {
    baseCommitId: string;
    unidiffPatch: string;
    suggestedCommitMessage: string;
  };
}
```

#### 2.3 Implement `PatchProcessor`

**File**: `app/lib/agents/patch-processor.ts`

```typescript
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
        try {
          await execAsync(`git apply --3way ${patchFile}`, {
            cwd: this.workingDir,
          });
          console.log('Patch applied with 3-way merge');
        } catch (retryError: any) {
          throw new Error(
            `Failed to apply patch: ${retryError.message}\n` +
            `Patch content:\n${unidiffPatch}`
          );
        }
      }
    } finally {
      // Clean up temporary file
      try {
        await fs.unlink(patchFile);
      } catch (e) {
        // Ignore errors when deleting temporary file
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
```

### Phase 3: Orchestrator Refactoring (3-4 days)

#### 3.1 New `JulesOrchestrator`

**File**: `app/lib/langchain/jules-orchestrator.ts`

```typescript
import { StateGraph, END, START } from "@langchain/langgraph";
import { JulesSessionAgent } from "../agents/jules-session-agent";
import { JulesSourceManager } from "../agents/jules-source-manager";
import { PatchProcessor } from "../agents/patch-processor";
import { GitOperationsAgent } from "../agents/git-operations";
import { CodeExecutorAgent } from "../agents/code-executor";
import * as fs from 'fs/promises';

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
        // TODO: Get owner/repo from current repository
        // For now, use environment variable or detect automatically
        const owner = process.env.GITHUB_REPO_OWNER || 'default-owner';
        const repo = process.env.GITHUB_REPO_NAME || 'default-repo';
        
        const sourceId = await this.sourceManager.findSourceForRepo(owner, repo);
        
        if (!sourceId) {
          throw new Error(
            `Repository ${owner}/${repo} not found in Jules sources. ` +
            `Please connect the repository in Jules first.`
          );
        }
        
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
        return { branchName };
      } catch (e: any) {
        return { error: `Failed to create branch: ${e.message}` };
      }
    });

    // Node 3: Create Jules Session
    workflow.addNode("create_session", async (state: JulesAgentState) => {
      console.log("Step: Creating Jules Session");
      if (state.error) return {};
      
      try {
        // Get current branch
        const currentBranch = await this.gitOps.getCurrentBranch();
        
        const sessionId = await this.sessionAgent.createSession({
          prompt: state.prompt,
          title: state.title,
          sourceId: state.sourceId!,
          startingBranch: currentBranch,
          requirePlanApproval: false,
        });
        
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
        const changeSet = await this.sessionAgent.pollForChangeSet(
          state.sessionId!,
          600000, // 10 minutes timeout
          5000    // Poll every 5 seconds
        );
        
        if (!changeSet) {
          return { error: 'No ChangeSet found in session activities' };
        }
        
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
        const isValid = await this.patchProcessor.validatePatch(unidiffPatch);
        if (!isValid) {
          return { error: 'Patch validation failed' };
        }
        
        // Apply patch
        await this.patchProcessor.applyPatch(unidiffPatch);
        
        // Get list of modified files
        const modifiedFiles = this.patchProcessor.parsePatchFiles(unidiffPatch);
        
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
        
        const hash = await this.gitOps.commitChanges(commitMessage);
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
        return { buildOutput: build };
      } catch (e: any) {
        return { error: `Build/Test failed: ${e.message}` };
      }
    });

    // Definir edges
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
```

### Phase 4: API Route Update (1 day)

#### 4.1 Modify `app/api/generate/route.ts`

```typescript
import { JulesOrchestrator } from '@/app/lib/langchain/jules-orchestrator';
import { NextResponse } from 'next/server';

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { prompt, title, targetFile } = body;

    if (!prompt) {
      return NextResponse.json(
        { error: 'Prompt is required' },
        { status: 400 }
      );
    }

    // Verify that JULES_API_KEY is configured
    if (!process.env.JULES_API_KEY) {
      return NextResponse.json(
        { error: 'JULES_API_KEY not configured' },
        { status: 500 }
      );
    }

    const orchestrator = new JulesOrchestrator();
    const result = await orchestrator.run({ prompt, title, targetFile });

    if (result.error) {
      return NextResponse.json(
        { error: result.error },
        { status: 500 }
      );
    }

    return NextResponse.json({
      message: 'Processing complete',
      data: {
        sessionId: result.sessionId,
        branchName: result.branchName,
        commitHash: result.commitHash,
        appliedFiles: result.appliedFiles,
        buildOutput: result.buildOutput,
      },
      status: 'success'
    });
  } catch (error: any) {
    console.error('Error processing request:', error);
    return NextResponse.json(
      { error: error.message || 'Internal server error' },
      { status: 500 }
    );
  }
}
```

### Phase 5: UI Update (2-3 days)

#### 5.1 Improvements in `app/page.tsx`

- **Progress indicator**: Show polling status
- **Asynchronous handling**: Update UI while processing
- **Session information**: Display sessionId and status
- **Error handling**: Improve error messages

```typescript
// Example improvements in handleSubmit
const [progress, setProgress] = useState<string>('');

const handleSubmit = async (e: React.FormEvent) => {
  e.preventDefault();
  setIsSubmitting(true);
  setProgress('Creating session...');

  try {
    const response = await fetch('/api/generate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(formData),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || 'Something went wrong');
    }

    // Show session information
    alert(
      `Success!\n` +
      `Session ID: ${data.data.sessionId}\n` +
      `Branch: ${data.data.branchName}\n` +
      `Files modified: ${data.data.appliedFiles?.length || 0}`
    );
  } catch (error: any) {
    console.error('Error:', error);
    alert(`Error: ${error.message}`);
  } finally {
    setIsSubmitting(false);
    setProgress('');
  }
};
```

---

## 4. Considerations and Risks

### 4.1 Technical Risks

| Risk | Probability | Impact | Mitigation |
|------|-------------|--------|------------|
| API in Alpha changes | Medium | High | Implement versioning, keep documentation updated |
| Polling timeout | Medium | Medium | Implement configurable timeout, notify user |
| Patches not applicable | Low | High | Validate patches before applying, automatic rollback |
| Repository not connected | High | High | Verify connection at start, configuration guide |
| Rate limiting | Medium | Medium | Implement retry with exponential backoff |

### 4.2 Known Limitations

- ⚠️ **Variable response time**: Jules may take minutes to generate changes
- ⚠️ **Requires connected repository**: Does not work with unconnected local repositories
- ⚠️ **Patches may fail**: If the codebase changed, patches may not apply
- ⚠️ **No fine control**: Cannot specify exactly which files to modify

### 4.3 Future Improvements

- 🔄 **WebSockets**: For real-time progress updates
- 📊 **Dashboard**: Show session history and changes
- 🔍 **Change preview**: Show diff before applying
- 🎯 **File filtering**: Allow specifying target files
- 🔄 **Automatic rollback**: If build fails, revert changes

---

## 5. Testing and Validation

### 5.1 Test Cases

1. **Case 1: Simple component modification**
   - Prompt: "Add a phone field to the form"
   - Verify: Patch applied, successful build, commit created

2. **Case 2: Multiple files**
   - Prompt: "Add authentication with login and register pages"
   - Verify: Multiple patches, all applied correctly

3. **Case 3: Timeout**
   - Prompt: "Refactor entire codebase"
   - Verify: Timeout handling, appropriate error message

4. **Case 4: Repository not connected**
   - Verify: Clear error, instructions to connect

5. **Case 5: Patch not applicable**
   - Manually modify code before applying patch
   - Verify: Validation error, corrupted patch not applied

### 5.2 Validation Checklist

- [ ] Source ID is obtained correctly
- [ ] Branch is created before session
- [ ] Session is created successfully
- [ ] Polling finds ChangeSet
- [ ] Patches are applied correctly
- [ ] Commit is created with suggested message
- [ ] Build passes after applying changes
- [ ] Errors are handled appropriately
- [ ] UI displays progress correctly

---

## 6. Estimated Timeline

| Phase | Tasks | Time | Dependencies |
|-------|-------|------|--------------|
| **Phase 1** | Setup and configuration | 2-3 days | - |
| **Phase 2** | Core components | 5-7 days | Phase 1 |
| **Phase 3** | Orchestrator refactoring | 3-4 days | Phase 2 |
| **Phase 4** | API update | 1 day | Phase 3 |
| **Phase 5** | UI update | 2-3 days | Phase 4 |
| **Testing** | Testing and validation | 2-3 days | Phase 5 |
| **Total** | | **15-21 days** | |

---

## 7. Next Steps

1. ✅ **Review and approve this plan**
2. 🔑 **Obtain Jules API credentials**
3. 🔗 **Connect repository to Jules** (if not connected)
4. 📦 **Install dependencies** (Phase 1)
5. 🏗️ **Implement components** (Phase 2-3)
6. 🧪 **Exhaustive testing** (Phase 5)
7. 🚀 **Deploy and monitoring**

---

## 8. References

- [Jules API Documentation](https://jules.google/docs/api/reference/overview)
- [Jules API Sessions](https://jules.google/docs/api/reference/sessions)
- [Jules API Activities](https://jules.google/docs/api/reference/activities)
- [Git Patch Format](https://git-scm.com/docs/git-format-patch)

---

**Last updated**: 2025-01-XX  
**Plan version**: 1.0  
**Status**: Pending approval
