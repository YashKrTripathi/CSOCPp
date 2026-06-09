# OCPP Client Server Communication Demo

This demo is for showing client-server communication using OCPP over WebSocket.

## Roles

- Backend / CSMS: represented by `RPCServer`.
- IoT Charger: represented by `RPCClient`.

In real EV charging systems, the charging station connects to the central backend through a WebSocket URL. After the connection is open, both sides exchange OCPP request/response messages.

## Run Automatically

Use this when presenting the full flow quickly:

```sh
npm run demo:scripted
```

## Run In Three Separate Terminals

This is the clearest way to show client-server communication.

On Windows, double-click:

```text
start.bat
```

It opens:

- Terminal 1: OCPP Output Centre
- Terminal 2: OCPP CSMS server
- Terminal 3: OCPP charger client

You can also start them manually:

```sh
npm run demo:monitor
```

In another terminal:

```sh
npm run demo:server
```

In a third terminal:

```sh
npm run demo:client
```

Type commands only in the charger client terminal.

- Charger client terminal: clean command input and charger-side acknowledgements.
- CSMS server terminal: clean backend-side events and session state.
- OCPP Output Centre terminal: detailed decoded protocol timeline with raw OCPP-J frames.

Suggested three-terminal flow:

```text
connect
boot
boot-invalid
heartbeat
authorize DEMO_USER
status Preparing
meter 1.25
meter 2.1
disconnect
exit
```

What happens:

- `connect` opens the WebSocket session from charger to CSMS.
- `boot` sends a valid `BootNotification`.
- `boot-invalid` demonstrates an OCPP `CALLERROR`.
- `status Preparing` causes the server to send `RemoteStartTransaction`.
- `meter 2.1` crosses the demo threshold and causes the server to send `RemoteStopTransaction`.
- The server terminal shows the backend side of the communication.
- The client terminal shows charger-side input and responses.
- The Output Centre shows the real protocol frames:

```text
CALL CHARGER -> CSMS BootNotification
[2,"message-id","BootNotification",{...}]

CALLRESULT CSMS -> CHARGER message-id
[3,"message-id",{"status":"Accepted"}]

CALLERROR CSMS -> CHARGER FormationViolation
[4,"message-id","FormationViolation","...",{...}]
```

It demonstrates:

1. Backend starts a WebSocket OCPP server.
2. Unauthorized charger `BAD_CHARGER` is rejected during the handshake.
3. Authorized charger `CHARGER_001` connects.
4. Charger sends `BootNotification`.
5. Charger sends an invalid `BootNotification` and receives an OCPP `CALLERROR`.
6. Charger sends `Heartbeat`.
7. Charger sends `StatusNotification`.
8. Backend sends `RemoteStartTransaction`.
9. Charger sends `StartTransaction`.
10. Charger sends live `MeterValues`.
11. Backend sends a power cutoff command.
12. Backend sends `RemoteStopTransaction`.
13. Charger sends `StopTransaction`.
14. The demo simulates a network drop and reconnects the charger.

## Run Interactively

Use this when you want one terminal to run the older combined demo:

```sh
npm run demo:cli
```

Suggested command sequence:

```text
bad-auth
connect
boot
boot-invalid
heartbeat
status Preparing
start
meter 1.5
meter-auto
meter-auto-stop
kill
stop
reconnect
disconnect
exit
```

## What To Explain

The demo uses real WebSocket RPC communication from the `ocpp-rpc` library. The message names are OCPP 1.6-style method names.

## Technical Points To Highlight

### 1. OCPP-J Frame Format

The raw log shows the JSON array that travels over WebSocket.

Request / CALL:

```text
[2,"message-id","BootNotification",{...}]
```

Response / CALLRESULT:

```text
[3,"message-id",{"status":"Accepted"}]
```

Error / CALLERROR:

```text
[4,"message-id","FormationViolation","Invalid payload",{...}]
```

### 2. Client And Server Roles

The backend / CSMS is created with:

```js
new RPCServer({ protocols: ['ocpp1.6'] })
```

The IoT charger is created with:

```js
new RPCClient({
  endpoint: 'ws://127.0.0.1:3000',
  identity: 'CHARGER_001',
  protocols: ['ocpp1.6']
})
```

### 3. Handshake Authentication

The server checks the charger identity before accepting the WebSocket session. The scripted demo rejects `BAD_CHARGER` and accepts `CHARGER_001`.

### 4. Bidirectional RPC

OCPP is bidirectional:

- Charger calls backend: `BootNotification`, `Heartbeat`, `StatusNotification`, `StartTransaction`, `MeterValues`, `StopTransaction`.
- Backend calls charger: `RemoteStartTransaction`, `RemoteStopTransaction`, `KillPower`.

### 5. Validation And Errors

The `boot-invalid` command sends an incomplete `BootNotification`. The backend rejects it with `FormationViolation`, which is an OCPP error response.

### 6. Live Telemetry

The `meter-auto` command periodically sends `MeterValues` to simulate live energy delivery from the charger.

### 7. Network Behavior

The `reconnect` command simulates a dropped charger connection and then opens a new WebSocket session.

- `BootNotification`: charger tells backend it is online.
- `Heartbeat`: charger checks in with backend.
- `StatusNotification`: charger reports connector state.
- `RemoteStartTransaction`: backend asks charger to start charging.
- `StartTransaction`: charger confirms a charging session started.
- `MeterValues`: charger reports energy usage.
- `RemoteStopTransaction`: backend asks charger to stop.
- `StopTransaction`: charger confirms the session ended.

The CLI logs show message direction:

```text
[CHARGER -> CSMS] BootNotification
[CSMS -> CHARGER] RemoteStartTransaction
```

This proves client-server communication using OCPP-style messages over WebSocket.
