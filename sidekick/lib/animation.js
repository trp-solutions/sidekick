const { createHash } = require('node:crypto');
const { crc32 } = require('./protocol');
const SLOT_CAPACITY = 0x170000 - 16384;
const MAX_FRAMES = Math.floor((16384 - 128) / 12);
// Include the conversion version so an encoder change invalidates device caches.
const animationId = checksum => createHash('sha256').update(`sidekick-jpeg-v1:${checksum}`).digest('hex');
function packAnimation(jpegs, frameUs = 100000) {
    if (!jpegs.length || jpegs.length > MAX_FRAMES) throw new Error(`Animation must contain 1–${MAX_FRAMES} frames`);
    const jpegBytes = jpegs.reduce((sum, frame) => sum + frame.length, 0);
    if (jpegBytes > SLOT_CAPACITY) throw new Error('Animation exceeds the ESP storage limit (1.42 MiB); use a shorter or simpler video');
    const index = Buffer.alloc(jpegs.length * 12);
    let offset = 0;
    jpegs.forEach((frame, i) => {
        if (frame.length < 4 || frame.length > 65536 || frame.readUInt16BE(0) !== 0xffd8 || frame.readUInt16BE(frame.length - 2) !== 0xffd9) throw new Error('Invalid JPEG frame');
        index.writeUInt32LE(offset, i * 12);
        index.writeUInt32LE(frame.length, i * 12 + 4);
        index.writeUInt32LE(frameUs, i * 12 + 8);
        offset += frame.length;
    });
    const body = Buffer.concat([index, ...jpegs]);
    return { body, frameCount: jpegs.length, jpegBytes, durationUs: jpegs.length * frameUs, crc: crc32(body) };
}
function splitJpegs(bytes) {
    const frames = [];
    let start = 0;
    while (start < bytes.length) {
        if (bytes.readUInt16BE(start) !== 0xffd8) throw new Error('Invalid MJPEG output');
        const end = bytes.indexOf(Buffer.from([0xff, 0xd9]), start + 2);
        if (end < 0) throw new Error('Incomplete JPEG output');
        frames.push(bytes.subarray(start, end + 2));
        start = end + 2;
    }
    return frames;
}
async function uploadAnimation(protocol, id, animation, { cancelled = () => false, onProgress = () => {} } = {}) {
    const begin = Buffer.alloc(52);
    begin.writeUInt32LE(animation.frameCount, 0);
    begin.writeUInt32LE(animation.jpegBytes, 4);
    begin.writeBigUInt64LE(BigInt(animation.durationUs), 8);
    begin.writeUInt32LE(animation.crc, 16);
    Buffer.from(id, 'hex').copy(begin, 20);
    await protocol.request(3, 15000, begin);
    try {
        for (let offset = 0; offset < animation.body.length;) {
            if (cancelled()) throw new Error('Animation upload superseded');
            const chunk = animation.body.subarray(offset, offset + 4096);
            const payload = Buffer.alloc(4 + chunk.length);
            payload.writeUInt32LE(offset);
            chunk.copy(payload, 4);
            const reply = await protocol.request(4, 5000, payload);
            offset += chunk.length;
            if (reply.readUInt32LE(4) !== offset) throw new Error('Unexpected animation upload offset');
            onProgress(offset / animation.body.length);
        }
        if (cancelled()) throw new Error('Animation upload superseded');
        await protocol.request(5, 30000);
    } catch (error) {
        try { await protocol.request(6); } catch {}
        throw error;
    }
}
module.exports = { animationId, packAnimation, splitJpegs, uploadAnimation, SLOT_CAPACITY, MAX_FRAMES };
