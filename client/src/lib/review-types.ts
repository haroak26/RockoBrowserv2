export type SeverityKey = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type SeverityCounts = Record<SeverityKey, number>;

export const SEVERITY_ORDER: SeverityKey[] = ['critical', 'high', 'medium', 'low', 'info'];

export const SEVERITY_META: Record<SeverityKey, { label: string; color: string }> = {
  critical: { label: 'Critical', color: '#ef4444' },
  high: { label: 'High', color: '#f97316' },
  medium: { label: 'Medium', color: '#f59e0b' },
  low: { label: 'Low', color: '#0ea5e9' },
  info: { label: 'Info', color: '#94a3b8' },
};

export function emptySeverity(): SeverityCounts {
  return { critical: 0, high: 0, medium: 0, low: 0, info: 0 };
}

export function severityTotal(counts: SeverityCounts): number {
  return SEVERITY_ORDER.reduce((sum, key) => sum + counts[key], 0);
}

export type RunStatus =
  | 'queued'
  | 'preparing'
  | 'indexing'
  | 'planning'
  | 'reviewing'
  | 'verifying'
  | 'sandboxing'
  | 'fixing'
  | 'publishing'
  | 'summarizing'
  | 'done'
  | 'error'
  | 'cancelled';

export interface ReviewQueueItem {
  id: string;
  title: string;
  repository: string | null;
  number: number | null;
  author: string | null;
  status: string;
  findings: number;
  severity: SeverityCounts;
  createdAt: string;
}

export interface ActivityDay {
  date: string;
  count: number;
}

export interface CategoryCount {
  category: string;
  count: number;
}

export interface RepoAnalyticsRow {
  id: string;
  repository: string;
  reviews: number;
  open: number;
  fixed: number;
  fixRate: number;
}

export interface AnalyticsSummary {
  reviews: number;
  reviews7d: number;
  findings: number;
  findings7d: number;
  fixRate: number;
  perReview: number;
}

export interface AnalyticsOverview {
  summary: AnalyticsSummary;
  openSeverity: SeverityCounts;
  byCategory: CategoryCount[];
  activity: ActivityDay[];
  repos: RepoAnalyticsRow[];
}

export type FindingStatus = 'open' | 'fixed' | 'dismissed' | string;

export interface FindingDetail {
  id: string;
  runId: string;
  repositoryId: string | null;
  repository: string | null;
  findingKey: string;
  path: string | null;
  line: number | null;
  category: string | null;
  severity: string | null;
  verdict: string | null;
  confidence: number;
  title: string;
  detail: string | null;
  status: FindingStatus;
  createdAt: string;
}

export type ActivityKind =
  | 'review_started'
  | 'review_completed'
  | 'review_failed'
  | 'finding_fixed'
  | 'finding_dismissed'
  | 'rule_added'
  | 'learning_added'
  | 'member_joined'
  | 'repo_connected';

export interface ActivityEvent {
  id: string;
  kind: ActivityKind;
  actor: string;
  text: string;
  repository: string | null;
  createdAt: string;
}
