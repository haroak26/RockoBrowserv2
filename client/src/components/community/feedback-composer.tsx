import type { CSSProperties, Ref } from 'react';
import { Composer } from '@/components/community/Composer';
import type { DemoAttachment } from '@/lib/community-demo';
import { cn } from '@/lib/utils';

/**
 * Feedback composer, the comment composer used across community feeds,
 * renamed and pre-configured for the embeddable feedback widget: attachment
 * uploads and the stack chip are enabled, Enter sends. The composer styles
 * itself from the community `--c-*` variables, so they are mapped onto the
 * app's design tokens here to render correctly outside a community page.
 */
export const FEEDBACK_THEME = {
  '--c-bg': 'hsl(var(--background))',
  '--c-panel': 'hsl(var(--card-fill))',
  '--c-surface': 'hsl(var(--surface-hover))',
  '--c-fg': 'hsl(var(--foreground))',
  '--c-muted': 'hsl(var(--fg-muted))',
  '--c-faint': 'hsl(var(--fg-faint))',
  '--c-border': 'hsl(var(--border))',
  '--c-border-strong': 'hsl(var(--border-strong))',
  '--c-button': 'hsl(var(--brand))',
  '--c-button-contrast': 'hsl(var(--brand-foreground))',
  '--c-shadow-card': '0 1px 2px rgba(0, 0, 0, 0.04)',
  '--c-shadow-lift': '0 4px 20px -10px rgba(0, 0, 0, 0.16)',
} as CSSProperties;

export function FeedbackComposer({
  value,
  onChange,
  onSubmit,
  placeholder,
  title,
  onTitleChange,
  titlePlaceholder,
  attachments,
  onAttachFiles,
  onRemoveAttachment,
  tags,
  tag,
  tagColor,
  onTagChange,
  allowAnonymous,
  identity,
  onIdentityChange,
  rows = 4,
  inputRef,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  /** Feed-post title shown above the message, split off by a divider. */
  title?: string;
  onTitleChange?: (value: string) => void;
  titlePlaceholder?: string;
  attachments?: DemoAttachment[];
  onAttachFiles?: (files: File[]) => void;
  onRemoveAttachment?: (id: string) => void;
  /** Stacks shown in the chip picker. Hidden when omitted. */
  tags?: string[];
  tag?: string;
  tagColor?: string;
  onTagChange?: (tag: string) => void;
  /** Whether the community lets people hide their name. */
  allowAnonymous?: boolean;
  identity?: "me" | "anon";
  onIdentityChange?: (identity: "me" | "anon") => void;
  rows?: number;
  inputRef?: Ref<HTMLTextAreaElement>;
  className?: string;
}) {
  return (
    <div className={cn(className)} style={FEEDBACK_THEME}>
      <Composer
        value={value}
        onChange={onChange}
        onSubmit={onSubmit}
        placeholder={placeholder ?? 'Share your feedback…'}
        submitLabel="Send feedback"
        rows={rows}
        size="xs"
        submitOnEnter
        allowAttachments
        title={title}
        onTitleChange={onTitleChange}
        titlePlaceholder={titlePlaceholder}
        allowAnonymous={allowAnonymous}
        identity={identity}
        onIdentityChange={onIdentityChange}
        attachments={attachments}
        onAttachFiles={onAttachFiles}
        onRemoveAttachment={onRemoveAttachment}
        tags={tags}
        tag={tag}
        tagColor={tagColor}
        onTagChange={onTagChange}
        footerClassName="gap-1.5 p-2"
        tagChipClassName="h-7 px-2.5"
        inputRef={inputRef}
      />
    </div>
  );
}
