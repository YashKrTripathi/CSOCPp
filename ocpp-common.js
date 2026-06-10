const dgram = require('dgram');

const HOST = '127.0.0.1';
const PORT = Number(process.env.OCPP_PORT || 3000);
const DEFAULT_URL = process.env.OCPP_URL || `ws://${HOST}:${PORT}`;
const CHARGER_ID = process.env.CHARGER_ID || 'CHARGER_001';
const PROTOCOL = 'ocpp1.6';
const MONITOR_HOST = process.env.OCPP_MONITOR_HOST || HOST;
const MONITOR_PORT = Number(process.env.OCPP_MONITOR_PORT || 41234);
const MONITOR_ENABLED = process.env.OCPP_MONITOR === '1';
const monitorSocket = MONITOR_ENABLED ? dgram.createSocket('udp4') : null;
if (monitorSocket) {
    monitorSocket.unref();
}

function now() {
    return new Date().toISOString();
}

function log(side, message, data) {
    const suffix = data === undefined ? '' : ` ${JSON.stringify(data)}`;
    console.log(`[${side}] ${message}${suffix}`);
}

function logRaw(side, event) {
    log(`RAW ${side}`, event.message.toString());
}

function emitMonitor(event) {
    if (!monitorSocket) {
        return;
    }

    const body = Buffer.from(JSON.stringify({
        timestamp: now(),
        ...event,
    }));

    monitorSocket.send(body, MONITOR_PORT, MONITOR_HOST, () => {});
}

function emitRawFrame(source, side, event) {
    const raw = event.message.toString();
    emitMonitor({
        type: 'raw',
        source,
        direction: side,
        raw,
        frame: parseFrame(raw),
    });
}

function emitLog(source, side, message, data) {
    emitMonitor({
        type: 'log',
        source,
        side,
        message,
        data,
    });
}

function parseFrame(raw) {
    try {
        const frame = JSON.parse(raw);
        if (!Array.isArray(frame)) {
            return null;
        }
        return frame;
    } catch (err) {
        return null;
    }
}

module.exports = {
    HOST,
    PORT,
    DEFAULT_URL,
    CHARGER_ID,
    PROTOCOL,
    MONITOR_HOST,
    MONITOR_PORT,
    now,
    log,
    logRaw,
    emitMonitor,
    emitRawFrame,
    emitLog,
};
