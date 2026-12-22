const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Countly = require("../lib/countly");
const hp = require("./helpers/helper_functions");
const { startMockServer } = require("./helpers/mock_server");
const { runScript, makeTempDir, removeTempDirs } = require("./helpers/run_script");

const MB = 1024 * 1024;
const realTotalmem = os.totalmem;
const realFreemem = os.freemem;
const realStatfsSync = fs.statfsSync;
// 10240 MB in total, of which 4096 MB are available to the app
const FAKE_DISK = { bsize: 4096, blocks: 2621440, bavail: 1048576 };

/**
 * Starts the SDK against the mock server with a fresh storage folder
 * @param {Object} server - mock server from startMockServer
 * @param {Object=} config - init options that replace the defaults
 */
function startSdk(server, config) {
    Countly.halt(false);
    Countly.init({
        app_key: "YOUR_APP_KEY",
        url: server.url,
        storage_path: `${makeTempDir("crash-metrics")}${path.sep}`,
        device_id: "crash-metrics-user",
        interval: 100,
        disable_sdk_behavior_settings_updates: true,
        disable_health_check: true,
        ...config,
    });
}

/**
 * Reports a handled error and returns the one crash the mock server received
 * @param {Object=} segments - crash segmentation passed to log_error
 * @param {Object=} server - a mock server the SDK already sends to; without it a new one is started
 * @returns {Promise<Object>} the parsed crash parameter
 */
async function sendCrash(segments, server) {
    const sending = server || await startMockServer();
    if (!server) {
        startSdk(sending);
    }
    Countly.log_error(new Error("payment failed"), segments);
    await sending.waitFor((reqs) => reqs.some((r) => r.params.crash), 5000);
    await sending.close();
    const crashes = sending.requests.filter((r) => r.params.crash);
    assert.equal(crashes.length, 1);
    return JSON.parse(crashes[0].params.crash);
}

