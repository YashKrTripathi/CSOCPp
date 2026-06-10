const { RPCServer, createRPCError } = require('./ocpp-lib');
const { CHARGER_ID, HOST, PORT, PROTOCOL, emitLog, emitRawFrame, log, now } = require('./ocpp-common');

let server;
let activeClient = null;
let activeTransactionId = null;
let nextTransactionId = 2001;
let lastMeterKwh = 0;
let remoteStartSent = false;
let remoteStopSent = false;

async function startServer() {
    server = new RPCServer({
        protocols: [PROTOCOL],
        strictMode: false,
        callConcurrency: 4,
    });

    server.auth((accept, reject, handshake) => {
        if (handshake.identity !== CHARGER_ID) {
            log('AUTH', `Rejected charger ${handshake.identity}`);
            emitLog('server', 'AUTH', `Rejected charger ${handshake.identity}`);
            reject(401, 'Unknown charger');
            return;
        }

        log('AUTH', `Accepted charger ${handshake.identity}`);
        emitLog('server', 'AUTH', `Accepted charger ${handshake.identity}`);
        accept();
    });

    server.on('client', (client) => {
        activeClient = client;
        remoteStartSent = false;
        remoteStopSent = false;
        log('SERVER', `Charger connected: ${client.identity}`);
        emitLog('server', 'SERVER', `Charger connected: ${client.identity}`);

        client.on('message', (event) => {
            emitRawFrame('server', event.outbound ? 'CSMS -> CHARGER' : 'CHARGER -> CSMS', event);
        });

        client.handle('BootNotification', ({ params }) => {
            log('CHARGER -> CSMS', 'BootNotification received');
            emitLog('server', 'CHARGER -> CSMS', 'BootNotification', params);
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
            log('CHARGER -> CSMS', 'Heartbeat received');
            emitLog('server', 'CHARGER -> CSMS', 'Heartbeat', params);
            return { currentTime: now() };
        });

        client.handle('Authorize', ({ params }) => {
            log('CHARGER -> CSMS', `Authorize received for ${params.idTag || 'UNKNOWN'}`);
            emitLog('server', 'CHARGER -> CSMS', 'Authorize', params);
            return {
                idTagInfo: {
                    status: params.idTag ? 'Accepted' : 'Invalid',
                },
            };
        });

        client.handle('StatusNotification', ({ params }) => {
            log('CHARGER -> CSMS', `StatusNotification: ${params.status}`);
            emitLog('server', 'CHARGER -> CSMS', 'StatusNotification', params);
            if (params.status === 'Preparing' && !remoteStartSent) {
                remoteStartSent = true;
                setImmediate(() => requestRemoteStart(client));
            }
            return {};
        });

        client.handle('StartTransaction', ({ params }) => {
            activeTransactionId = nextTransactionId++;
            lastMeterKwh = params.meterStart / 1000;
            log('CHARGER -> CSMS', `StartTransaction accepted as ${activeTransactionId}`);
            emitLog('server', 'CHARGER -> CSMS', 'StartTransaction', params);
            return {
                transactionId: activeTransactionId,
                idTagInfo: { status: 'Accepted' },
            };
        });

        client.handle('MeterValues', ({ params }) => {
            const value = params.meterValue?.[0]?.sampledValue?.[0]?.value;
            lastMeterKwh = Number(value);
            log('CHARGER -> CSMS', `MeterValues: ${lastMeterKwh} kWh`);
            emitLog('server', 'CHARGER -> CSMS', 'MeterValues', params);
            if (lastMeterKwh >= 2 && !remoteStopSent) {
                remoteStopSent = true;
                setImmediate(() => requestRemoteStop(client));
            }
            return {};
        });

        client.handle('StopTransaction', ({ params }) => {
            log('CHARGER -> CSMS', `StopTransaction received, meterStop=${params.meterStop}`);
            emitLog('server', 'CHARGER -> CSMS', 'StopTransaction', params);
            activeTransactionId = null;
            return {
                idTagInfo: { status: 'Accepted' },
            };
        });

        client.on('close', () => {
            log('SERVER', `Charger disconnected: ${client.identity}`);
            log('SERVER', 'Session stopped');
            emitLog('server', 'SERVER', `Charger disconnected: ${client.identity}`);
            emitLog('server', 'SERVER', 'Session stopped');
            if (activeClient === client) {
                activeClient = null;
            }
        });
    });

    const httpServer = await server.listen(PORT, HOST);
    const port = httpServer.address().port;
    log('SERVER', `OCPP CSMS listening on ws://${HOST}:${port}`);
    log('SERVER', 'Waiting for charger client...');
    emitLog('server', 'SERVER', `OCPP CSMS listening on ws://${HOST}:${port}`);
}

async function requestRemoteStart(client) {
    if (!client || client.state !== client.constructor.OPEN) {
        return;
    }

    const response = await client.call('RemoteStartTransaction', {
        connectorId: 1,
        idTag: 'TEST_USER',
    });
    log('CSMS -> CHARGER', 'RemoteStartTransaction sent');
    emitLog('server', 'CHARGER -> CSMS', 'RemoteStartTransaction.conf', response);
}

async function requestRemoteStop(client) {
    if (!client || client.state !== client.constructor.OPEN || !activeTransactionId) {
        return;
    }

    const response = await client.call('RemoteStopTransaction', {
        transactionId: activeTransactionId,
    });
    log('CSMS -> CHARGER', 'RemoteStopTransaction sent');
    emitLog('server', 'CHARGER -> CSMS', 'RemoteStopTransaction.conf', response);
}

async function shutdown() {
    if (server) {
        await server.close().catch(() => {});
    }
    log('SERVER', 'Stopped');
}

process.on('SIGINT', async () => {
    await shutdown();
    process.exit(0);
});

startServer().catch((err) => {
    log('ERROR', err.message);
    process.exit(1);
});
