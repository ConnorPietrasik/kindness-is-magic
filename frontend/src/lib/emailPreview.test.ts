import { describe, expect, it } from "vitest";
import {
  canInsertImageMarker,
  emailImageFromSrc,
  emailImageSrc,
  imageMarker,
  insertImageMarker,
  MESSAGE_MAX_LENGTH,
  messageImageTokens,
  missingImageTokens,
  parseBodyHtml,
  parseMessageBlocks,
  splitMessageParagraphs,
} from "./emailPreview";

describe("splitMessageParagraphs", () => {
  it("keeps a message with no blank lines as one paragraph", () => {
    expect(splitMessageParagraphs("hello")).toEqual([["hello"]]);
  });

  it("splits paragraphs on blank lines", () => {
    expect(splitMessageParagraphs("First paragraph\n\nSecond paragraph")).toEqual([["First paragraph"], ["Second paragraph"]]);
  });

  it("keeps single newlines as line breaks within a paragraph", () => {
    expect(splitMessageParagraphs("Timeline:\n- Monday: intro call\n- Tuesday: visit")).toEqual([
      ["Timeline:", "- Monday: intro call", "- Tuesday: visit"],
    ]);
  });

  it("treats whitespace-only lines as paragraph separators", () => {
    expect(splitMessageParagraphs("a\n   \nb")).toEqual([["a"], ["b"]]);
  });

  it("normalizes Windows line endings before splitting", () => {
    expect(splitMessageParagraphs("Line one\r\n\r\nLine two")).toEqual([["Line one"], ["Line two"]]);
    expect(splitMessageParagraphs("a\r\nb")).toEqual([["a", "b"]]);
  });

  it("drops empty paragraphs (blank input yields no paragraphs)", () => {
    expect(splitMessageParagraphs("")).toEqual([]);
    expect(splitMessageParagraphs("\n\n")).toEqual([]);
    expect(splitMessageParagraphs("  \n \n ")).toEqual([]);
  });
});

describe("parseBodyHtml", () => {
  const text = (lines: string[]) => ({ kind: "text", lines });

  it("parses the server's custom-message body (escaped lines joined by <br/>)", () => {
    // What render_custom_message_html produces for "Hi\nthere\n\nBye"
    expect(parseBodyHtml("<p>Hi<br/>there</p>\n<p>Bye</p>")).toEqual([text(["Hi", "there"]), text(["Bye"])]);
  });

  it("round-trips with splitMessageParagraphs (preview and saved body match)", () => {
    const message = "Line one\nLine two\n\nSecond paragraph";
    const html = [
      ...message
        .replace(/\r\n/g, "\n")
        .split(/\n\s*\n/)
        .filter((p) => p.trim().length > 0)
        .map((p) => `<p>${p.split("\n").map(escapeHtml).join("<br/>")}</p>`),
    ].join("\n");
    expect(parseBodyHtml(html)).toEqual(parseMessageBlocks(message));
  });

  it("unescapes HTML entities in the saved text", () => {
    expect(parseBodyHtml("<p>Amp &amp; lt &lt;tag&gt;</p>")).toEqual([text(["Amp & lt <tag>"])]);
  });

  it("flattens inline elements (e.g. <strong>) to their text", () => {
    expect(parseBodyHtml("<p>Hi <strong>Jane</strong>,</p>")).toEqual([text(["Hi Jane,"])]);
  });

  it("returns no paragraphs for empty or paragraph-less input", () => {
    expect(parseBodyHtml("")).toEqual([]);
    expect(parseBodyHtml("<div>no paragraphs</div>")).toEqual([]);
  });

  it("reads a picture back as an image block, with its alt text", () => {
    const html = `<p>Here:</p>\n<p><img src="${emailImageSrc("tok_abc123")}" alt="Dropoff location" style="max-width:100%"></p>\n<p>Thanks</p>`;
    expect(parseBodyHtml(html)).toEqual([
      text(["Here:"]),
      { kind: "image", token: "tok_abc123", alt: "Dropoff location" },
      text(["Thanks"]),
    ]);
  });

  it("splits the text around a picture into separate blocks", () => {
    // What the server renders for "Meet me at:\n{{image:…}}\nnow" — the
    // picture sits between the paragraph's line breaks.
    const html = `<p>Meet me at<br/><img src="https://example.com${emailImageSrc("tok_abc123")}" alt=""><br/>now</p>`;
    expect(parseBodyHtml(html)).toEqual([text(["Meet me at"]), { kind: "image", token: "tok_abc123", alt: "" }, text(["now"])]);
  });

  it("drops a picture that isn't ours to load", () => {
    const html = '<p><img src="https://evil.example.com/x.png" alt="x">hi</p>';
    expect(parseBodyHtml(html)).toEqual([text(["hi"])]);
  });
});

