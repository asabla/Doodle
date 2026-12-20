import { crc32, deflateSync } from "node:zlib";

function chunk(type, data) {
  const bytes = Buffer.concat([Buffer.from(type), data]);
  const output = Buffer.alloc(bytes.length + 8);
  output.writeUInt32BE(data.length);
  bytes.copy(output, 4);
  output.writeUInt32BE(crc32(bytes), bytes.length + 4);
  return output;
}

// RGB at (x,y) is [x,y,81]. Encode the expected pixels independently
// from the Go reader, with a private text chunk before the image data.
export function gridPNG(width = 6, height = 4) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header.set([8, 2], 8);
  const rows = Buffer.alloc(height * (1 + 3 * width));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      rows.set([x, y, 81], y * (1 + width * 3) + 1 + x * 3);
    }
  }
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    chunk("IHDR", header),
    chunk("tEXt", Buffer.from("Location\0private-coordinates")),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
