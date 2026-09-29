const { performance } = require('node:perf_hooks');
const { utcTime } = require('./timers');
const MAX_OVERLAY_BYTES = 60 * 1024;
function runs(bytes, stride) {
    const output = [];
    for (let offset = 0; offset < bytes.length;) {
        let count = 1;
        while (count < 65535 && offset + (count + 1) * stride <= bytes.length &&
            bytes.subarray(offset, offset + stride).equals(bytes.subarray(offset + count * stride, offset + (count + 1) * stride))) count++;
        const run = Buffer.alloc(2 + stride);
        run.writeUInt16LE(count);
        bytes.copy(run, 2, offset, offset + stride);
        output.push(run);
        offset += count * stride;
    }
    return Buffer.concat(output);
}
const color = value => Buffer.from((value || '#00000000').slice(1).padEnd(8, 'F'), 'hex');
function encodeOverlays(assets, serverTime, receivedAt, now = performance.now()) {
    const parts = [Buffer.from([1, assets.length])];
    for (const asset of assets) {
        const { overlay } = asset;
        if (overlay.type === 'text') {
            const header = Buffer.alloc(5);
            header[0] = 0;
            header.writeUInt32LE(asset.runs.length, 1);
            parts.push(header, asset.runs);
        } else {
            const rate = overlay.state === 'paused' ? 0 : overlay.direction === 'up' ? 1 : -1;
            const serverNow = serverTime + now - receivedAt;
            const anchor = utcTime(overlay.anchorTime, 'anchorTime');
            const valueMs = Math.max(0, overlay.valueSeconds * 1000 + rate * Math.max(0, serverNow - anchor));
            const delayMs = rate ? Math.max(0, anchor - serverNow) : 0;
            const header = Buffer.alloc(30);
            header[0] = 1;
            header[1] = ['top', 'center', 'bottom'].indexOf(overlay.position);
            header[2] = overlay.format === 'hh:mm:ss' ? 1 : 0;
            header.writeInt8(rate, 3);
            header.writeBigUInt64LE(BigInt(Math.round(valueMs)), 4);
            header.writeBigUInt64LE(BigInt(Math.round(delayMs)), 12);
            color(overlay.color).copy(header, 20);
            color(overlay.backgroundColor).copy(header, 24);
            header[28] = asset.height;
            header[29] = overlay.direction === 'down' ? 1 : 0;
            parts.push(header);
            for (const glyph of asset.glyphs) {
                const metadata = Buffer.alloc(3);
                metadata[0] = glyph.width;
                metadata.writeUInt16LE(glyph.runs.length, 1);
                parts.push(metadata, glyph.runs);
            }
        }
    }
    const payload = Buffer.concat(parts);
    if (payload.length > MAX_OVERLAY_BYTES) throw new Error('Overlays are too complex for the ESP; reduce text or font sizes');
    return payload;
}
module.exports = { runs, encodeOverlays, MAX_OVERLAY_BYTES };
