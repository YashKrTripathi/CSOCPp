try {
    module.exports = require('../');
} catch (err) {
    module.exports = require('ocpp-rpc');
}
