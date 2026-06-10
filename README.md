# OCPP Client Server Communication

This project shows client-server communication using OCPP over WebSocket.

## Roles

- Backend / CSMS: represented by `RPCServer`.
- IoT Charger: represented by `RPCClient`.
- OCPP Output Centre: shows decoded protocol flow and raw OCPP-J frames.

In EV charging systems, the charging station connects to the central backend through a WebSocket URL. After the connection is open, both sides exchange OCPP request/response messages.

## Setup

Install Node.js 18+ or 20+, then run:

```sh
npm install
```

## Run In Three Separate Terminals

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
npm run monitor
```

In another terminal:

```sh
npm run server
```

In a third terminal:

```sh
npm run client
```

Type commands only in the charger client terminal.

- Charger client terminal: clean command input and charger-side acknowledgements.
- CSMS server terminal: clean backend-side events and session state.
- OCPP Output Centre terminal: detailed decoded protocol timeline with raw OCPP-J frames.

Suggested flow:

```text
connect
boot
boot-invalid
heartbeat
authorize TEST_USER
status Preparing
meter 1.25
meter 2.1
disconnect
exit
```

## What Happens

- `connect` opens the WebSocket session from charger to CSMS.
- `boot` sends a valid `BootNotification`.
- `boot-invalid` shows an OCPP `CALLERROR`.
- `status Preparing` causes the server to send `RemoteStartTransaction`.
- `meter 2.1` crosses the threshold and causes the server to send `RemoteStopTransaction`.
- The server terminal shows the backend side of the communication.
- The client terminal shows charger-side input and responses.
- The Output Centre shows real protocol frames:

```text
CALL CHARGER -> CSMS BootNotification
[2,"message-id","BootNotification",{...}]

CALLRESULT CSMS -> CHARGER message-id
[3,"message-id",{"status":"Accepted"}]

CALLERROR CSMS -> CHARGER FormationViolation
[4,"message-id","FormationViolation","...",{...}]
```

## Automated Run

Use this when presenting the full flow quickly in one terminal:

```sh
npm run scripted
```

## Combined Interactive Run

Use this when you want one terminal to run both sides:

```sh
npm run combined
```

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

The server checks the charger identity before accepting the WebSocket session. `BAD_CHARGER` is rejected and `CHARGER_001` is accepted.

### 4. Bidirectional RPC

OCPP is bidirectional:

- Charger calls backend: `BootNotification`, `Heartbeat`, `Authorize`, `StatusNotification`, `StartTransaction`, `MeterValues`, `StopTransaction`.
- Backend calls charger: `RemoteStartTransaction`, `RemoteStopTransaction`.

### 5. Validation And Errors

The `boot-invalid` command sends an incomplete `BootNotification`. The backend rejects it with `FormationViolation`, which is an OCPP error response.

### 6. Live Telemetry

`MeterValues` simulates live energy delivery from the charger.

## Environment

Optional variables:

```text
OCPP_PORT=3000
OCPP_URL=ws://127.0.0.1:3000
CHARGER_ID=CHARGER_001
OCPP_MONITOR=1
OCPP_MONITOR_PORT=41234
```
