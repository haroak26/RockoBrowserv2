import { stripEmDashes } from "../../../../shared/text";

const CLOSE_TAG_LOOKBEHIND = 16;

export { stripEmDashes };
export const stripThinkTags = (text: string) => text.replace(/<\/?think[^>]*>/gi, "");
export const stripInvisible = (text: string) =>
  text
    .replace(/[\u200B-\u200D\uFEFF\u2060\u00AD]/g, "")
    .replace(/[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g, " ")
    .replace(/[\u2028\u2029]/g, "\n");

export type ThinkChunk = {
  channel: "reasoning" | "content";
  delta: string;
};

export class ThinkStreamSplitter {
  private mode: "start" | "reasoning" | "content" = "start";
  private buffer = "";

  push(text: string): ThinkChunk[] {
    if (!text) return [];
    this.buffer += text;
    return this.drain();
  }

  flush(): ThinkChunk[] {
    const output: ThinkChunk[] = [];
    if (!this.buffer) return output;

    if (this.mode === "start" && /^\s*<think/i.test(this.buffer)) {
      output.push({
        channel: "reasoning",
        delta: stripThinkTags(this.buffer.replace(/^\s*<think[^>]*>?/i, "")),
      });
    } else {
      output.push({
        channel: this.mode === "reasoning" ? "reasoning" : "content",
        delta: stripThinkTags(this.buffer),
      });
    }

    this.buffer = "";
    return output;
  }

  private drain(): ThinkChunk[] {
    const output: ThinkChunk[] = [];

    while (this.buffer) {
      if (this.mode === "content") {
        output.push({ channel: "content", delta: this.buffer });
        this.buffer = "";
        break;
      }

      if (this.mode === "start") {
        const leading = /^\s*/.exec(this.buffer)?.[0].length ?? 0;
        const rest = this.buffer.slice(leading);
        if (!rest) break;

        const lower = rest.toLowerCase();
        if (lower.length < 6 && "<think".startsWith(lower)) break;

        if (lower.startsWith("<think")) {
          const afterTag = lower.slice(6, 7);
          if (afterTag && afterTag !== ">" && afterTag !== "\\" && !/\s/.test(afterTag)) {
            this.mode = "content";
            continue;
          }

          const openEnd = rest.indexOf(">");
          if (openEnd === -1) {
            if (rest.length > CLOSE_TAG_LOOKBEHIND) {
              this.mode = "content";
              continue;
            }
            break;
          }

          this.mode = "reasoning";
          this.buffer = rest.slice(openEnd + 1);
          continue;
        }

        this.mode = "content";
        continue;
      }

      const lower = this.buffer.toLowerCase();
      const close = lower.indexOf("</think");

      if (close === -1) {
        if (this.buffer.length > CLOSE_TAG_LOOKBEHIND) {
          const cut = this.buffer.length - CLOSE_TAG_LOOKBEHIND;
          output.push({ channel: "reasoning", delta: this.buffer.slice(0, cut) });
          this.buffer = this.buffer.slice(cut);
        }
        break;
      }

      if (close > 0) {
        output.push({ channel: "reasoning", delta: this.buffer.slice(0, close) });
      }

      const closeEnd = this.buffer.indexOf(">", close + 7);
      if (closeEnd === -1) {
        this.buffer = this.buffer.slice(close);
        break;
      }

      this.mode = "content";
      this.buffer = this.buffer.slice(closeEnd + 1);
    }

    return output;
  }
}
