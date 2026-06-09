const dgram = require('dgram');
const { HOST, MONITOR_PORT } = require('./ocpp-demo-common');

const server = dgram.createSocket('udp4');

function printHeader() {
    console.clear();
    console.log('============================================================');
    console.log('                 OCPP OUTPUT CENTRE');
    console.log('============================================================');
    console.log('Raw OCPP-J frames and high-level protocol events appear here.');
    console.log('Message types: 2 = CALL, 3 = CALLRESULT, 4 = CALLERROR');
    console.log('------------------------------------------------------------');
}

function formatTime(timestamp) {
    return timestamp.slice(11, 19);
}

function frameLabel(direction, frame) {
    if (!frame || !Array.isArray(frame)) {
        return 'RAW';
    }

    const [messageType, messageId, third, fourth] = frame;
    if (messageType === 2) {
        return `CALL ${direction} ${third}`;
    }
    if (messageType === 3) {
        return `CALLRESULT ${direction} ${messageId}`;
    }
    if (messageType === 4) {
        return `CALLERROR ${direction} ${third}`;
    }
    return `TYPE ${messageType}`;
}

function printEvent(event) {
    const time = formatTime(event.timestamp);

    if (event.type === 'raw') {
        const label = frameLabel(event.direction, event.frame);
        console.log(`[${time}] ${label}`);
        console.log(`         ${event.raw}`);
        return;
    }

    if (event.type === 'log') {
        const data = event.data === undefined ? '' : ` ${JSON.stringify(event.data)}`;
        console.log(`[${time}] ${event.side} ${event.message}${data}`);
    }
}

server.on('message', (buffer) => {
    try {
        printEvent(JSON.parse(buffer.toString()));
    } catch (err) {
        console.log(`[monitor] ignored malformed event: ${buffer.toString()}`);
    }
});

server.on('listening', () => {
    printHeader();
    console.log(`[monitor] OCPP OUTPUT CENTRE listening on udp://${HOST}:${MONITOR_PORT}`);
    console.log('');
});

server.bind(MONITOR_PORT, HOST);
