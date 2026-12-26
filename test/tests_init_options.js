const assert = require("assert");
const os = require("os");
const Countly = require("../lib/countly");
const CountlyBulk = require("../lib/countly-bulk");
const hp = require("./helpers/helper_functions");
const { makeTempDir, removeTempDirs } = require("./helpers/run_script");
const { appKey, settingsServer, healthChecks, dataRequests, seed, startSdk } = require("./helpers/behavior_settings");

const HOUR = 3600000;

/**
 * Initializes the SDK without sending anything to a server
 * @param {Object=} options - init options to add
 */
function initMain(options) {
    Countly.init({ app_key: appKey, url: "https://try.count.ly", device_id: "init-options-user", ...options });
}

/**
 * Starts the SDK with two stored requests, recorded two hours and one minute ago, and collects what the server gets
 * @param {Object} options - init options to add
 * @param {Object=} settings - SDK behavior settings that are stored and that the server sends
 * @returns {Promise<Array>} the user names of the requests that arrived, "old" and "recent" when nothing is dropped
 */
async function deliveredNames(options, settings) {
    const server = await settingsServer({ body: { c: settings || {} } });
    const dir = makeTempDir("drop-age");
    const now = Date.now();
    if (settings) {
        seed(dir, "cly_sbs", settings);
    }
    seed(dir, "cly_queue", [
        { app_key: appKey, device_id: "drop-age-user", user_details: JSON.stringify({ name: "old" }), timestamp: now - (2 * HOUR) },
        { app_key: appKey, device_id: "drop-age-user", user_details: JSON.stringify({ name: "recent" }), timestamp: now - 60000 },
    ]);
    startSdk(server, dir, { device_id: "drop-age-user", ...options });
    await server.waitFor((reqs) => reqs.some((r) => r.params.user_details && JSON.parse(r.params.user_details).name === "recent"), 10000);
    await server.close();
    return dataRequests(server).filter((r) => r.params.user_details).map((r) => JSON.parse(r.params.user_details).name);
}

/**
 * Collects the warnings of the SDK
 * @param {Array} warnings - array that gets every warning
 * @returns {Function} log listener for the init options
 */
function warningListener(warnings) {
    return (message, level) => {
        if (level === "warning") {
            warnings.push(message);
        }
    };
}

describe("Init options tests", () => {
    beforeEach(async() => {
        await hp.clearStorage();
    });
    afterEach(() => {
        Countly.halt(true);
    });
    after(() => {
        removeTempDirs();
    });

    it("1- request_drop_age_hours drops the queued requests that are older, and without it every request is kept", async() => {
        assert.deepStrictEqual(await deliveredNames({ request_drop_age_hours: 1 }), ["recent"]);
        assert.deepStrictEqual(await deliveredNames({ request_drop_age_hours: "1" }), ["recent"]);
        assert.deepStrictEqual(await deliveredNames({ request_drop_age_hours: 3 }), ["old", "recent"]);
        assert.deepStrictEqual(await deliveredNames({ request_drop_age_hours: 0 }), ["old", "recent"]);
        assert.deepStrictEqual(await deliveredNames({}), ["old", "recent"]);
    });

    it("2- the drop age of the SDK behavior settings wins over request_drop_age_hours", async() => {
        assert.deepStrictEqual(await deliveredNames({ request_drop_age_hours: 1 }, { dort: 0 }), ["old", "recent"]);
        assert.deepStrictEqual(await deliveredNames({ request_drop_age_hours: 3 }, { dort: 1 }), ["recent"]);
    });

    it("3- user_properties are sent right after init, the predefined ones as they are and the others as custom ones", () => {
        const properties = { name: "John Doe", email: "john@example.com", byear: 1990, plan: "pro", seats: 4, trial: false };
        initMain({ user_properties: properties });
        const rq = hp.readRequestQueue();
        assert.equal(rq.length, 1);
        hp.requestBaseParamValidator(rq[0]);
        assert.deepStrictEqual(JSON.parse(rq[0].user_details), {
            name: "John Doe",
            email: "john@example.com",
            byear: 1990,
            custom: { plan: "pro", seats: 4, trial: false },
        });
        assert.deepStrictEqual(properties, { name: "John Doe", email: "john@example.com", byear: 1990, plan: "pro", seats: 4, trial: false });
    });

    it("4- user_properties need the users consent when consent is required", () => {
        initMain({ require_consent: true, user_properties: { name: "Without consent" } });
        Countly.add_consent("users");
        Countly.user_details({ name: "With consent" });
        const details = hp.readRequestQueue().filter((r) => r.user_details).map((r) => JSON.parse(r.user_details).name);
        assert.deepStrictEqual(details, ["With consent"]);
    });

    it("5- max_value_size_picture limits the picture only, which has 4096 characters by default", () => {
        const picture = `https://example.com/${"p".repeat(5000)}`;
        const recorded = () => JSON.parse(hp.readRequestQueue().pop().user_details);
        initMain({ max_value_size_picture: 30, max_value_size: 5 });
        Countly.user_details({ name: "John Doe", picture: picture });
        assert.deepStrictEqual(recorded(), { name: "John ", picture: picture.substring(0, 30), custom: {} });
        Countly.halt(true);
        initMain();
        Countly.user_details({ picture: picture });
        assert.deepStrictEqual(recorded(), { picture: picture.substring(0, 4096), custom: {} });
    });

    it("6- max_value_size_picture works for CountlyBulk, and the value of a bulk user wins", () => {
        const picture = `https://example.com/${"p".repeat(5000)}`;
        const lengthOf = (bulkOptions, userOptions) => {
            const bulk = new CountlyBulk({ app_key: appKey, url: "http://127.0.0.1:1", ...bulkOptions });
            bulk.add_user({ device_id: "picture-user", ...userOptions }).user_details({ picture: picture });
            return bulk._getBulkRequestQueue().filter((r) => r.device_id === "picture-user")[0].user_details.picture.length;
        };
        assert.equal(lengthOf({}, {}), 4096);
        assert.equal(lengthOf({ max_value_size_picture: 30 }, {}), 30);
        assert.equal(lengthOf({ max_value_size_picture: 30 }, { max_value_size_picture: 25 }), 25);
    });

    it("7- an invalid option is ignored with a warning, and the health check counts it", async() => {
        const warnings = [];
        const server = await settingsServer({ body: { c: {} } });
        const picture = `https://example.com/${"p".repeat(5000)}`;
        startSdk(server, makeTempDir("invalid-options"), {
            device_id: "invalid-options-user",
            log_listener: warningListener(warnings),
            request_timeout: "soon",
            request_drop_age_hours: -1,
            max_value_size_picture: 0,
            user_properties: ["John Doe"],
        });
        Countly.user_details({ picture: picture });
        await server.waitFor(() => healthChecks(server).length > 0 && dataRequests(server).some((r) => r.params.user_details), 10000);
        await server.close();
        ["request_timeout", "request_drop_age_hours", "max_value_size_picture", "user_properties"].forEach((option) => {
            assert.equal(warnings.filter((message) => message.indexOf(`init, ${option} must be`) !== -1).length, 1, `no warning for ${option}`);
        });
        assert.equal(JSON.parse(healthChecks(server)[0].params.hc).lc.w121, 4);
        const details = dataRequests(server).filter((r) => r.params.user_details).map((r) => JSON.parse(r.params.user_details));
        assert.deepStrictEqual(details, [{ picture: picture.substring(0, 4096), custom: {} }]);
    });

    it("8- the options can also be set on Countly before init, and halt clears them", () => {
        Countly.max_value_size_picture = 30;
        Countly.user_properties = { picture: `https://example.com/${"p".repeat(100)}` };
        initMain();
        const details = hp.readRequestQueue().filter((r) => r.user_details).map((r) => JSON.parse(r.user_details));
        assert.deepStrictEqual(details, [{ picture: "https://example.com/pppppppppp", custom: {} }]);
        Countly.halt(true);
        initMain({ device_id: "init-options-next-user" });
        assert.deepStrictEqual(hp.readRequestQueue().filter((r) => r.user_details && r.device_id === "init-options-next-user"), []);
    });
});

