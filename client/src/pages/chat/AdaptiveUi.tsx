import { Component, memo, type ReactNode } from "react";
import { Renderer } from "@openuidev/react-lang";
import { openuiLibrary } from "@openuidev/react-ui";
import "@openuidev/react-ui/styles/index.css";
import { adaptiveUiSource } from "./adaptive-ui-detect";

export { looksLikeAdaptiveUi } from "./adaptive-ui-detect";

class AdaptiveUiBoundary extends Component<
  { content: string; streaming: boolean; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previous: { content: string; streaming: boolean }) {
    if (this.state.failed && previous.content !== this.props.content) {
      this.setState({ failed: false });
    }
  }

  render() {
    if (this.state.failed) {
      if (this.props.streaming) return null;
      return (
        <p className="rounded-[12px] border border-border bg-[var(--rocko-hover-fill)] px-4 py-3 text-[12.5px] leading-relaxed text-fg-muted">
          This visual could not be displayed.
        </p>
      );
    }
    return this.props.children;
  }
}

export const AdaptiveUi = memo(function AdaptiveUi({
  content,
  streaming = false,
}: {
  content: string;
  streaming?: boolean;
}) {
  const source = adaptiveUiSource(content);
  return (
    <div className="marco-adaptive-ui">
      <AdaptiveUiBoundary content={source} streaming={streaming}>
        <Renderer response={source} library={openuiLibrary} isStreaming={streaming} />
      </AdaptiveUiBoundary>
    </div>
  );
});
