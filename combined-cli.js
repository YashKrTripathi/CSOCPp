const readline = require('readline');
const { RPCServer, RPCClient, createRPCError } = require('./ocpp-lib');

const HOST = '127.0.0.1';
const PORT = Number(process.env.OCPP_PORT || 3000);
const CHARGER_ID = 'CHARGER_001';
const PROTOCOL = 'ocpp1.6';

let server;
let httpServer;
let serverPort = PORT;
let charger;
let connectedCharger;
let activeTransactionId = null;
let nextTransactionId = 1001;
let lastMeterKwh = 0;
let autoMeterTimer = null;

function log(side, message, data) {
    const suffix = data === undefined ? '' : ` ${JSON.stringify(data)}`;
    console.log(`[${side}] ${message}${suffix}`);
}

function logRaw(side, event) {
    log(`RAW ${side}`, event.message.toString());
}

function prompt() {
    process.stdout.write('\nocpp> ');
}

function now() {
    return new Date().toISOString();
}

function ensureChargerConnected() {
    if (!charger || charger.state !== RPCClient.OPEN) {
        throw new Error('Charger is not connected. Run "connect" first.');
    }
}

function ensureBackendHasCharger() {
    if (!connectedCharger || connectedCharger.state !== RPCClient.OPEN) {
        throw new Error('Backend has no connected charger. Run "connect" first.');
    }
}

async function startServer() {
    server = new RPCServer({
        protocols: [PROTOCOL],
        strictMode: false,
        callConcurrency: 4,
    });

    server.auth((accept, reject, handshake) => {
        if (handshake.identity !== CHARGER_ID) {
            log('AUTH', `Rejected charger ${handshake.identity}`);
            reject(401, 'Unknown charger');
            return;
        }

        log('AUTH', `Accepted charger ${handshake.identity} with protocol ${PROTOCOL}`);
        accept();
    });

    server.on('client', (client) => {
        connectedCharger = client;
        log('CSMS', `Charger connected: ${client.identity}`);

        client.handle('BootNotification', ({ params }) => {
            log('CHARGER -> CSMS', 'BootNotification', params);
            if (!params.chargePointVendor || !params.chargePointModel) {
                throw createRPCError(
                    'FormationViolation',
                    'BootNotification requires chargePointVendor and chargePointModel',
                    { required: ['chargePointVendor', 'chargePointModel'] },
                );
            }
            return {
                status: 'Accepted',
                currentTime: now(),
                interval: 30,
            };
        });

        client.handle('Heartbeat', ({ params }) => {
            log('CHARGER -> CSMS', 'Heartbeat', params);
            return { currentTime: now() };
        });

        client.handle('StatusNotification', ({ params }) => {
            log('CHARGER -> CSMS', 'StatusNotification', params);
            return {};
        });

        client.handle('StartTransaction', ({ params }) => {
            activeTransactionId = nextTransactionId++;
            log('CHARGER -> CSMS', 'StartTransaction', params);
            return {
                transactionId: activeTransactionId,
                idTagInfo: { status: 'Accepted' },
            };
        });

        client.handle('MeterValues', ({ params }) => {
            const value = params.meterValue?.[0]?.sampledValue?.[0]?.value;
            lastMeterKwh = Number(value);
            log('CHARGER -> CSMS', 'MeterValues', params);
            return {};
        });

        client.handle('StopTransaction', ({ params }) => {
            log('CHARGER -> CSMS', 'StopTransaction', params);
            activeTransactionId = null;
            return {
                idTagInfo: { status: 'Accepted' },
            };
        });

        client.on('close', () => {
            log('CSMS', `Charger disconnected: ${client.identity}`);
            if (connectedCharger === client) {
                connectedCharger = null;
            }
        });
    });

    httpServer = await server.listen(PORT, HOST);
    serverPort = httpServer.address().port;
    log('CSMS', `Server listening on ws://${HOST}:${serverPort}`);
}

