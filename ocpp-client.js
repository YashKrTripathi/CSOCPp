const readline = require('readline');
const { RPCClient } = require('./ocpp-lib');
const { CHARGER_ID, DEFAULT_URL, PROTOCOL, emitLog, emitRawFrame, log, now } = require('./ocpp-common');

let client;
let activeTransactionId = null;
let lastMeterKwh = 0;
let autoMeterTimer = null;

function prompt() {
    process.stdout.write('\ncharger> ');
}

function ensureConnected() {
    if (!client || client.state !== RPCClient.OPEN) {
        throw new Error('Client is not connected. Run "connect" first.');
    }
}

async function connect() {
    if (client && client.state === RPCClient.OPEN) {
        log('CLIENT', 'Already connected');
        return;
    }

    client = new RPCClient({
        endpoint: DEFAULT_URL,
        identity: CHARGER_ID,
        protocols: [PROTOCOL],
        strictMode: false,
        callConcurrency: 4,
    });

    client.on('message', (event) => {
        emitRawFrame('client', event.outbound ? 'CHARGER -> CSMS' : 'CSMS -> CHARGER', event);
    });

    client.handle('RemoteStartTransaction', ({ params }) => {
        log('CSMS -> CHARGER', `RemoteStartTransaction received for ${params.idTag}`);
        emitLog('client', 'CSMS -> CHARGER', 'RemoteStartTransaction', params);
        setImmediate(async () => {
            try {
                await startTransaction(params.idTag || 'TEST_USER');
            } catch (err) {
                log('CLIENT', `StartTransaction failed: ${err.message}`);
            }
        });
        return { status: 'Accepted' };
    });

    client.handle('RemoteStopTransaction', ({ params }) => {
        log('CSMS -> CHARGER', `RemoteStopTransaction received for transaction ${params.transactionId}`);
        emitLog('client', 'CSMS -> CHARGER', 'RemoteStopTransaction', params);
        setImmediate(async () => {
            try {
                await stopTransaction('Remote');
            } catch (err) {
                log('CLIENT', `StopTransaction failed: ${err.message}`);
            }
        });
        return { status: 'Accepted' };
    });

    await client.connect();
    log('CLIENT', `Connected to ${DEFAULT_URL} as ${CHARGER_ID}`);
    emitLog('client', 'CLIENT', `Connected to ${DEFAULT_URL} as ${CHARGER_ID}`);
}

async function boot(valid = true) {
    ensureConnected();
    const payload = valid
        ? {
            chargePointVendor: 'MiniProject',
            chargePointModel: 'Two Terminal IoT Charger',
        }
        : {
            chargePointVendor: 'MiniProject',
        };

    try {
        const response = await client.call('BootNotification', payload);
        log('CSMS -> CHARGER', `BootNotification.conf ${response.status}`);
        emitLog('client', 'CSMS -> CHARGER', 'BootNotification.conf', response);
    } catch (err) {
        log('VALIDATION', `BootNotification rejected: ${err.code || err.message}`);
        emitLog('client', 'VALIDATION', `BootNotification rejected: ${err.code || err.message}`);
    }
}

async function heartbeat() {
    ensureConnected();
    const response = await client.call('Heartbeat', {});
    log('CSMS -> CHARGER', `Heartbeat.conf ${response.currentTime}`);
    emitLog('client', 'CSMS -> CHARGER', 'Heartbeat.conf', response);
}

async function authorize(idTag = 'TEST_USER') {
    ensureConnected();
    const response = await client.call('Authorize', { idTag });
    log('CSMS -> CHARGER', `Authorize.conf ${response.idTagInfo.status}`);
    emitLog('client', 'CSMS -> CHARGER', 'Authorize.conf', response);
}

async function status(value = 'Available') {
    ensureConnected();
    const response = await client.call('StatusNotification', {
        connectorId: 1,
        errorCode: 'NoError',
        status: value,
        timestamp: now(),
    });
    log('CSMS -> CHARGER', `StatusNotification.conf for ${value}`);
    emitLog('client', 'CSMS -> CHARGER', 'StatusNotification.conf', response);
}

async function startTransaction(idTag = 'TEST_USER') {
    ensureConnected();
    const response = await client.call('StartTransaction', {
        connectorId: 1,
        idTag,
        meterStart: Math.round(lastMeterKwh * 1000),
        timestamp: now(),
    });
    activeTransactionId = response.transactionId;
    log('CSMS -> CHARGER', `StartTransaction.conf transaction=${activeTransactionId}`);
    emitLog('client', 'CSMS -> CHARGER', 'StartTransaction.conf', response);
}

