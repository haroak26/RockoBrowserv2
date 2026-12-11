import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Check, Copy } from "lucide-react";
import type { IconType } from "react-icons";
import {
  FaFacebook,
  FaHackerNews,
  FaLinkedin,
  FaReddit,
  FaThreads,
  FaXTwitter,
} from "react-icons/fa6";
import { SiIndiehackers } from "react-icons/si";
import { Button } from "@/components/button";
import { ModalCard } from "@/components/ds";
import { useToast } from "@/hooks/use-toast";

type ShareTarget = {
  id: string;
  label: string;
  hintKey: string;
  icon: IconType;
  color: string;
  href: (url: string, text: string) => string;
  copyCaption?: boolean;
};

const TARGETS: ShareTarget[] = [
  {
    id: "x",
    label: "X",
    hintKey: "details.shareDialog.xHint",
    icon: FaXTwitter,
    color: "#000000",
    href: (_url, text) => `https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`,
  },
  {
    id: "threads",
    label: "Threads",
    hintKey: "details.shareDialog.threadsHint",
    icon: FaThreads,
    color: "#000000",
    href: (_url, text) => `https://www.threads.net/intent/post?text=${encodeURIComponent(text)}`,
  },
  {
    id: "linkedin",
    label: "LinkedIn",
    hintKey: "details.shareDialog.linkedinHint",
    icon: FaLinkedin,
    color: "#0A66C2",
    href: (url) =>
      `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(url)}`,
  },
  {
    id: "hacker-news",
    label: "Hacker News",
    hintKey: "details.shareDialog.hackerNewsHint",
    icon: FaHackerNews,
    color: "#FF6600",
    href: (url, text) =>
      `https://news.ycombinator.com/submitlink?u=${encodeURIComponent(url)}&t=${encodeURIComponent(text)}`,
  },
  {
    id: "indie-hackers",
    label: "Indie Hackers",
    hintKey: "details.shareDialog.indieHackersHint",
    icon: SiIndiehackers,
    color: "#0E2439",
    href: () => "https://www.indiehackers.com/new-post",
    copyCaption: true,
  },
  {
    id: "reddit",
    label: "Reddit",
    hintKey: "details.shareDialog.redditHint",
    icon: FaReddit,
    color: "#FF4500",
    href: (url, text) =>
      `https://www.reddit.com/submit?url=${encodeURIComponent(url)}&title=${encodeURIComponent(text)}`,
  },
  {
    id: "facebook",
    label: "Facebook",
    hintKey: "details.shareDialog.facebookHint",
    icon: FaFacebook,
    color: "#1877F2",
    href: (url) =>
      `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`,
  },
];

export function StackShareDialog({
  open,
  onClose,
  launchTitle,
  url,
}: {
  open: boolean;
  onClose: () => void;
  launchTitle: string;
  url: string;
}) {
  const { t } = useTranslation();
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) setCopied(false);
  }, [open]);

  const postText = t("details.shareDialog.postText", { title: launchTitle, url });

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      toast({ title: t("details.shareDialog.copyError"), variant: "destructive" });
    }
  };

  const copyPost = async () => {
    try {
      await navigator.clipboard.writeText(postText);
      toast({
        title: t("details.shareDialog.postCopied"),
        description: t("details.shareDialog.postCopiedDesc"),
      });
    } catch {
      toast({ title: t("details.shareDialog.copyError"), variant: "destructive" });
    }
  };

  return (
    <ModalCard
      open={open}
      onClose={onClose}
      size="md"
      title={t("details.shareDialog.title")}
      description={t("details.shareDialog.subtitle")}
    >
      <div className="space-y-5">
        <div className="rounded-[12px] border border-border bg-surface-subtle/40 p-3">
          <p className="text-[10.5px] font-medium uppercase tracking-[0.12em] text-fg-subtle">
            {t("details.shareDialog.linkLabel")}
          </p>
          <div className="mt-2 flex items-center gap-2">
            <p
              className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-foreground"
              title={url}
            >
              {url}
            </p>
            <Button
              design={copied ? "pill-secondary" : "pill"}
              size="xs"
              type="button"
              icon={copied ? Check : Copy}
              onClick={() => void copyLink()}
            >
              {copied ? t("details.shareDialog.copied") : t("details.shareDialog.copyLink")}
            </Button>
          </div>
        </div>

        <div>
          <p className="text-[10.5px] font-medium uppercase tracking-[0.12em] text-fg-subtle">
            {t("details.shareDialog.shareTo")}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            {TARGETS.map((target) => (
              <a
                key={target.id}
                href={target.href(url, postText)}
                target="_blank"
                rel="noreferrer"
                title={t(target.hintKey)}
                onClick={() => {
                  if (target.copyCaption) void copyPost();
                }}
                className="inline-flex h-9 items-center gap-2 rounded-full border border-border bg-background px-3 text-[12px] font-medium text-foreground no-underline transition-colors hover:border-border-strong hover:bg-surface-hover"
              >
                <target.icon size={14} aria-hidden style={{ color: target.color }} />
                {target.label}
              </a>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void copyPost()}
          className="inline-flex items-center gap-1.5 text-[12px] font-medium text-fg-muted transition-colors hover:text-foreground"
        >
          <Copy size={12} />
          {t("details.shareDialog.copyPost")}
        </button>
      </div>
    </ModalCard>
  );
}
