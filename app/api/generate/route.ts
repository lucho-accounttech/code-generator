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
    // According to Jules API docs: https://jules.google/docs/api/reference/authentication
    // Jules API uses API keys via x-goog-api-key header
    if (!process.env.JULES_API_KEY) {
      return NextResponse.json(
        { 
          error: 'JULES_API_KEY not configured. Please set it in your .env.local file.\n' +
                 'Get your API key from: https://jules.google.com/settings'
        },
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
