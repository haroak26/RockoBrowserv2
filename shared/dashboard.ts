export interface DashboardEmailHighlight {
  id: string;
  gmailMessageId: string;
  fromName: string | null;
  fromEmail: string | null;
  subject: string | null;
  snippet: string | null;
  receivedAt: string | null;
  importance: number;
  needsReview: boolean;
  category: string | null;
  reason: string | null;
  suggestedAction: string | null;
  url: string | null;
}

export interface DashboardCalendarAttendee {
  name?: string;
  email?: string;
}

export interface DashboardCalendarEvent {
  id: string;
  title: string;
  start: string;
  end: string | null;
  allDay: boolean;
  location: string | null;
  meetUrl: string | null;
  attendees: DashboardCalendarAttendee[];
  url: string | null;
}

export interface DashboardSuggestion {
  id: string;
  label: string;
  reason: string;
  prompt: string;
  targetType?: "email" | "event";
  targetId?: string;
}

export interface AccountOverview {
  gmailConnected: boolean;
  calendarConnected: boolean;
  emails: DashboardEmailHighlight[];
  events: DashboardCalendarEvent[];
  suggestions: DashboardSuggestion[];
  lastUpdated: string | null;
  gmailSyncing: boolean;
  calendarSyncing: boolean;
  error?: string;
}
