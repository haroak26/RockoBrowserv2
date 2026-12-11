import { FaFacebook, FaHackerNews, FaLinkedin, FaReddit, FaThreads, FaXTwitter } from "react-icons/fa6";
import { SiIndiehackers } from "react-icons/si";
import type { IconType } from "react-icons";
import { useToast } from "@/hooks/use-toast";
import { TextButton } from "@/components/text-button";
import { cn } from "@/lib/utils";

type ShareTarget = {
  id: string;
  label: string;
  hint: string;
  icon: IconType;
  /** Official brand colour for the company mark. */
  color: string;
  href: string;
  /** Networks without a prefilled compose URL get the caption on the clipboard. */
  copyCaption?: boolean;
};

function buildShareTargets(shareText: string, shareUrl: string): ShareTarget[] {
  return [
    {
      id: "x",
      label: "X",
      hint: "Post to your timeline",
      icon: FaXTwitter,
      color: "#000000",
      href: `https://twitter.com/intent/tweet?text=${encodeURIComponent(`${shareText} ${shareUrl}`)}`,
    },
    {
      id: "threads",
      label: "Threads",
      hint: "Post to your threads",
      icon: FaThreads,
      color: "#000000",
      href: `https://www.threads.net/intent/post?text=${encodeURIComponent(`${shareText} ${shareUrl}`)}`,
    },
    {
      id: "linkedin",
      label: "LinkedIn",
      hint: "Share with your network",
      icon: FaLinkedin,
      color: "#0A66C2",
      href: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl)}`,
    },
    {
      id: "hacker-news",
      label: "Hacker News",
      hint: "Submit to the front page",
      icon: FaHackerNews,
      color: "#FF6600",
      href: `https://news.ycombinator.com/submitlink?u=${encodeURIComponent(shareUrl)}&t=${encodeURIComponent(shareText)}`,
    },
    {
      id: "indie-hackers",
      label: "Indie Hackers",
      hint: "Start a founder discussion",
      icon: SiIndiehackers,
      color: "#0E2439",
      href: "https://www.indiehackers.com/new-post",
      copyCaption: true,
    },
    {
      id: "reddit",
      label: "Reddit",
      hint: "Share to community",
      icon: FaReddit,
      color: "#FF4500",
      href: `https://www.reddit.com/submit?url=${encodeURIComponent(shareUrl)}&title=${encodeURIComponent(shareText)}`,
    },
    {
      id: "facebook",
      label: "Facebook",
      hint: "Share to your feed",
      icon: FaFacebook,
      color: "#1877F2",
      href: `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(shareUrl)}`,
    },
  ];
}

export function ShareTargetRows({
  shareText,
  shareUrl,
  enabled = true,
}: {
  shareText: string;
  shareUrl: string;
  enabled?: boolean;
}) {
  const { toast } = useToast();
  const targets = buildShareTargets(shareText, shareUrl);

  const copyCaption = async () => {
    try {
      await navigator.clipboard.writeText(`${shareText} ${shareUrl}`);
      toast({
        title: "Post copied",
        description: "Paste it into your Indie Hackers post.",
      });
    } catch {}
  };

  return (
    <div className="divide-y divide-[hsl(var(--card-divider))]">
      {targets.map((target) => (
        <div
          key={target.id}
          className={cn(
            "group flex items-center gap-3 py-[12px] pl-2 pr-3 transition-colors",
            enabled ? "hover:bg-surface-hover/50" : "opacity-50",
          )}
        >
          <a
            href={target.href}
            target="_blank"
            rel="noreferrer"
            aria-disabled={!enabled}
            onClick={(event) => {
              if (!enabled) {
                event.preventDefault();
                return;
              }
              if (target.copyCaption) void copyCaption();
            }}
            className={cn(
              "flex min-w-0 flex-1 items-center gap-3 no-underline",
              !enabled && "pointer-events-none",
            )}
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[12px] bg-surface-hover">
              <target.icon size={20} aria-hidden style={{ color: target.color }} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[13.5px] font-medium leading-tight text-fg-strong">
                {target.label}
              </span>
              <span className="mt-0.5 block truncate text-[12px] font-[450] leading-tight text-fg-warm">
                {target.hint}
              </span>
            </span>
          </a>
          <TextButton
            className="shrink-0"
            disabled={!enabled}
            onClick={() => {
              if (target.copyCaption) void copyCaption();
              window.open(target.href, "_blank", "noopener,noreferrer");
            }}
          >
            Send Post
          </TextButton>
        </div>
      ))}
    </div>
  );
}