async function meter(kwh) {
    ensureConnected();
    if (!Number.isFinite(kwh) || kwh < 0) {
        throw new Error('Meter value must be a positive number, for example: meter 1.5');
    }
    if (!activeTransactionId) {
        throw new Error('No active transaction yet. Use "status Preparing" and wait for RemoteStartTransaction.');
    }

    lastMeterKwh = kwh;
    const response = await client.call('MeterValues', {
        connectorId: 1,
        transactionId: activeTransactionId,
        meterValue: [{
            timestamp: now(),
            sampledValue: [{
                value: String(kwh),
                unit: 'kWh',
                measurand: 'Energy.Active.Import.Register',
            }],
        }],
    });
    log('CSMS -> CHARGER', `MeterValues.conf ${kwh} kWh`);
    emitLog('client', 'CSMS -> CHARGER', 'MeterValues.conf', response);
}

async function stopTransaction(reason = 'Local') {
    ensureConnected();
    if (!activeTransactionId) {
        throw new Error('No active transaction to stop.');
    }

    const response = await client.call('StopTransaction', {
        transactionId: activeTransactionId,
        meterStop: Math.round(lastMeterKwh * 1000),
        timestamp: now(),
        reason,
    });
    activeTransactionId = null;
    log('CSMS -> CHARGER', 'StopTransaction.conf accepted');
    emitLog('client', 'CSMS -> CHARGER', 'StopTransaction.conf', response);
}

function startAutoMeter() {
    ensureConnected();
    if (!activeTransactionId) {
        throw new Error('No active transaction yet.');
    }
    if (autoMeterTimer) {
        log('AUTO METER', 'Already running');
        return;
    }

    log('AUTO METER', 'Started automatic MeterValues');
    autoMeterTimer = setInterval(async () => {
        try {
            await meter(Number((lastMeterKwh + 0.25).toFixed(2)));
        } catch (err) {
            log('AUTO METER', `Stopped: ${err.message}`);
            stopAutoMeter();
        }
    }, 1000);
}

function stopAutoMeter() {
    if (autoMeterTimer) {
        clearInterval(autoMeterTimer);
        autoMeterTimer = null;
        log('AUTO METER', 'Stopped automatic MeterValues');
    }
}

async function disconnect() {
    stopAutoMeter();
    if (client && client.state !== RPCClient.CLOSED) {
        await client.close();
    }
    log('CLIENT', 'Disconnected');
    emitLog('client', 'CLIENT', 'Disconnected');
}

function printHelp() {
    console.log(`
Commands:
  connect             Connect charger client to CSMS
  boot                Send valid BootNotification
  boot-invalid        Send invalid BootNotification and show CALLERROR
  heartbeat           Send Heartbeat
  authorize <idTag>   Send Authorize
  status <value>      Send StatusNotification, e.g. status Preparing
  meter <kwh>         Send MeterValues, e.g. meter 1.5
  meter-auto          Send MeterValues every second
  meter-auto-stop     Stop automatic MeterValues
  stop                Send local StopTransaction
  disconnect          Close charger connection
  help                Show this help
  exit                Disconnect and close client terminal

Tip: run "status Preparing" after boot. The server will respond with RemoteStartTransaction.
Tip: send "meter 2.1" to cross the threshold. The server will respond with RemoteStopTransaction.
`);
}

async function handleCommand(input) {
    const [command, ...args] = input.trim().split(/\s+/);
    if (!command) {
        return;
    }

    switch (command.toLowerCase()) {
        case 'connect':
            await connect();
            break;
        case 'boot':
            await boot(true);
            break;
        case 'boot-invalid':
            await boot(false);
            break;
        case 'heartbeat':
            await heartbeat();
            break;
        case 'authorize':
            await authorize(args[0] || 'TEST_USER');
            break;
        case 'status':
            await status(args.join(' ') || 'Available');
            break;
        case 'meter':
            await meter(Number(args[0]));
            break;
        case 'meter-auto':
            startAutoMeter();
            break;
        case 'meter-auto-stop':
            stopAutoMeter();
            break;
        case 'stop':
            await stopTransaction('Local');
            break;
        case 'disconnect':
            await disconnect();
            break;
        case 'help':
            printHelp();
            break;
        case 'exit':
            await disconnect();
            process.exit(0);
            break;
        default:
            log('CLIENT', `Unknown command "${command}". Run "help" for commands.`);
    }
}

async function runScripted() {
    const steps = [
        'connect',
        'boot',
        'boot-invalid',
        'heartbeat',
        'authorize TEST_USER',
        'status Preparing',
        'meter 1.25',
        'meter 2.1',
        'disconnect',
    ];

    for (const step of steps) {
        console.log(`\ncharger> ${step}`);
        await handleCommand(step);
        await new Promise((resolve) => setTimeout(resolve, 150));
    }
}

async function runInteractive() {
    printHelp();
    prompt();

    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
        terminal: true,
    });

    rl.on('line', async (line) => {
        try {
            await handleCommand(line);
        } catch (err) {
            log('ERROR', err.message);
        }
        prompt();
    });

    rl.on('close', async () => {
        await disconnect();
    });
}

if (process.argv.includes('--scripted')) {
    runScripted().catch(async (err) => {
        log('ERROR', err.message);
        await disconnect();
        process.exit(1);
    });
} else {
    runInteractive().catch(async (err) => {
        log('ERROR', err.message);
        process.exit(1);
    });
}
