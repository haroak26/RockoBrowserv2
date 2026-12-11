import { MarkdownText } from "../MarkdownText";
import type { ChatSource } from "../chat-data";
import { DossierView } from "./DossierView";
import { MessageView } from "./MessageView";
import { WritingView } from "./WritingView";

export type AnswerRenderer =
  | "markdown"
  | "dossier"
  | "matrix"
  | "guide"
  | "message"
  | "writing";

export function AnswerBody({
  text,
  renderer,
  sources = [],
  allowedImageUrls = [],
  streaming = false,
}: {
  text: string;
  renderer?: string;
  sources?: ChatSource[];
  allowedImageUrls?: string[];
  streaming?: boolean;
}) {
  if (!text.trim()) return null;
  if (renderer === "dossier") {
    return (
      <DossierView
        text={text}
        sources={sources}
        allowedImageUrls={allowedImageUrls}
        streaming={streaming}
      />
    );
  }
  if (renderer === "message") {
    return (
      <MessageView
        text={text}
        sources={sources}
        allowedImageUrls={allowedImageUrls}
      />
    );
  }
  if (renderer === "writing") {
    return <WritingView text={text} streaming={streaming} />;
  }
  return (
    <MarkdownText
      text={text}
      allowedImageUrls={allowedImageUrls}
      sources={sources}
    />
  );
}