describe("image markers", () => {
  it("imageMarker builds the marker the server parses", () => {
    expect(imageMarker("tok_abc123")).toBe("{{image:tok_abc123}}");
  });

  it("messageImageTokens reads whole-line markers in order, deduped", () => {
    const message = "Drop here:\n{{image:tok_bbb111}}\nNot one: {{image:tok_short}}\n\n{{image:tok_bbb111}}";
    expect(messageImageTokens(message)).toEqual(["tok_bbb111"]);
  });

  it("missingImageTokens reports what the library can't resolve", () => {
    const message = "{{image:tok_known1}}\n{{image:tok_gone99}}";
    expect(missingImageTokens(message, new Set(["tok_known1", "tok_gone99"]))).toEqual([]);
    expect(missingImageTokens(message, new Set(["tok_known1"]))).toEqual(["tok_gone99"]);
    expect(missingImageTokens(message, new Set())).toEqual(["tok_known1", "tok_gone99"]);
  });

  it("emailImageSrc is the relative serving path", () => {
    expect(emailImageSrc("tok_abc123")).toBe("/api/email-images/tok_abc123");
  });

  it("emailImageFromSrc accepts our path, relative or absolute — and nothing else", () => {
    expect(emailImageFromSrc("/api/email-images/tok_abc123")).toBe("tok_abc123");
    expect(emailImageFromSrc("https://kindnessismagic.love/api/email-images/tok_abc123")).toBe("tok_abc123");
    expect(emailImageFromSrc("https://evil.example.com/api/email-images/../../x")).toBeNull();
    expect(emailImageFromSrc("https://evil.example.com/other.png")).toBeNull();
    expect(emailImageFromSrc(null)).toBeNull();
  });
});

describe("parseMessageBlocks", () => {
  it("matches splitMessageParagraphs when there are no markers", () => {
    const message = "Line one\nLine two\n\nSecond paragraph";
    expect(parseMessageBlocks(message)).toEqual(message.split("\n\n").map((p) => ({ kind: "text", lines: p.split("\n") })));
  });

  it("turns a whole-line marker into an image block on its own", () => {
    expect(parseMessageBlocks("Drop gifts here:\n\n{{image:tok_abc123}}\n\nThanks!")).toEqual([
      { kind: "text", lines: ["Drop gifts here:"] },
      { kind: "image", token: "tok_abc123" },
      { kind: "text", lines: ["Thanks!"] },
    ]);
  });

  it("keeps a marker inside a multi-line paragraph in position", () => {
    expect(parseMessageBlocks("Meet me at:\n{{image:tok_abc123}}\nThanks!")).toEqual([
      { kind: "text", lines: ["Meet me at:"] },
      { kind: "image", token: "tok_abc123" },
      { kind: "text", lines: ["Thanks!"] },
    ]);
  });

  it("leaves a marker that isn't a whole line as text", () => {
    expect(parseMessageBlocks("see {{image:tok_abc123}} inline")).toEqual([{ kind: "text", lines: ["see {{image:tok_abc123}} inline"] }]);
  });

  it("yields nothing for a blank message", () => {
    expect(parseMessageBlocks("")).toEqual([]);
  });
});

// Minimal HTML escaper matching Python's html.escape (quote=True — the
// default, and what render_custom_message_html uses), so the round-trip
// test mirrors the server's escaping, quotes included.
function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
}

describe("insertImageMarker", () => {
  const MARKER = "{{image:tok_abc123}}";

  it("appends at the end when there is no caret", () => {
    const result = insertImageMarker("Drop gifts here:", MARKER, null);
    expect(result.message).toBe(`Drop gifts here:\n${MARKER}`);
    expect(result.caret).toBe(result.message.length);
  });

  it("inserts at the caret on a line of its own", () => {
    const result = insertImageMarker("Drop gifts here:\nThanks!", MARKER, 17);
    expect(result.message).toBe(`Drop gifts here:\n${MARKER}\nThanks!`);
    // The caret ends up after what was inserted — here, at "Thanks!".
    expect(result.message.slice(result.caret)).toBe("Thanks!");
  });

  it("doesn't add a leading newline the caret already provides", () => {
    const result = insertImageMarker("Hi\nthere", MARKER, 3);
    expect(result.message).toBe(`Hi\n${MARKER}\nthere`);
    expect(result.message.slice(result.caret)).toBe("there");
  });

  it("treats an out-of-range caret as the end", () => {
    expect(insertImageMarker("Hi", MARKER, 999).message).toBe(`Hi\n${MARKER}`);
  });

  it("leaves an empty message as just the marker", () => {
    expect(insertImageMarker("", MARKER, 0)).toEqual({ message: MARKER, caret: MARKER.length });
  });
});

describe("canInsertImageMarker", () => {
  it("allows insertion with room for a marker under the cap", () => {
    expect(canInsertImageMarker("Hi")).toBe(true);
    expect(canInsertImageMarker("x".repeat(MESSAGE_MAX_LENGTH - 76))).toBe(true);
  });

  it("disables insertion that would push the message past the cap", () => {
    expect(canInsertImageMarker("x".repeat(MESSAGE_MAX_LENGTH - 75))).toBe(false);
    expect(canInsertImageMarker("x".repeat(MESSAGE_MAX_LENGTH))).toBe(false);
  });
});