async function connectCharger() {
    if (charger && charger.state === RPCClient.OPEN) {
        log('CHARGER', 'Already connected');
        return;
    }

    charger = new RPCClient({
        endpoint: `ws://${HOST}:${serverPort}`,
        identity: CHARGER_ID,
        protocols: [PROTOCOL],
        strictMode: false,
        callConcurrency: 4,
    });

    charger.on('message', (event) => {
        logRaw(event.outbound ? 'CHARGER -> CSMS' : 'CSMS -> CHARGER', event);
    });

    charger.handle('RemoteStartTransaction', ({ params }) => {
        log('CSMS -> CHARGER', 'RemoteStartTransaction', params);
        setImmediate(async () => {
            try {
                await sendStartTransaction(params.idTag || 'TEST_USER');
            } catch (err) {
                log('CHARGER', `Could not send StartTransaction: ${err.message}`);
            }
        });
        return { status: 'Accepted' };
    });

    charger.handle('RemoteStopTransaction', ({ params }) => {
        log('CSMS -> CHARGER', 'RemoteStopTransaction', params);
        setImmediate(async () => {
            try {
                await sendStopTransaction('Remote');
            } catch (err) {
                log('CHARGER', `Could not send StopTransaction: ${err.message}`);
            }
        });
        return { status: 'Accepted' };
    });

    charger.handle('KillPower', ({ params }) => {
        log('CSMS -> CHARGER', 'KillPower', params);
        return { status: 'PowerCutoffExecuted' };
    });

    await charger.connect();
    log('CHARGER', `Connected as ${CHARGER_ID}`);
}

async function sendBootNotification() {
    ensureChargerConnected();
    const response = await charger.call('BootNotification', {
        chargePointVendor: 'MiniProject',
        chargePointModel: 'IoT Fast Charger Demo',
    });
    log('CSMS -> CHARGER', 'BootNotification.conf', response);
}

async function sendInvalidBootNotification() {
    ensureChargerConnected();
    try {
        await charger.call('BootNotification', {
            chargePointVendor: 'MiniProject',
        });
    } catch (err) {
        log('VALIDATION', `Invalid BootNotification rejected: ${err.code || err.message}`);
    }
}

async function sendHeartbeat() {
    ensureChargerConnected();
    const response = await charger.call('Heartbeat', {});
    log('CSMS -> CHARGER', 'Heartbeat.conf', response);
}

async function sendStatus(status = 'Available') {
    ensureChargerConnected();
    await charger.call('StatusNotification', {
        connectorId: 1,
        errorCode: 'NoError',
        status,
        timestamp: now(),
    });
    log('CSMS -> CHARGER', 'StatusNotification.conf', {});
}

async function sendStartTransaction(idTag) {
    ensureChargerConnected();
    const response = await charger.call('StartTransaction', {
        connectorId: 1,
        idTag,
        meterStart: Math.round(lastMeterKwh * 1000),
        timestamp: now(),
    });
    activeTransactionId = response.transactionId;
    log('CSMS -> CHARGER', 'StartTransaction.conf', response);
}