describe("Crash metrics tests", () => {
    beforeEach(async() => {
        await hp.clearStorage();
        os.totalmem = () => 8192 * MB;
        os.freemem = () => 3072.5 * MB;
        fs.statfsSync = () => FAKE_DISK;
    });
    afterEach(() => {
        os.totalmem = realTotalmem;
        os.freemem = realFreemem;
        fs.statfsSync = realStatfsSync;
        Countly.halt(true);
    });
    after(() => {
        removeTempDirs();
    });

    it("1- a crash carries the CPU architecture, used and total RAM and disk in megabytes, and the Node.js version", async() => {
        const crash = await sendCrash();
        assert.strictEqual(crash._cpu, os.arch());
        assert.strictEqual(crash._ram_total, 8192);
        assert.strictEqual(crash._ram_current, 5120);
        assert.strictEqual(crash._disk_total, 10240);
        assert.strictEqual(crash._disk_current, 6144);
        assert.deepStrictEqual(crash._custom, { node_version: process.version });
    });

    it("2- only the disk of the SDK's storage folder is read, and none with memory storage", async() => {
        const paths = [];
        fs.statfsSync = (p) => {
            paths.push(p);
            return FAKE_DISK;
        };
        const storagePath = makeTempDir("crash-metrics-disk");
        let server = await startMockServer();
        startSdk(server, { storage_path: `${storagePath}${path.sep}` });
        await sendCrash(undefined, server);
        assert.deepStrictEqual(paths, [path.resolve(storagePath)]);
        Countly.halt(true);

        server = await startMockServer();
        startSdk(server, { storage_type: Countly.StorageTypes.MEMORY });
        const crash = await sendCrash(undefined, server);
        assert.strictEqual(paths.length, 1);
        assert.ok(!("_disk_total" in crash));
        assert.strictEqual(crash._ram_total, 8192);
    });

    it("3- crash segmentation is kept next to the Node.js version, and a segment of the same name wins", async() => {
        let crash = await sendCrash({ tier: "gold" });
        assert.deepStrictEqual(crash._custom, { tier: "gold", node_version: process.version });
        Countly.halt(true);
        crash = await sendCrash({ node_version: "app-defined" });
        assert.deepStrictEqual(crash._custom, { node_version: "app-defined" });
        Countly.halt(true);
        const server = await startMockServer();
        startSdk(server, { max_key_length: 10 });
        crash = await sendCrash({ node_version: "app-defined" }, server);
        assert.deepStrictEqual(crash._custom, { node_versi: "app-defined" });
    });

    it("4- crash segmentation set with track_errors is kept next to the Node.js version", async() => {
        const server = await startMockServer();
        startSdk(server);
        Countly.track_errors({ region: "eu" });
        const crash = await sendCrash(undefined, server);
        assert.deepStrictEqual(crash._custom, { region: "eu", node_version: process.version });
    });

    it("5- the Node.js version is left out when the crash segmentation already fills max_segmentation_values", async() => {
        const server = await startMockServer();
        startSdk(server, { max_segmentation_values: 2 });
        let crash = await sendCrash({ a: 1, b: 2, c: 3 }, server);
        assert.deepStrictEqual(crash._custom, { a: 1, b: 2 });
        Countly.halt(true);
        const second = await startMockServer();
        startSdk(second, { max_segmentation_values: 2 });
        crash = await sendCrash({ a: 1 }, second);
        assert.deepStrictEqual(crash._custom, { a: 1, node_version: process.version });
    });

    it("6- without fs.statfsSync (Node.js before 18.15) the disk fields are left out and the crash is still sent", async() => {
        delete fs.statfsSync;
        const crash = await sendCrash();
        assert.ok(!("_disk_total" in crash));
        assert.ok(!("_disk_current" in crash));
        assert.strictEqual(crash._ram_total, 8192);
        assert.strictEqual(crash._error.indexOf("payment failed") !== -1, true);
    });

    it("7- when the disk can not be read the disk fields are left out and the crash is still sent", async() => {
        fs.statfsSync = () => {
            throw new Error("EACCES");
        };
        const crash = await sendCrash();
        assert.ok(!("_disk_total" in crash));
        assert.ok(!("_disk_current" in crash));
        assert.strictEqual(crash._cpu, os.arch());
        assert.strictEqual(crash._ram_current, 5120);
    });

    it("8- when the memory can not be read the RAM fields are left out and the crash is still sent", async() => {
        const unknown = [
            { totalmem: () => 0, freemem: () => 512 * MB },
            { totalmem: () => 8192 * MB, freemem: () => 0 },
            {
                totalmem: () => {
                    throw new Error("unavailable");
                },
                freemem: () => 512 * MB,
            },
        ];
        for (const memory of unknown) {
            Object.assign(os, memory);
            // eslint-disable-next-line no-await-in-loop
            const crash = await sendCrash();
            assert.ok(!("_ram_total" in crash));
            assert.ok(!("_ram_current" in crash));
            assert.strictEqual(crash._disk_total, 10240);
            Countly.halt(true);
        }
    });

    it("9- crash segmentation whose toJSON gives a text or fails does not stop the crash report", async() => {
        /** Segments that turn into a text in JSON, as the objects of some date libraries do */
        function TextSegments() {}
        TextSegments.prototype.toJSON = () => "2026-12-22";
        let crash = await sendCrash(new TextSegments());
        assert.ok(crash._error.includes("payment failed"));
        assert.strictEqual(crash._custom, "2026-12-22");
        Countly.halt(true);

        /** Segments that can not be turned into JSON */
        function BrokenSegments() {}
        BrokenSegments.prototype.toJSON = () => {
            throw new Error("not readable");
        };
        crash = await sendCrash(new BrokenSegments());
        assert.ok(crash._error.includes("payment failed"));
        assert.strictEqual(crash._custom, undefined);
    });

    it("10- the disk size counts blocks in frsize, is left out when it is unknown, and a full disk is reported", async() => {
        const shared = { type: 0x65735546, bsize: 1048576, blocks: 2621440, bavail: 1048576 };
        const cases = [
            [{ ...shared, frsize: 4096 }, 6144, 10240],
            [shared, undefined, undefined],
            [{ ...FAKE_DISK, blocks: 0, bavail: 0 }, undefined, undefined],
            [{ ...FAKE_DISK, bavail: 0 }, 10240, 10240],
        ];
        for (const [disk, used, total] of cases) {
            fs.statfsSync = () => disk;
            // eslint-disable-next-line no-await-in-loop
            const crash = await sendCrash();
            assert.strictEqual(crash._disk_current, used);
            assert.strictEqual(crash._disk_total, total);
            Countly.halt(true);
        }
    });
});

describe("Crash metrics of a fatal crash", () => {
    beforeEach(async() => {
        await hp.clearStorage();
    });
    afterEach(() => {
        Countly.halt(true);
    });
    after(() => {
        removeTempDirs();
    });

    it("1- an uncaught exception that ends the process is sent at the next start with the same fields", async() => {
        const dir = makeTempDir("crash-metrics-fatal");
        const run = await runScript("health_crash.js", { STORAGE_DIR: dir }, 20000);
        assert.equal(run.code, 1, run.stdout + run.stderr);
        const server = await startMockServer();
        startSdk(server, { storage_path: `${dir}${path.sep}`, device_id: "crash-user" });
        await server.waitFor((reqs) => reqs.filter((r) => r.params.crash).length === 2, 5000);
        await server.close();
        const fatal = server.requests.filter((r) => r.params.crash).map((r) => JSON.parse(r.params.crash)).find((c) => c._nonfatal === false);
        assert.ok(fatal, "the fatal crash was not delivered");
        assert.strictEqual(fatal._cpu, os.arch());
        assert.strictEqual(fatal._ram_total, Math.floor(os.totalmem() / MB));
        assert.ok(fatal._ram_current > 0 && fatal._ram_current <= fatal._ram_total);
        assert.ok(fatal._disk_current > 0 && fatal._disk_current <= fatal._disk_total);
        assert.strictEqual(fatal._custom.node_version, process.version);
    });
});
