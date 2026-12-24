export class LineBreakTransformer implements Transformer<string, string> {
  private chunks = "";
  private lastChunkEndedWithCR = false;

  transform(
    chunk: string,
    controller: TransformStreamDefaultController<string>,
  ) {
    if (chunk.length === 0) {
      return;
    }

    // The LF of a CRLF pair split across chunks belongs to the previous line.
    if (this.lastChunkEndedWithCR && chunk.startsWith("\n")) {
      chunk = chunk.slice(1);
    }
    this.lastChunkEndedWithCR = false;

    if (chunk.length === 0) {
      return;
    }

    // Append new chunks to existing chunks.
    this.chunks += chunk;
    // For each line breaks in chunks, send the parsed lines out.
    const lines = this.chunks.split(/\r\n|\r|\n/);
    this.chunks = lines.pop()!;
    lines.forEach((line) => controller.enqueue(line + "\r\n"));
    this.lastChunkEndedWithCR = chunk.endsWith("\r");
  }

  flush(controller: TransformStreamDefaultController<string>) {
    // When the stream is closed, flush any remaining chunks out.
    controller.enqueue(this.chunks);
  }
}