describe("Metrics request tests", () => {
    beforeEach(async() => {
        await hp.clearStorage();
    });
    afterEach(() => {
        Countly.halt(true);
    });

    it("1- record_metrics sends the device metrics without a session, and the values of the call win", () => {
        const warnings = [];
        initMain({ app_version: "1.5", metrics: { _os: "Ubuntu", _device: "aws-server" }, log_listener: warningListener(warnings) });
        Countly.record_metrics();
        Countly.record_metrics({ _device: "new-server", _app_version: "1.6", _locale: "", _store: null, "": "no key" });
        const rq = hp.readRequestQueue();
        assert.equal(rq.length, 2);
        rq.forEach((request) => {
            hp.requestBaseParamValidator(request);
            assert.equal(typeof request.begin_session, "undefined");
        });
        assert.deepStrictEqual(JSON.parse(rq[0].metrics), { _os: "Ubuntu", _device: "aws-server", _app_version: "1.5", _os_version: os.release() });
        assert.deepStrictEqual(JSON.parse(rq[1].metrics), { _os: "Ubuntu", _device: "new-server", _app_version: "1.6", _os_version: os.release() });
        assert.equal(warnings.filter((message) => message.indexOf("record_metrics, ") !== -1).length, 3);
    });

    it("2- record_metrics ignores an override that is not an object", () => {
        const warnings = [];
        initMain({ metrics: { _os: "Ubuntu" }, log_listener: warningListener(warnings) });
        ["text", ["text"], 5].forEach((override) => Countly.record_metrics(override));
        const recorded = hp.readRequestQueue().map((r) => JSON.parse(r.metrics));
        const collected = { _os: "Ubuntu", _app_version: "0.0", _os_version: os.release() };
        assert.deepStrictEqual(recorded, [collected, collected, collected]);
        assert.equal(warnings.filter((message) => message.indexOf("record_metrics, ") !== -1).length, 3);
    });

    it("3- record_metrics needs the sessions consent when consent is required", () => {
        initMain({ require_consent: true });
        Countly.record_metrics({ _device: "without-consent" });
        Countly.add_consent("sessions");
        Countly.record_metrics({ _device: "with-consent" });
        const devices = hp.readRequestQueue().filter((r) => r.metrics).map((r) => JSON.parse(r.metrics)._device);
        assert.deepStrictEqual(devices, ["with-consent"]);
    });

    it("4- record_metrics before init is ignored", () => {
        Countly.record_metrics({ _device: "too-early" });
        initMain();
        Countly.record_metrics({ _device: "in-time" });
        const devices = hp.readRequestQueue().filter((r) => r.metrics).map((r) => JSON.parse(r.metrics)._device);
        assert.deepStrictEqual(devices, ["in-time"]);
    });
});
