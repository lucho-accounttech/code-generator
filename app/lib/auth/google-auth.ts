/**
 * Gets authentication headers for Jules API requests
 * According to Jules API documentation: https://jules.google/docs/api/reference/authentication
 * Jules API uses API keys via the x-goog-api-key header
 */
export function getAuthHeaders(): Record<string, string> {
  const apiKey = process.env.JULES_API_KEY;
  
  if (!apiKey) {
    throw new Error(
      'JULES_API_KEY is required. ' +
      'Please set it in your .env.local file. ' +
      'Get your API key from: https://jules.google.com/settings'
    );
  }

  return {
    'x-goog-api-key': apiKey,
  };
}
