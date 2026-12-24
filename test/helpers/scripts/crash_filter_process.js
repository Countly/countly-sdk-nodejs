/* eslint-disable no-console */
const crypto = require("crypto");
const path = require("path");
const Countly = require("../../../lib/countly");

const scenario = process.env.SCENARIO;
let filterCalls = 0;
Countly.init({
    app_key: "YOUR_APP_KEY",
    url: "http://127.0.0.1:1",
    storage_path: `${process.env.STORAGE_DIR}${path.sep}`,
    device_id: "filter-user",
    interval: 10000,
    disable_health_check: true,
    disable_sdk_behavior_settings_updates: true,
    crash_filter_callback: (crash) => {
        filterCalls++;
        return scenario === "uncaught" ? crash : null;
    },
});
Countly.track_errors();

/**
 * Logs more errors in a row than one turn of the event loop may filter
 */
function logTooManyErrors() {
    for (let i = 0; i < 101; i++) {
        Countly.log_error(new Error(`bad row ${i}`));
    }
}

if (scenario === "uncaught") {
    logTooManyErrors();
    throw new Error("uncaught failure");
}
else if (scenario === "beforeExit") {
    let calls = 0;
    process.on("beforeExit", () => {
        calls++;
        if (calls === 50) {
            console.log("the process does not end");
            process.exit(3);
        }
        Countly.log_error(new Error("ended with open jobs"));
    });
    process.on("exit", () => console.log(`beforeExit calls: ${calls}`));
}
else if (scenario === "idle") {
    setTimeout(() => {
        logTooManyErrors();
        // computed outside the event loop, which has nothing to do until the callback
        crypto.pbkdf2("password", "salt", 200000, 64, "sha512", () => {
            Countly.log_error(new Error("next work of the app"));
            console.log(`filter calls: ${filterCalls}`);
        });
    }, 300);
}
