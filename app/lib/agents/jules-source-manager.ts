import { getAuthHeaders } from '../auth/google-auth';

export class JulesSourceManager {
  private apiUrl: string;

  constructor() {
    this.apiUrl = process.env.JULES_API_URL || 'https://jules.googleapis.com/v1alpha';
  }

  /**
   * Lists all sources (repositories) connected to Jules
   */
  async listSources(): Promise<Source[]> {
    const headers = getAuthHeaders();
    
    const response = await fetch(`${this.apiUrl}/sources`, {
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to list sources: ${response.status} ${response.statusText} - ${errorText}`);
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
    const headers = getAuthHeaders();
    
    const response = await fetch(`${this.apiUrl}/${sourceId}`, {
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
    });
    
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Failed to get source: ${response.status} ${response.statusText} - ${errorText}`);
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
