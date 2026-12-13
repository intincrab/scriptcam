// Raw RGBA frames in a Matroska stream, each with its own timestamp. Sent to ffmpeg in
// place of bare raw video, it lets a frame that repeats the one before go unsent: ffmpeg's
// fps filter repeats it, after the colour conversion, so the encoder sees every frame.

/** An EBML element size, always in 8 bytes. */
function size(n: number): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(n));
  b[0] = 0x01;
  return b;
}

function id(n: number): Buffer {
  const hex = n.toString(16);
  return Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex');
}

const element = (n: number, body: Buffer) => Buffer.concat([id(n), size(body.length), body]);
const uint = (n: number, v: number) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(BigInt(v));
  return element(n, b);
};
const text = (n: number, s: string) => element(n, Buffer.from(s, 'latin1'));

/** The stream's start: one uncompressed RGBA video track, timestamps in nanoseconds. */
export function mkvHeader(width: number, height: number): Buffer {
  const ebml = element(
    0x1a45dfa3,
    Buffer.concat([uint(0x4286, 1), uint(0x42f7, 1), uint(0x42f2, 4), uint(0x42f3, 8), text(0x4282, 'matroska'), uint(0x4287, 4), uint(0x4285, 2)]),
  );
  // A segment of unknown size: the stream ends when the pipe closes.
  const segment = Buffer.concat([id(0x18538067), Buffer.from([0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff])]);
  const info = element(0x1549a966, Buffer.concat([uint(0x2ad7b1, 1), text(0x4d80, 'scriptcam'), text(0x5741, 'scriptcam')]));
  const video = element(0xe0, Buffer.concat([uint(0xb0, width), uint(0xba, height), element(0x2eb524, Buffer.from('RGBA', 'latin1'))]));
  const track = element(
    0xae,
    Buffer.concat([uint(0xd7, 1), uint(0x73c5, 1), uint(0x83, 1), uint(0x9c, 0), text(0x86, 'V_UNCOMPRESSED'), video]),
  );
  return Buffer.concat([ebml, segment, info, element(0x1654ae6b, track)]);
}

/** What goes before a frame of `bytes` bytes shown from `ns` nanoseconds: a cluster holding one block. */
export function mkvFrame(ns: number, bytes: number): Buffer {
  const time = uint(0xe7, Math.round(ns));
  // Track 1, no offset from the cluster's time, a keyframe.
  const head = Buffer.from([0x81, 0, 0, 0x80]);
  const block = Buffer.concat([Buffer.from([0xa3]), size(head.length + bytes), head]);
  return Buffer.concat([id(0x1f43b675), size(time.length + block.length + bytes), time, block]);
}
