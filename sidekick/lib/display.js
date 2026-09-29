const { readFileSync } = require('node:fs');
const { gunzipSync } = require('node:zlib');
const { join } = require('node:path');
const { performance } = require('node:perf_hooks');
const { animationId, uploadAnimation } = require('./animation');
const { Protocol } = require('./protocol');
const { retrySerialReadiness } = require('./serial-poller');

const FRAME_BYTES = 160 * 160 * 2;
const FPS = 10;
const VIDEOS = { idle: 'colors-idle' };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function loadVideos(directory) {
    return Object.fromEntries(Object.entries(VIDEOS).map(([state, name]) => {
        const data = gunzipSync(readFileSync(join(directory, `${name}.rgb565.gz`)));
        if (!data.length || data.length % FRAME_BYTES) throw new Error(`Invalid video: ${name}`);
        return [state, data];
    }));
}

function writeFrame(protocol, pixels, presentationUs) {
    if (pixels.length !== FRAME_BYTES) return Promise.reject(new Error('Invalid display frame size'));
    const payload = Buffer.alloc(12 + FRAME_BYTES);
    payload.writeBigUInt64LE(BigInt(presentationUs), 0);
    payload.writeUInt32LE(1000000 / FPS, 8);
    pixels.copy(payload, 12);
    // The device checks the CRC and acknowledges presentation before we send again.
    return protocol.request(12, 4000, payload);
}

class DisplayController {
    constructor({ SerialPort, path = '', onStatus = () => {}, onButton = () => {} }) {
        Object.assign(this, { SerialPort, path, onStatus, onButton });
        this.stopped = false;
        this.desired = null; // Preserve device playback until the API gives us a choice.
        this.abort = new AbortController();
    }
    setState(state) {
        if (state !== 'idle') throw new Error(`Unknown display state: ${state}`);
        this.desired?.cancel?.abort();
        this.desired = { idle: true };
    }
    setVideo(checksum, load, overlays) {
        const id = animationId(checksum);
        if (this.desired?.id === id) {
            this.desired.overlays = overlays;
        } else {
            this.desired?.cancel?.abort();
            this.desired = { id, load, overlays, cancel: new AbortController() };
        }
    }
    start() { this.running = this.run(); }
    async stop() {
        this.stopped = true;
        this.abort.abort();
        await this.close();
        await this.running;
    }
    async close() {
        const port = this.port;
        if (port?.isOpen) await new Promise(resolve => port.close(() => resolve()));
    }
    async run() {
        while (!this.stopped) {
            try {
                const candidates = (await this.SerialPort.list()).filter(port => port.vendorId?.toLowerCase() === '303a');
                const path = this.path || (candidates.length === 1 ? candidates[0].path : '');
                if (!path) throw new Error(candidates.length > 1 ? 'Choose a USB port in Settings' : 'Connect the ESP native USB port');
                if (this.stopped) break;
                const port = this.port = new this.SerialPort({ path, baudRate: 115200, autoOpen: false });
                const protocol = new Protocol(port, event => { if (!this.stopped) this.onButton(event); });
                await new Promise((resolve, reject) => port.open(error => error ? reject(error) : resolve()));
                retrySerialReadiness(port);
                await sleep(2300);
                if (this.stopped) break;
                let info = await protocol.request(2);
                if (info.readUInt16LE(0) < 2 || info.length !== 88) throw new Error('Flash firmware 2.0 for saved animation playback');
                let savedId = info[6] ? info.subarray(56, 88).toString('hex') : null;
                let playingId = info[5] === 1 ? savedId : null;
                let idle = info[5] === 4;
                let overlayKey = null;
                let heartbeat = Date.now();
                this.onStatus(`Display connected: ${path}`);
                while (!this.stopped && port.isOpen) {
                    const target = this.desired;
                    if (target?.idle) {
                        if (!idle) await protocol.request(16);
                        idle = true;
                        playingId = null;
                        overlayKey = null;
                    } else if (target) {
                        if (savedId !== target.id && !target.animation && !target.loading && Date.now() >= (target.retryAt || 0)) {
                            target.loading = true;
                            Promise.resolve().then(() => target.load(AbortSignal.any([this.abort.signal, target.cancel.signal]))).then(animation => {
                                target.animation = animation;
                            }).catch(error => {
                                target.retryAt = Date.now() + 10000;
                                if (!this.stopped && this.desired === target) this.onStatus(`Animation: ${error.message}`);
                            }).finally(() => { target.loading = false; });
                        }
                        if (savedId !== target.id && target.animation && Date.now() >= (target.retryAt || 0)) {
                            let lastProgress = -1;
                            try {
                                await uploadAnimation(protocol, target.id, target.animation, {
                                    cancelled: () => this.stopped || this.desired !== target,
                                    onProgress: progress => {
                                        const percent = Math.floor(progress * 10) * 10;
                                        if (percent !== lastProgress) { lastProgress = percent; this.onStatus(`Uploading animation: ${percent}%`); }
                                    },
                                });
                                savedId = playingId = target.id;
                                idle = false;
                                overlayKey = null;
                                this.onStatus(`Animation saved: ${path}`);
                            } catch (error) {
                                if (!port.isOpen || this.stopped) throw error;
                                if (this.desired === target) {
                                    target.retryAt = Date.now() + 10000;
                                    this.onStatus(`Animation: ${error.message}`);
                                }
                            }
                        }
                        if (this.desired === target && savedId === target.id) {
                            if (playingId !== target.id) {
                                await protocol.request(15);
                                playingId = target.id;
                                idle = false;
                                overlayKey = null;
                            }
                            const overlays = target.overlays;
                            if (overlayKey !== overlays.signature) {
                                await protocol.request(17, 5000, overlays.packet());
                                overlayKey = overlays.signature;
                            }
                        }
                    }
                    if (Date.now() - heartbeat >= 2000) {
                        await protocol.request(2);
                        heartbeat = Date.now();
                    }
                    await sleep(100);
                }
            } catch (error) {
                if (!this.stopped) this.onStatus(error.message);
            } finally { await this.close(); }
            if (!this.stopped) await sleep(2000);
        }
    }
}

module.exports = { DisplayController, loadVideos, writeFrame, FRAME_BYTES, FPS, VIDEOS };