async function sendMeterValues(kwh) {
    ensureChargerConnected();
    if (!Number.isFinite(kwh) || kwh < 0) {
        throw new Error('Meter value must be a positive number, for example: meter 2.5');
    }
    if (!activeTransactionId) {
        throw new Error('No active transaction. Run "start" first.');
    }

    await charger.call('MeterValues', {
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
    log('CSMS -> CHARGER', 'MeterValues.conf', {});
}

async function sendStopTransaction(reason = 'Local') {
    ensureChargerConnected();
    if (!activeTransactionId) {
        throw new Error('No active transaction to stop.');
    }

    const response = await charger.call('StopTransaction', {
        transactionId: activeTransactionId,
        meterStop: Math.round(lastMeterKwh * 1000),
        timestamp: now(),
        reason,
    });
    log('CSMS -> CHARGER', 'StopTransaction.conf', response);
}

async function requestRemoteStart() {
    ensureBackendHasCharger();
    const response = await connectedCharger.call('RemoteStartTransaction', {
        connectorId: 1,
        idTag: 'TEST_USER',
    });
    log('CHARGER -> CSMS', 'RemoteStartTransaction.conf', response);
}

async function requestRemoteStop() {
    ensureBackendHasCharger();
    const response = await connectedCharger.call('RemoteStopTransaction', {
        transactionId: activeTransactionId,
    });
    log('CHARGER -> CSMS', 'RemoteStopTransaction.conf', response);
}

async function requestKillPower() {
    ensureBackendHasCharger();
    const response = await connectedCharger.call('KillPower', {
        chargerId: CHARGER_ID,
        reason: 'Energy cap met',
    });
    log('CHARGER -> CSMS', 'KillPower.conf', response);
}

async function tryBadChargerAuth() {
    const badCharger = new RPCClient({
        endpoint: `ws://${HOST}:${serverPort}`,
        identity: 'BAD_CHARGER',
        protocols: [PROTOCOL],
        strictMode: false,
    });

    try {
        await badCharger.connect();
    } catch (err) {
        log('AUTH', `BAD_CHARGER connection failed: ${err.message}`);
    } finally {
        await badCharger.close().catch(() => {});
    }
}

async function startAutoMeter() {
    ensureChargerConnected();
    if (!activeTransactionId) {
        throw new Error('No active transaction. Run "start" first.');
    }
    if (autoMeterTimer) {
        log('AUTO METER', 'Already running');
        return;
    }

    log('AUTO METER', 'Started automatic MeterValues');
    autoMeterTimer = setInterval(async () => {
        try {
            lastMeterKwh = Number((lastMeterKwh + 0.25).toFixed(2));
            await sendMeterValues(lastMeterKwh);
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

async function runAutoMeterTicks(count) {
    await startAutoMeter();
    for (let i = 0; i < count; i++) {
        lastMeterKwh = Number((lastMeterKwh + 0.25).toFixed(2));
        await sendMeterValues(lastMeterKwh);
    }
    stopAutoMeter();
}

async function simulateNetworkDropAndReconnect() {
    ensureChargerConnected();
    log('NETWORK', 'Simulated connection drop');
    await charger.close({ force: true });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await connectCharger();
    log('RECONNECT', 'Charger reconnected');
}

async function disconnectCharger() {
    stopAutoMeter();
    if (!charger || charger.state === RPCClient.CLOSED) {
        log('CHARGER', 'Already disconnected');
        return;
    }
    await charger.close();
    log('CHARGER', 'Disconnected');
}

function printHelp() {
    console.log(`
Commands:
  connect             Connect simulated charger to CSMS
  boot                Charger sends BootNotification
  boot-invalid        Charger sends an invalid BootNotification payload
  heartbeat           Charger sends Heartbeat
  status <value>      Charger sends StatusNotification, e.g. status Charging
  start               CSMS sends RemoteStartTransaction to charger
  meter <kwh>         Charger sends MeterValues, e.g. meter 2.5
  meter-auto          Start automatic MeterValues every second
  meter-auto-stop     Stop automatic MeterValues
  stop                CSMS sends RemoteStopTransaction to charger
  kill                CSMS sends KillPower to charger
  bad-auth            Try connecting an unauthorized charger
  reconnect           Simulate a connection drop, then reconnect
  disconnect          Disconnect charger
  help                Show this help
  exit                Stop application
`);
}

async function handleCommand(input) {
    const [command, ...args] = input.trim().split(/\s+/);

    if (!command) {
        return;
    }

    switch (command.toLowerCase()) {
        case 'connect':
            await connectCharger();
            break;
        case 'boot':
            await sendBootNotification();
            break;
        case 'boot-invalid':
            await sendInvalidBootNotification();
            break;
        case 'heartbeat':
            await sendHeartbeat();
            break;
        case 'status':
            await sendStatus(args.join(' ') || 'Available');
            break;
        case 'start':
            await requestRemoteStart();
            break;
        case 'meter':
            await sendMeterValues(Number(args[0]));
            break;
        case 'meter-auto':
            await startAutoMeter();
            break;
        case 'meter-auto-stop':
            stopAutoMeter();
            break;
        case 'stop':
            await requestRemoteStop();
            break;
        case 'kill':
            await requestKillPower();
            break;
        case 'bad-auth':
            await tryBadChargerAuth();
            break;
        case 'reconnect':
            await simulateNetworkDropAndReconnect();
            break;
        case 'disconnect':
            await disconnectCharger();
            break;
        case 'help':
            printHelp();
            break;
        case 'exit':
            await shutdown();
            process.exit(0);
            break;
        default:
            log('SYSTEM', `Unknown command "${command}". Run "help" for commands.`);
    }
}

async function shutdown() {
    stopAutoMeter();
    if (charger && charger.state !== RPCClient.CLOSED) {
        await charger.close().catch(() => {});
    }
    if (server) {
        await server.close().catch(() => {});
    } else if (httpServer) {
        await new Promise((resolve) => httpServer.close(resolve));
    }
    log('SYSTEM', 'Demo stopped');
}

async function runScriptedDemo() {
    const steps = [
        'bad-auth',
        'connect',
        'boot',
        'boot-invalid',
        'heartbeat',
        'status Preparing',
        'start',
        'meter 1.5',
        'meter-auto-scripted',
        'kill',
        'stop',
        'reconnect',
        'disconnect',
    ];

    for (const step of steps) {
        console.log(`\nocpp> ${step}`);
        if (step === 'meter-auto-scripted') {
            await runAutoMeterTicks(2);
        } else {
            await handleCommand(step);
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
    await shutdown();
}

async function runInteractiveDemo() {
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
        await shutdown();
    });
}

async function main() {
    await startServer();

    if (process.argv.includes('--scripted')) {
        await runScriptedDemo();
        return;
    }

    await runInteractiveDemo();
}

main().catch(async (err) => {
    log('ERROR', err.message);
    await shutdown();
    process.exit(1);
});
