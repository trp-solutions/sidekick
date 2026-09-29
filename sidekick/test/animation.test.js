const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { packAnimation, splitJpegs, animationId, uploadAnimation, SLOT_CAPACITY } = require('../lib/animation');
const { encodeOverlays, runs } = require('../lib/device-overlays');
const { packet, crc32 } = require('../lib/protocol');
const { DisplayController } = require('../lib/display');
const jpeg = Buffer.from([255,216,1,2,3,255,217]);
const id = animationId('a'.repeat(64));

test('animation packages preserve frame offsets, durations and content integrity', () => {
    const frames = splitJpegs(Buffer.concat([jpeg, jpeg]));
    const a = packAnimation(frames);
    assert.equal(a.frameCount, 2);
    assert.equal(a.durationUs, 200000);
    assert.equal(a.body.readUInt32LE(12), jpeg.length);
    assert.equal(a.body.readUInt32LE(20), 100000);
    assert.deepEqual(a.body.subarray(24), Buffer.concat(frames));
    assert.equal(a.crc, crc32(a.body));
    assert.throws(() => packAnimation([]), /frames/);
    assert.throws(() => packAnimation(Array(1355).fill(jpeg)), /frames/);
    assert.throws(() => packAnimation([Buffer.alloc(SLOT_CAPACITY + 1)]), /storage limit/);
    assert.throws(() => splitJpegs(jpeg.subarray(0, 5)), /Incomplete/);
});

test('upload commits only after all chunks acknowledge the expected offset', async () => {
    const animation = packAnimation(Array(600).fill(jpeg));
    const calls = [];
    const protocol = { async request(type, timeout, payload) {
        calls.push({ type, payload });
        const reply = Buffer.alloc(8);
        if (type === 4) reply.writeUInt32LE(payload.readUInt32LE(0) + payload.length - 4, 4);
        return reply;
    }};
    await uploadAnimation(protocol, id, animation);
    assert.equal(calls[0].type, 3);
    assert.equal(calls[0].payload.subarray(20).toString('hex'), id);
    assert.equal(calls.at(-1).type, 5);
    assert.deepEqual(Buffer.concat(calls.filter(c => c.type === 4).map(c => c.payload.subarray(4))), animation.body);
    calls.length = 0;
    await assert.rejects(uploadAnimation(protocol, id, animation, { cancelled: () => true }), /superseded/);
    assert.deepEqual(calls.map(c => c.type), [3, 6]);
    calls.length = 0;
    await assert.rejects(uploadAnimation({ async request(type) { calls.push(type); return Buffer.alloc(8); } }, id, animation), /offset/);
    assert.deepEqual(calls, [3, 4, 6]);
});

test('overlay timing is calculated at send time, including future anchors and countdowns', () => {
    const overlay = { type: 'timer', position: 'center', format: 'mm:ss', direction: 'down', state: 'running', valueSeconds: 60,
        anchorTime: '2026-09-24T12:00:00Z', color: '#FFFFFF', fontSize: 24 };
    const glyphs = Array.from({ length: 11 }, () => ({ width: 1, runs: Buffer.from([1,0,255]) }));
    const asset = { overlay, height: 1, glyphs };
    const serverTime = Date.parse(overlay.anchorTime);
    let b = encodeOverlays([asset], serverTime, 100, 5100);
    assert.equal(b.readBigUInt64LE(6), 55000n);
    assert.equal(b.readInt8(5), -1);
    b = encodeOverlays([asset], serverTime - 10000, 100, 100);
    assert.equal(b.readBigUInt64LE(14), 10000n);
    overlay.state = 'paused';
    b = encodeOverlays([asset], serverTime, 100, 5100);
    assert.equal(b.readBigUInt64LE(6), 60000n);
    assert.equal(b.readInt8(5), 0);
    assert.deepEqual(runs(Buffer.alloc(25600 * 4), 4), Buffer.from([0,100,0,0,0,0]));
});

test('reconnecting to the same saved animation skips conversion and upload; overlays update separately', async () => {
    const types = [];
    let loaded = 0;
    class Port extends EventEmitter {
        static async list() { return [{ path: 'test', vendorId: '303a' }]; }
        constructor() { super(); }
        open(callback) { this.isOpen = true; callback(); }
        close(callback) { this.isOpen = false; this.emit('close'); callback(); }
        write(bytes, callback) {
            const type = bytes[5]; types.push(type);
            const sequence = bytes.readUInt32LE(8);
            let body;
            if (type === 2) {
                body = Buffer.alloc(88); body.writeUInt16LE(2); body[5] = 1; body[6] = 1; Buffer.from(id, 'hex').copy(body, 56);
            } else { body = Buffer.alloc(8); body[0] = type; }
            callback();
            queueMicrotask(() => this.emit('data', packet(type === 2 ? 2 : 10, sequence, body)));
        }
    }
    const controller = new DisplayController({ SerialPort: Port });
    controller.setVideo('a'.repeat(64), async () => { loaded++; throw Error('should not load'); }, { signature: 'one', packet: () => Buffer.from([1,0]) });
    controller.start();
    const waitFor = async predicate => { const end = Date.now() + 5000; while (!predicate()) { if (Date.now() > end) throw Error('Timed out'); await new Promise(r => setTimeout(r, 10)); } };
    try {
        await waitFor(() => types.includes(17));
        controller.setVideo('a'.repeat(64), async () => { loaded++; }, { signature: 'two', packet: () => Buffer.from([1,0]) });
        await waitFor(() => types.filter(t => t === 17).length === 2);
        assert.equal(loaded, 0);
        assert.equal(types.includes(3), false);
        assert.equal(types.includes(12), false);
        controller.setState('idle');
        await waitFor(() => types.includes(16));
    } finally { await controller.stop(); }
});
