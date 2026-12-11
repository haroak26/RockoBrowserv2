export type OnboardingClientSession = {
  currentStep: string;
  profile: { displayName: string; username: string };
  project: {
    name: string;
    id: string | null;
    slug?: string | null;
    brandColor?: string | null;
    logoUrl?: string | null;
  };
  displayNameStatus?: string;
  projectStatus?: string;
};
