import { getAuthHeaders } from '../auth/google-auth';

export class JulesSessionAgent {
  private apiUrl: string;

  constructor() {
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
    const headers = getAuthHeaders();
    
    const response = await fetch(`${this.apiUrl}/sessions`, {
      method: 'POST',
      headers: {
        ...headers,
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
    const sessionName = data.name || '';
    return sessionName.split('/').pop() || sessionName;
  }

  /**
   * Lists all sessions
   */
  async listSessions(pageSize: number = 50): Promise<Session[]> {
    const headers = getAuthHeaders();
    
    const response = await fetch(
      `${this.apiUrl}/sessions?pageSize=${pageSize}`,
      {
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to list sessions: ${response.status} ${response.statusText} - ${errorText}`);
    }

    const data = await response.json();
    return data.sessions || [];
  }

  /**
   * Gets a specific session by ID
   */
  async getSession(sessionId: string): Promise<Session> {
    const headers = getAuthHeaders();
    
    const response = await fetch(
      `${this.apiUrl}/sessions/${sessionId}`,
      {
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to get session: ${response.status} ${response.statusText} - ${errorText}`);
    }

    return await response.json();
  }

  /**
   * Finds an active session that matches the given criteria
   * Returns null if no matching active session is found
   */
  async findActiveSession(sourceId: string, branch?: string): Promise<Session | null> {
    try {
      const sessions = await this.listSessions(20); // Check last 20 sessions
      
      // Active states that can be reused
      const activeStates = [
        'QUEUED',
        'PLANNING',
        'AWAITING_PLAN_APPROVAL',
        'AWAITING_USER_FEEDBACK',
        'IN_PROGRESS',
        'PAUSED'
      ];

      // Find active sessions matching the source
      for (const session of sessions) {
        if (
          activeStates.includes(session.state || '') &&
          session.sourceContext?.source === sourceId
        ) {
          // If branch is specified, check if it matches
          if (!branch || session.sourceContext?.githubRepoContext?.startingBranch === branch) {
            return session;
          }
        }
      }

      return null;
    } catch (error: any) {
      console.warn(`Failed to check for existing sessions: ${error.message}`);
      return null; // Don't fail if we can't check, just create new session
    }
  }

  /**
   * Sends a message to an existing session
   */
  async sendMessage(sessionId: string, prompt: string): Promise<void> {
    const headers = getAuthHeaders();
    
    const response = await fetch(
      `${this.apiUrl}/sessions/${sessionId}:sendMessage`,
      {
        method: 'POST',
        headers: {
          ...headers,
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
    const headers = getAuthHeaders();
    
    const response = await fetch(
      `${this.apiUrl}/sessions/${sessionId}/activities?pageSize=${pageSize}`,
      {
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to list activities: ${response.status} ${response.statusText} - ${errorText}`);
    }

    const data = await response.json();
    return data.activities || [];
  }

  /**
   * Gets a specific activity
   */
  async getActivity(sessionId: string, activityId: string): Promise<Activity> {
    const headers = getAuthHeaders();
    
    const response = await fetch(
      `${this.apiUrl}/sessions/${sessionId}/activities/${activityId}`,
      {
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to get activity: ${response.status} ${response.statusText} - ${errorText}`);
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
    let consecutiveEmptyPolls = 0;
    let consecutive404Errors = 0;
    const maxEmptyPolls = 3;
    const max404Errors = 10; // Allow some 404s initially as session initializes

    // Wait a bit after session creation before starting to poll
    console.log('Waiting for session to initialize...');
    await new Promise((resolve) => setTimeout(resolve, 3000)); // 3 second initial delay

    while (Date.now() - startTime < timeout) {
      try {
        const activities = await this.listActivities(sessionId);
        consecutive404Errors = 0; // Reset 404 counter on success
        
        // Search for ChangeSet in new activities
        for (const activity of activities) {
          if (lastActivityId && activity.id === lastActivityId) {
            break; // Already reviewed up to here
          }

          if (activity.artifacts) {
            for (const artifact of activity.artifacts) {
              if (artifact.changeSet) {
                console.log(`ChangeSet found in activity ${activity.id}`);
                return artifact.changeSet;
              }
            }
          }
        }

        // Update last reviewed activity
        if (activities.length > 0) {
          lastActivityId = activities[0].id;
          consecutiveEmptyPolls = 0;
          console.log(`Found ${activities.length} activity/activities, latest: ${activities[0].id}`);
        } else {
          consecutiveEmptyPolls++;
          console.log(`No activities yet (empty poll ${consecutiveEmptyPolls}/${maxEmptyPolls})`);
        }

        // Check if session is complete
        const completedActivity = activities.find(
          (a) => a.description?.toLowerCase().includes('completed') ||
                 a.description?.toLowerCase().includes('failed') ||
                 a.description?.toLowerCase().includes('error')
        );

        if (completedActivity) {
          console.log(`Session completed with status: ${completedActivity.description}`);
          // If completed without ChangeSet, return null
          return null;
        }

        // If we've had multiple empty polls, the session might be stuck
        if (consecutiveEmptyPolls >= maxEmptyPolls) {
          console.log('Multiple empty polls detected, checking session status...');
        }

        // Wait before next poll
        await new Promise((resolve) => setTimeout(resolve, pollInterval));
      } catch (error: any) {
        // Handle 404 errors specially - session might still be initializing
        if (error.message.includes('404') || error.message.includes('NOT_FOUND')) {
          consecutive404Errors++;
          if (consecutive404Errors > max404Errors) {
            throw new Error(
              `Session ${sessionId} not found after ${max404Errors} attempts. ` +
              `The session may not exist or the session ID format is incorrect.`
            );
          }
          console.log(
            `Session not ready yet (404 error ${consecutive404Errors}/${max404Errors}), ` +
            `waiting before retry...`
          );
          // Wait a bit longer on 404 errors
          await new Promise((resolve) => setTimeout(resolve, pollInterval * 2));
        } else {
          console.error(`Error during polling: ${error.message}`);
          // For other errors, continue polling but with normal interval
          await new Promise((resolve) => setTimeout(resolve, pollInterval));
        }
      }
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

interface Session {
  name: string;
  id?: string;
  title?: string;
  state?: string;
  createTime?: string;
  updateTime?: string;
  sourceContext?: {
    source: string;
    githubRepoContext?: {
      startingBranch: string;
    };
  };
}
