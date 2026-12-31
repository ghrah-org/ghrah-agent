// SPDX-FileCopyrightText: 2026 chenxya <chenxya@ghrah.org>
// SPDX-License-Identifier: Apache-2.0

import MarkdownIt from "markdown-it";
import { h } from "vue";
import type { VNodeChild } from "vue";
import type { Translate } from "./model.ts";
import type { ContentBlock } from "./types.ts";

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true });
const baseUrl = new URL("https://chat.ghrah.invalid/");
const linkProtocols = new Set(["http:", "https:", "mailto:", "tel:"]);
markdown.validateLink = (input) => {
  try {
    return linkProtocols.has(new URL(input.trim(), baseUrl).protocol);
  } catch {
    return false;
  }
};

function resourceUrl(input: string | undefined): string | undefined {
  if (!input) return undefined;
  try {
    const protocol = new URL(input, baseUrl).protocol;
    if (protocol === "http:" || protocol === "https:") return input;
  } catch {
    return undefined;
  }
  return undefined;
}

function paragraph(text: string) {
  return h("div", { class: "markdown-body", innerHTML: markdown.render(text) });
}

/**
 * 为尚未输出完的流式 Markdown 补全未闭合的代码围栏或行内标记，
 * 避免生成过程中裸露 `**`、``` 等原始语法并在结束时整段跳动。
 */
export function closeStreamingMarkdown(raw: string): string {
  const lines = raw.split("\n");
  let fenceChar = "";
  let fenceLen = 0;
  for (const line of lines) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (!m) continue;
    const marker = m[1]!;
    if (!fenceChar) {
      fenceChar = marker[0]!;
      fenceLen = marker.length;
    } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
      fenceChar = "";
      fenceLen = 0;
    }
  }
  if (fenceChar) {
    return raw + "\n" + fenceChar.repeat(fenceLen);
  }
  const lastIdx = lines.length - 1;
  let tail = lines[lastIdx] ?? "";
  if (/^ {0,3}(`{3,}|~{3,})\s*$/.test(tail)) return raw;
  // 统计未转义的行内反引号
  let inCode = false;
  let boldOpen = false;
  let strikeOpen = false;
  for (let i = 0; i < tail.length; i++) {
    const ch = tail[i];
    if (ch === "\\") { i++; continue; }
    if (ch === "`") { inCode = !inCode; continue; }
    if (inCode) continue;
    if (ch === "*" && tail[i + 1] === "*") {
      boldOpen = !boldOpen;
      i++;
    } else if (ch === "~" && tail[i + 1] === "~") {
      strikeOpen = !strikeOpen;
      i++;
    }
  }
  if (inCode) {
    tail = tail.endsWith("`") ? tail.slice(0, -1) : tail + "`";
  } else {
    if (boldOpen) {
      if (tail.endsWith("**")) tail = tail.slice(0, -2);
      else if (tail.endsWith("*")) tail += "*";
      else tail += "**";
    }
    if (strikeOpen) {
      if (tail.endsWith("~~")) tail = tail.slice(0, -2);
      else if (tail.endsWith("~")) tail += "~";
      else tail += "~~";
    }
  }
  lines[lastIdx] = tail;
  return lines.join("\n");
}

export function streamingParagraph(text: string) {
  return h("div", {
    class: "tc-draft markdown-body",
    "aria-live": "off",
    innerHTML: markdown.render(closeStreamingMarkdown(text)),
  });
}

function blockContent(block: ContentBlock, t: Translate): VNodeChild {
  switch (block.type) {
    case "text":
      return paragraph(block.text);
    case "reasoning":
      return h("details", { class: "block-reasoning" }, [
        h("summary", t("chat.reasoning") + (block.incomplete ? "…" : "")),
        h("pre", block.reasoning),
      ]);
    case "image":
      return h("img", {
        src:
          resourceUrl(block.url) ??
          (block.base64
            ? `data:${block.mime_type ?? "image/png"};base64,${block.base64}`
            : undefined),
        alt: "image",
      });
    case "audio":
      return h("audio", {
        src: `data:${block.mime_type};base64,${block.data}`,
        controls: true,
      });
    case "file": {
      const filename = block.filename ?? "file";
      const source =
        resourceUrl(block.url) ??
        (block.base64
          ? `data:${block.mime_type ?? "application/octet-stream"};base64,${block.base64}`
          : undefined);
      return h("a", { href: source, download: filename }, `📎 ${filename}`);
    }
    case "video": {
      const source = resourceUrl(block.url);
      const poster = resourceUrl(block.poster);
      const name = block.filename ?? t("chat.video");
      return source
        ? h("video", {
            src: source,
            poster,
            controls: true,
            preload: "metadata",
          })
        : h("div", { class: "block-video-fallback" }, [
            poster && h("img", { src: poster, alt: name }),
            h(
              "span",
              { class: "block-video-error" },
              t("chat.videoUnavailable", { name }),
            ),
          ]);
    }
    case "tool_call":
      return h("details", { class: "block-tool" }, [
        h("summary", `🔧 ${block.name}`),
        h("pre", block.arguments),
      ]);
    case "tool_result":
      return h("details", { class: "block-tool" }, [
        h(
          "summary",
          { class: { "block-error": !block.success } },
          `↳ ${block.name ?? block.tool_call_id}${block.success ? "" : t("chat.failed")}`,
        ),
        h("pre", block.content),
        block.error && h("pre", { class: "block-error" }, block.error),
      ]);
    case "error":
      return h(
        "div",
        { class: "block-error" },
        `${block.error_type}: ${block.message}`,
      );
  }
}

export function entryContent(
  t: Translate,
  content: string,
  blocks?: readonly ContentBlock[],
  attributes = {},
) {
  return h(
    "div",
    {
      ...attributes,
      class: ["room-entry-content", "class" in attributes && attributes.class],
    },
    blocks?.length
      ? blocks.map((block, index) =>
          h(
            "div",
            { key: index, class: ["entry-block", `block-${block.type}`] },
            [blockContent(block, t)],
          ),
        )
      : [paragraph(content)],
  );
}
