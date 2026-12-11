declare module "enrich-email" {
  export type EnrichedProfileGuess = {
    name?: string;
    displayName?: string;
    company?: string;
    location?: string;
    avatarUrl?: URL;
    twitterUrl?: URL;
    githubUrl?: URL;
    website?: URL;
  };

  export default function enrich(email: string): Promise<{
    guess?: EnrichedProfileGuess;
  }>;
}
