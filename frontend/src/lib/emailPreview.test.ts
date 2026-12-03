import { describe, expect, it } from "vitest";
import { parseBodyHtml, splitMessageParagraphs } from "./emailPreview";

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
  it("parses the server's custom-message body (escaped lines joined by <br/>)", () => {
    // What render_custom_message_html produces for "Hi\nthere\n\nBye"
    expect(parseBodyHtml("<p>Hi<br/>there</p>\n<p>Bye</p>")).toEqual([["Hi", "there"], ["Bye"]]);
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
    expect(parseBodyHtml(html)).toEqual(splitMessageParagraphs(message));
  });

  it("unescapes HTML entities in the saved text", () => {
    expect(parseBodyHtml("<p>Amp &amp; lt &lt;tag&gt;</p>")).toEqual([["Amp & lt <tag>"]]);
  });

  it("flattens inline elements (e.g. <strong>) to their text", () => {
    expect(parseBodyHtml("<p>Hi <strong>Jane</strong>,</p>")).toEqual([["Hi Jane,"]]);
  });

  it("returns no paragraphs for empty or paragraph-less input", () => {
    expect(parseBodyHtml("")).toEqual([]);
    expect(parseBodyHtml("<div>no paragraphs</div>")).toEqual([]);
  });
});

// Minimal HTML escaper matching Python's html.escape (quote=True — the
// default, and what render_custom_message_html uses), so the round-trip
// test mirrors the server's escaping, quotes included.
function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
}
