import { FeedbackWidget } from '@/components/community/feedback-widget';
import type {
  WidgetContent,
  WidgetJoinWaitlist,
  WidgetLauncherIcon,
  WidgetLauncherMode,
} from '@shared/widget';

/**
 * Interactive preview of the real feedback widget, framed inside a mock host
 * page so reviewers can see how the embed sits on a customer's site. Every
 * prop mirrors a widget setting, so the dashboard can drive it with the live
 * draft: edit the title, subtitle, placeholder or accent and the preview
 * reflects it immediately. Content and Join options come from the same API
 * payload the embed uses. The widget itself lives in ./feedback-widget.tsx.
 */
export function FeedbackWidgetPreview({
  title,
  subtitle,
  placeholder,
  accentColor,
  hideBranding,
  logoUrl,
  projectName,
  launcherMode,
  launcherIcon,
  content,
  joinWaitlists,
  demo = false,
}: {
  title?: string;
  subtitle?: string;
  placeholder?: string;
  accentColor?: string | null;
  hideBranding?: boolean;
  logoUrl?: string | null;
  projectName?: string;
  launcherMode?: WidgetLauncherMode;
  launcherIcon?: WidgetLauncherIcon;
  content?: WidgetContent;
  joinWaitlists?: WidgetJoinWaitlist[];
  /** Use the built-in sample content on standalone marketing/docs surfaces. */
  demo?: boolean;
} = {}) {
  return (
    <div className="rounded-surface w-full max-w-[404px] shrink-0">
      <div className="relative h-[640px] rounded-[24px] border border-[hsl(var(--card-divider))] bg-background">
        {/* Browser chrome */}
        <div className="flex items-center gap-1.5 rounded-t-[24px] border-b border-[hsl(var(--card-divider))] bg-surface-hover/40 px-4 py-3">
          <span className="h-2 w-2 rounded-full bg-border-strong" />
          <span className="h-2 w-2 rounded-full bg-border-strong" />
          <span className="h-2 w-2 rounded-full bg-border-strong" />
          <span className="ml-2 h-5 flex-1 rounded-full bg-surface-hover" />
        </div>

        {/* Faux host page content */}
        <div aria-hidden className="space-y-3 p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <span className="h-7 w-7 rounded-full bg-surface-hover-strong" />
              <span className="h-2 w-20 rounded-full bg-surface-hover" />
            </div>
            <div className="flex items-center gap-2">
              <span className="h-2 w-10 rounded-full bg-surface-hover" />
              <span className="h-2 w-10 rounded-full bg-surface-hover" />
            </div>
          </div>
          <div className="space-y-2 pt-4">
            <div className="h-3 w-full max-w-[230px] rounded-full bg-surface-hover-strong" />
            <div className="h-2 w-full max-w-[190px] rounded-full bg-surface-hover" />
          </div>
          <div className="grid grid-cols-2 gap-3 pt-3">
            <div className="h-20 rounded-[18px] bg-surface-hover" />
            <div className="h-20 rounded-[18px] bg-surface-hover" />
          </div>
          <div className="h-2 w-full max-w-[210px] rounded-full bg-surface-hover" />
        </div>

        {/* The actual widget, interactive */}
        <div className="absolute bottom-4 right-4 z-10">
          <FeedbackWidget
            title={title}
            subtitle={subtitle}
            placeholder={placeholder}
            accentColor={accentColor}
            hideBranding={hideBranding}
            logoUrl={logoUrl}
            projectName={projectName}
            launcherMode={launcherMode}
            launcherIcon={launcherIcon}
            content={content}
            joinWaitlists={joinWaitlists}
            demo={demo}
          />
        </div>
      </div>
      <p className="mt-2 text-center text-[11px] font-medium text-fg-faint">
        Interactive preview, open it from the button
      </p>
    </div>
  );
}
