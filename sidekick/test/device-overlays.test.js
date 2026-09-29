const { test } = require('node:test');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { runs, encodeOverlays } = require('../lib/device-overlays');

test('firmware renderer accepts desktop sprites/timers and rejects truncated packets', t => {
    if (spawnSync('g++', ['--version']).status !== 0) return t.skip('Host C++ compiler unavailable');
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'sidekick-overlays-'));
    t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
    const pixels = Buffer.alloc(102400); pixels[0] = 255; pixels[3] = 255;
    const sprite = path.join(directory, 'sprite.bin');
    fs.writeFileSync(sprite, encodeOverlays([{ overlay: { type: 'text' }, runs: runs(pixels, 4) }]));
    const overlay = { type: 'timer', position: 'center', format: 'mm:ss', direction: 'up', state: 'running', valueSeconds: 0,
        anchorTime: '2026-09-24T12:00:00Z', color: '#FF0000' };
    const glyphs = Array.from({ length: 11 }, (_, i) => ({ width: 1, runs: Buffer.from([1, 0, i === 1 ? 255 : 0]) }));
    const timer = path.join(directory, 'timer.bin');
    fs.writeFileSync(timer, encodeOverlays([{ overlay, height: 1, glyphs }], Date.parse(overlay.anchorTime), 0, 0));
    const executable = path.join(directory, process.platform === 'win32' ? 'test.exe' : 'test');
    const firmware = path.resolve(__dirname, '../../esp32');
    execFileSync('g++', ['-std=c++17', '-Wall', '-Wextra', '-I', path.join(firmware, 'include'), path.join(firmware, 'test/overlays.test.cpp'), '-o', executable]);
    execFileSync(executable, [sprite, timer]);
});
