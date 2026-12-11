/** One-time milestone shown when a workspace gets its first confirmed member. */
export type FirstMemberCelebration = {
  projectId: string;
  projectName: string;
  projectSlug: string;
  memberCount: number;
  firstMemberAt: string;
};
