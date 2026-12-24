import { describe, expect, it } from "vitest";
import { LineBreakTransformer } from "../src/util/line-break-transformer";

function feedChunks(chunks: string[]) {
  const lines: string[] = [];
  const controller = {
    enqueue: (line: string) => lines.push(line),
  } as unknown as TransformStreamDefaultController<string>;
  const transformer = new LineBreakTransformer();

  for (const chunk of chunks) {
    transformer.transform(chunk, controller);
  }

  return {
    lines,
    flush() {
      transformer.flush(controller);
      return lines;
    },
  };
}

describe("LineBreakTransformer", () => {
  it("splits CR-only lines", () => {
    expect(feedChunks(["booting\rready\r"]).lines).toEqual([
      "booting\r\n",
      "ready\r\n",
    ]);
  });

  it("emits a lone CR immediately for a prompt", () => {
    expect(feedChunks(["esphome> \r"]).lines).toEqual(["esphome> \r\n"]);
  });

  it("splits LF and CRLF lines", () => {
    expect(feedChunks(["one\ntwo\r\nthree\r"]).lines).toEqual([
      "one\r\n",
      "two\r\n",
      "three\r\n",
    ]);
  });

  it("does not emit an extra blank line when CRLF is split across chunks", () => {
    expect(feedChunks(["one\r", "\ntwo\r\n"]).lines).toEqual([
      "one\r\n",
      "two\r\n",
    ]);
  });

  it("keeps a CR at the end of a chunk paired with LF after an empty chunk", () => {
    expect(feedChunks(["one\r", "", "\ntwo"]).lines).toEqual(["one\r\n"]);
  });

  it("handles mixed CR-only and split CRLF lines", () => {
    expect(feedChunks(["a\rb\r", "\nc\r"]).lines).toEqual([
      "a\r\n",
      "b\r\n",
      "c\r\n",
    ]);
  });

  it("flushes a remaining partial line", () => {
    const result = feedChunks(["hel", "lo\rworld"]);
    expect(result.lines).toEqual(["hello\r\n"]);
    expect(result.flush()).toEqual(["hello\r\n", "world"]);
  });
});
