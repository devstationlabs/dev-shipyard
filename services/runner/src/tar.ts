// Minimal tar reader/writer.
//
// Docker cp speaks tar on stdin/stdout, which is how files reach a job and how
// build output comes back, without ever mounting a host path into a container
// running model-written code. Only the ustar basics are needed here, so this is
// ~100 lines rather than a dependency.

const BLOCK = 512;

function pad(value: string, len: number): Buffer {
  const b = Buffer.alloc(len);
  b.write(value.slice(0, len - 1), "utf8");
  return b;
}

function octal(value: number, len: number): Buffer {
  return pad(value.toString(8).padStart(len - 1, "0"), len);
}

const NAME_BYTES = 100;
const PREFIX_BYTES = 155;

/** Where a path goes in a ustar header: up to 100 bytes in `name`, and the
 *  directories in front of it, up to 155 more, in `prefix`.
 *
 *  The split has to fall on a slash, which is dropped, and both halves are
 *  measured in UTF-8 bytes rather than characters. Null when there is no such
 *  split, which is the case for a final component over 100 bytes or a path
 *  over 256. Before this the name was simply cut at 99 bytes, so a long path
 *  arrived in the job as a different, shorter one with no error at all. */
export function splitUstarPath(path: string): { name: string; prefix: string } | null {
  if (Buffer.byteLength(path, "utf8") <= NAME_BYTES) return { name: path, prefix: "" };
  // Longest prefix first, which leaves the shortest name: the same split GNU
  // tar makes, and the one most likely to fit.
  for (let i = path.lastIndexOf("/"); i > 0; i = path.lastIndexOf("/", i - 1)) {
    const prefix = path.slice(0, i);
    const name = path.slice(i + 1);
    if (Buffer.byteLength(prefix, "utf8") > PREFIX_BYTES) continue;
    if (!name || Buffer.byteLength(name, "utf8") > NAME_BYTES) return null;
    return { name, prefix };
  }
  return null;
}

/** Can packTar represent this path? Checked before a job starts, so a path it
 *  cannot carry is a 400 that names it rather than a failed job. */
export function tarPathFits(path: string): boolean {
  return splitUstarPath(path) !== null;
}

/** Build a tar archive from path -> contents. A string is written as UTF-8; an
 *  image or a font goes in as its bytes. Throws on a path ustar cannot hold,
 *  rather than writing a different one. */
export function packTar(files: Record<string, string | Uint8Array>): Buffer {
  const parts: Buffer[] = [];
  for (const [path, content] of Object.entries(files)) {
    const split = splitUstarPath(path);
    if (!split) throw new Error(`Path is too long to archive: ${path}`);
    const data = typeof content === "string" ? Buffer.from(content, "utf8") : Buffer.from(content);
    const header = Buffer.alloc(BLOCK);
    // Written as bytes, not through pad(): a field filled to the last byte has
    // no terminating NUL in ustar, and pad() would cut that last byte off.
    header.write(split.name, 0, NAME_BYTES, "utf8");
    header.write(split.prefix, 345, PREFIX_BYTES, "utf8");
    octal(0o644, 8).copy(header, 100); // mode
    octal(1000, 8).copy(header, 108); // uid
    octal(1000, 8).copy(header, 116); // gid
    octal(data.length, 12).copy(header, 124);
    octal(Math.floor(Date.now() / 1000), 12).copy(header, 136);
    header.write("0", 156); // type: regular file
    header.write("ustar\0", 257);
    header.write("00", 263);
    // Checksum is computed with the checksum field itself read as spaces.
    header.fill(" ", 148, 156);
    let sum = 0;
    for (const byte of header) sum += byte;
    pad(sum.toString(8).padStart(6, "0") + "\0 ", 8).copy(header, 148);

    parts.push(header, data);
    const remainder = data.length % BLOCK;
    if (remainder !== 0) parts.push(Buffer.alloc(BLOCK - remainder));
  }
  parts.push(Buffer.alloc(BLOCK * 2)); // end-of-archive
  return Buffer.concat(parts);
}

export interface TarEntry {
  path: string;
  content: Buffer;
}

/** Read a tar archive. Ignores anything that is not a regular file. */
export function unpackTar(buf: Buffer): TarEntry[] {
  const out: TarEntry[] = [];
  let offset = 0;
  while (offset + BLOCK <= buf.length) {
    const header = buf.subarray(offset, offset + BLOCK);
    const name = header.subarray(0, 100).toString("utf8").replace(/\0.*$/, "");
    if (!name) break; // end-of-archive
    const sizeField = header.subarray(124, 136).toString("utf8").replace(/\0.*$/, "").trim();
    const size = parseInt(sizeField, 8) || 0;
    const type = String.fromCharCode(header[156]);
    const prefix = header.subarray(345, 500).toString("utf8").replace(/\0.*$/, "");
    offset += BLOCK;
    if (type === "0" || type === "\0") {
      out.push({
        path: prefix ? `${prefix}/${name}` : name,
        content: buf.subarray(offset, offset + size),
      });
    }
    offset += Math.ceil(size / BLOCK) * BLOCK;
  }
  return out;
}
