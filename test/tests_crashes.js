/* eslint-disable no-console */
/* global runthis */
var assert = require("assert");
var os = require("os");
var path = require("path");
var Countly = require("../lib/countly");
var cc = require("../lib/countly-common");
var hp = require("./helpers/helper_functions");
var { startMockServer } = require("./helpers/mock_server");
var { runScript, makeTempDir, removeTempDirs, readStoredFile } = require("./helpers/run_script");

// init function
function initMain() {
    Countly.init({
        app_key: "YOUR_APP_KEY",
        url: "https://try.count.ly",
        interval: 10000,
        max_events: -1,
    });
}

describe("Crash tests", () => {
    before(async() => {
        await hp.clearStorage();
    });
    it("Validate handled error logic", (done) => {
        // initialize SDK
        initMain();
        // error logic
        Countly.track_errors();
        try {
            runthis();
        }
        catch (ex) {
            Countly.log_error(ex);
        }
        // read event queue
        setTimeout(() => {
            var req = hp.readRequestQueue()[0];
            hp.crashRequestValidator(req, true);
            done();
        }, hp.sWait);
    });
});
// This needs two steps, first creating an error and second checking the logs without erasing, otherwise error would halt the test
describe("Unhandled Error logic", () => {
    before(async() => {
        await hp.clearStorage();
    });
    it("Create unhandled rejection", (done) => {
        // initialize SDK
        initMain();
        // send emitter
        Countly.track_errors();
        process.emit('unhandledRejection');
        done();
    });
    it("Validate unhandled rejection recording", (done) => {
        setTimeout(() => {
            var req = hp.readRequestQueue()[0];
            // the process keeps running after an unhandled rejection, so it is recorded as non-fatal
            hp.crashRequestValidator(req, true);
            done();
        }, hp.mWait);
    });
});
describe("Error text", () => {
    beforeEach(async() => {
        await hp.clearStorage();
    });
    afterEach(() => {
        Countly.halt(true);
    });

    it("an error whose stack is empty or not a text is sent with its name and message", () => {
        initMain();
        [null, 5, ["at step"], ""].forEach((stack) => Countly.log_error({ stack, name: "DbError", message: "connection lost" }));
        assert.deepStrictEqual(hp.readRequestQueue().map((req) => JSON.parse(req.crash)._error), Array(4).fill("DbError:connection lost\n"));
    });

    it("an error without a text form does not throw into the app", () => {
        initMain();
        var errors = [Symbol("timeout"), Object.create(null), { name: Symbol("DbError"), message: Object.create(null) }];
        errors.forEach((error) => assert.doesNotThrow(() => Countly.log_error(error)));
        assert.deepStrictEqual(
            hp.readRequestQueue().map((req) => JSON.parse(req.crash)._error),
            ["Symbol(timeout)", "", "Symbol(DbError):a value without a text form\n"],
        );
    });
});
describe("Error handler registration logic", () => {
    before(async() => {
        await hp.clearStorage();
    });
    it("Repeated track_errors should not stack error handlers", (done) => {
        // initialize SDK
        initMain();
        Countly.track_errors();
        var uncaughtCount = process.listenerCount("uncaughtException");
        var rejectionCount = process.listenerCount("unhandledRejection");
        // repeated calls must replace the previous handlers, not add new ones
        Countly.track_errors();
        Countly.track_errors();
        assert.equal(process.listenerCount("uncaughtException"), uncaughtCount);
        assert.equal(process.listenerCount("unhandledRejection"), rejectionCount);
        // halt must remove the SDK handlers
        Countly.halt(true);
        assert.equal(process.listenerCount("uncaughtException"), uncaughtCount - 1);
        assert.equal(process.listenerCount("unhandledRejection"), rejectionCount - 1);
        done();
    });
});

/**
 * Initializes the SDK with the given crash filter and records the warning lines it logs
 * @param {*} filter - value given as the crash_filter_callback init option
 * @param {Object=} extra - init options to add
 * @returns {Array} the warning lines, filled while the test runs
 */
function initWithFilter(filter, extra) {
    var warnings = [];
    Countly.init({
        app_key: "YOUR_APP_KEY",
        url: "https://try.count.ly",
        interval: 10000,
        max_events: -1,
        crash_filter_callback: filter,
        log_listener: (message, level) => {
            if (level === "warning") {
                warnings.push(message);
            }
        },
        ...extra,
    });
    return warnings;
}

/**
 * Runs a test in which only the SDK listens for unhandled rejections, because the listener of the test runner fails the test.
 * The SDK prints every rejection, so the console stays quiet meanwhile.
 * @param {Function} run - the test
 */
async function withOnlySdkListeners(run) {
    var listeners = process.listeners("unhandledRejection");
    var print = console.error; // eslint-disable-line no-console
    process.removeAllListeners("unhandledRejection");
    console.error = () => {}; // eslint-disable-line no-console
    try {
        await run();
    }
    finally {
        Countly.halt(true);
        console.error = print; // eslint-disable-line no-console
        listeners.forEach((listener) => process.on("unhandledRejection", listener));
    }
}

/**
 * Lists the crash objects in the request queue
 * @returns {Array} the parsed crash parameter of every crash request
 */
function queuedCrashes() {
    return hp.readRequestQueue().filter((req) => req.crash).map((req) => JSON.parse(req.crash));
}

describe("Crash filter tests", () => {
    beforeEach(async() => {
        await hp.clearStorage();
    });
    afterEach(() => {
        Countly.halt(true);
        removeTempDirs();
    });

    it("1- the filter sees the whole crash and what it returns is sent", () => {
        var seen = null;
        initWithFilter((crash) => {
            seen = JSON.parse(JSON.stringify(crash));
            crash._error = crash._error.replace(/secret-token-\d+/g, "[removed]");
            crash._custom.filtered = "yes";
            delete crash._custom.email;
            return crash;
        });
        Countly.add_log("opened checkout");
        Countly.log_error(new Error("payment failed for secret-token-123"), { email: "a@b.c", plan: "pro" });
        assert.ok(seen._error.indexOf("secret-token-123") !== -1);
        assert.equal(seen._logs, "opened checkout");
        assert.deepStrictEqual(seen._custom, { email: "a@b.c", plan: "pro", node_version: process.version });
        assert.equal(seen._nonfatal, true);
        assert.equal(seen._javascript, true);
        assert.equal(typeof seen._os, "string");
        var crashes = queuedCrashes();
        assert.equal(crashes.length, 1);
        assert.ok(crashes[0]._error.indexOf("payment failed for [removed]") !== -1);
        assert.equal(crashes[0]._error.indexOf("secret-token"), -1);
        assert.deepStrictEqual(crashes[0]._custom, { plan: "pro", filtered: "yes", node_version: process.version });
        assert.equal(crashes[0]._logs, "opened checkout");
    });

    it("2- a falsy return drops the crash and still clears its breadcrumbs", () => {
        var calls = 0;
        initWithFilter((crash) => {
            calls++;
            return calls === 1 ? null : crash;
        });
        Countly.add_log("first breadcrumb");
        Countly.log_error(new Error("dropped"));
        Countly.log_error(new Error("kept"));
        var crashes = queuedCrashes();
        assert.equal(calls, 2);
        assert.equal(crashes.length, 1);
        assert.ok(crashes[0]._error.indexOf("kept") !== -1);
        assert.equal(typeof crashes[0]._logs, "undefined");
    });

    it("3- a filter that throws drops the crash, logs a warning and does not throw into the app", () => {
        var calls = 0;
        var warnings = initWithFilter(() => {
            calls++;
            if (calls === 1) {
                throw new Error("filter bug");
            }
            return false;
        });
        Countly.add_log("before the throw");
        assert.doesNotThrow(() => Countly.log_error(new Error("private data")));
        assert.equal(queuedCrashes().length, 0);
        assert.equal(warnings.filter((line) => line.indexOf("filter bug") !== -1).length, 1);
    });

    it("4- a return value that is not an object drops the crash with a warning", () => {
        var results = ["text", 5, true, ["a"]];
        var index = 0;
        var warnings = initWithFilter(() => results[index++]);
        results.forEach(() => Countly.log_error(new Error("not an object")));
        assert.equal(index, results.length);
        assert.equal(queuedCrashes().length, 0);
        assert.equal(warnings.filter((line) => line.indexOf("crash_filter_callback") !== -1).length, results.length);
    });

    it("5- a promise, or an object without a field the server needs, drops the crash with a warning", () => {
        var results = [
            (crash) => Promise.resolve(crash),
            (crash) => ({ _custom: crash._custom }),
            (crash) => Object.assign(crash, { _error: null }),
            (crash) => Object.assign(crash, { _error: { text: "not a text" } }),
            (crash) => ({ _error: crash._error, _app_version: crash._app_version }),
            (crash) => Object.assign(crash, { _app_version: "" }),
        ];
        var index = 0;
        var warnings = initWithFilter((crash) => results[index++](crash));
        results.forEach(() => Countly.log_error(new Error("no usable crash")));
        assert.equal(index, results.length);
        assert.equal(queuedCrashes().length, 0);
        assert.equal(warnings.filter((line) => line.indexOf("the crash is dropped") !== -1).length, results.length);
    });

    it("6- a filter that records a crash itself does not call itself again", () => {
        var calls = 0;
        var warnings = initWithFilter((crash) => {
            calls++;
            Countly.log_error(new Error("from inside the filter"));
            return crash;
        });
        Countly.log_error(new Error("outer"));
        var crashes = queuedCrashes();
        assert.equal(calls, 1);
        assert.equal(crashes.length, 1);
        assert.ok(crashes[0]._error.indexOf("outer") !== -1);
        assert.equal(warnings.filter((line) => line.indexOf("while crash_filter_callback runs") !== -1).length, 1);
    });

    it("7- without a filter, or with a filter that is not a function, the crash is sent as it is", () => {
        var warnings = initWithFilter("not a function");
        Countly.log_error(new Error("as it is"), { plan: "pro" });
        var crashes = queuedCrashes();
        assert.equal(crashes.length, 1);
        assert.ok(crashes[0]._error.indexOf("as it is") !== -1);
        assert.deepStrictEqual(crashes[0]._custom, { plan: "pro", node_version: process.version });
        assert.equal(warnings.filter((line) => line.indexOf("crash_filter_callback must be a function") !== -1).length, 1);
        Countly.halt(true);
        initMain();
        Countly.log_error(new Error("no filter"));
        assert.equal(queuedCrashes().length, 2);
    });

    it("8- the internal limits apply again to what the filter returns", () => {
        initWithFilter((crash) => {
            crash._error = `${"x".repeat(50)}\n`.repeat(10);
            crash._custom = { long_value: "v".repeat(40), [`k${"e".repeat(40)}`]: 1, extra: 2, more: 3 };
            crash._logs = ["one", "two", "three", "l".repeat(30)].join("\n");
            return crash;
        }, { max_stack_trace_lines_per_thread: 3, max_stack_trace_line_length: 20, max_value_size: 10, max_key_length: 8, max_segmentation_values: 2, max_breadcrumb_count: 2 });
        Countly.log_error(new Error("short"));
        var crash = queuedCrashes()[0];
        assert.equal(crash._error, `${"x".repeat(20)}\n${"x".repeat(20)}\n${"x".repeat(20)}`);
        assert.deepStrictEqual(crash._custom, { long_val: "v".repeat(10), keeeeeee: 1 });
        assert.equal(crash._logs, `three\n${"l".repeat(10)}`);
    });

    it("9- a returned object JSON cannot encode is still sent without the parts it cannot encode", () => {
        initWithFilter((crash) => {
            crash._custom = { self: null, id: BigInt(7) }; // eslint-disable-line no-undef
            crash._custom.self = crash._custom;
            return crash;
        });
        assert.doesNotThrow(() => Countly.log_error(new Error("loop")));
        var crash = queuedCrashes()[0];
        assert.deepStrictEqual(crash._custom, { id: "7" });
    });

    it("10- a crash the SDK detects by itself goes through the filter", () => {
        initWithFilter((crash) => {
            crash._custom = { source: "filter" };
            return crash;
        });
        Countly.track_errors();
        // the test runner listens for rejections too, so only the SDK's own listener is called
        var listeners = process.listeners("unhandledRejection");
        listeners[listeners.length - 1](new Error("background job failed"));
        var crashes = queuedCrashes();
        assert.equal(crashes.length, 1);
        assert.equal(crashes[0]._nonfatal, true);
        assert.deepStrictEqual(crashes[0]._custom, { source: "filter" });
    });

    it("11- the server receives the filtered crash and nothing for a dropped one", async() => {
        var server = await startMockServer();
        try {
            // a halt with true stops request processing, so this test resumes it to send to the server
            Countly.halt(false);
            initWithFilter((crash) => {
                if (crash._error.indexOf("drop me") !== -1) {
                    return null;
                }
                crash._error = "[redacted]";
                return crash;
            }, { url: server.url, interval: 50, device_id: "filter-user" });
            Countly.log_error(new Error("drop me"));
            Countly.log_error(new Error("card number 4111"));
            var arrived = await server.waitFor((reqs) => reqs.some((r) => r.params.crash), 5000);
            assert.ok(arrived, "the crash did not arrive");
            var crashes = server.requests.filter((r) => r.params.crash);
            assert.equal(crashes.length, 1);
            assert.equal(crashes[0].params.device_id, "filter-user");
            assert.equal(crashes[0].params.app_key, "YOUR_APP_KEY");
            var crash = JSON.parse(crashes[0].params.crash);
            assert.equal(crash._error, "[redacted]");
            assert.equal(crash._nonfatal, true);
        }
        finally {
            Countly.halt(true);
            await server.close();
        }
    });

    it("12- a returned object that cannot be read drops the crash, and the next crash is filtered again", () => {
        var calls = 0;
        var warnings = initWithFilter((crash) => {
            calls++;
            if (calls === 1) {
                Object.defineProperty(crash, "_error", {
                    get: () => {
                        throw new Error("unreadable text");
                    },
                });
            }
            else if (calls === 2) {
                Object.defineProperty(crash._custom, "plan", {
                    enumerable: true,
                    get: () => {
                        throw new Error("unreadable segment");
                    },
                });
            }
            return crash;
        });
        assert.doesNotThrow(() => Countly.log_error(new Error("first")));
        assert.doesNotThrow(() => Countly.log_error(new Error("second")));
        Countly.log_error(new Error("third"));
        assert.equal(calls, 3);
        assert.ok(warnings.some((line) => line.indexOf("unreadable text") !== -1));
        var texts = queuedCrashes().map((crash) => crash._error);
        assert.ok(texts[texts.length - 1].indexOf("third") !== -1);
        assert.equal(texts.filter((text) => text.indexOf("first") !== -1).length, 0);
    });

    it("13- an async filter that fails does not record its own failure as the next crash", async() => {
        var calls = 0;
        var unhandled = 0;
        var countUnhandled = () => unhandled++;
        initWithFilter(async() => {
            calls++;
            throw new Error("async filter bug");
        });
        var testListeners = process.listeners("unhandledRejection");
        process.removeAllListeners("unhandledRejection");
        process.on("unhandledRejection", countUnhandled);
        try {
            Countly.track_errors();
            Countly.log_error(new Error("outer"));
            await new Promise((resolve) => {
                setTimeout(resolve, 50);
            });
        }
        finally {
            Countly.halt(true);
            process.removeListener("unhandledRejection", countUnhandled);
            testListeners.forEach((listener) => process.on("unhandledRejection", listener));
        }
        assert.equal(calls, 1);
        assert.equal(unhandled, 0);
    });

    it("14- a crash the filter returns unchanged is the crash that is sent without a filter", () => {
        var error = new Error("many lines");
        error.stack = `Error: many lines\n${"    at step (app.js:1:1)\n".repeat(39)}${"p".repeat(300)}`;
        var record = (filter) => {
            initWithFilter(filter, { max_breadcrumb_count: 2 });
            Countly.add_log("oldest line one\noldest line two");
            Countly.add_log("newest line one\nnewest line two");
            Countly.log_error(error, { plan: "pro" });
            var crash = queuedCrashes().pop();
            Countly.halt(true);
            // these change from one crash to the next
            ["_run", "_ram_current", "_disk_current"].forEach((field) => delete crash[field]);
            return crash;
        };
        var unfiltered = record(undefined);
        assert.equal(unfiltered._error, error.stack);
        assert.equal(unfiltered._logs.split("\n").length, 4);
        assert.deepStrictEqual(record((crash) => crash), { ...unfiltered, _ob: 0 });
        var redacted = record((crash) => Object.assign(crash, { _error: crash._error.replace("many lines", "[removed]") }));
        assert.equal(redacted._error, error.stack.replace("many lines", "[removed]"));
    });

    it("15- a crash without error text is sent, but not one whose text the filter removed", () => {
        var warnings = initWithFilter((crash) => {
            if (crash._custom.clear) {
                crash._error = "";
            }
            return crash;
        });
        Countly.log_error({ code: "E_NO_TEXT" }, { clear: false });
        Countly.log_error(new Error("removed by the filter"), { clear: true });
        var crashes = queuedCrashes();
        assert.equal(crashes.length, 1);
        assert.deepStrictEqual([crashes[0]._error, crashes[0]._custom], ["", { clear: false, node_version: process.version }]);
        assert.equal(warnings.filter((line) => line.indexOf("has no [_error]") !== -1).length, 1);
    });

    it("16- what the filter makes too long is logged and counted for the health check", () => {
        var limits = { max_stack_trace_lines_per_thread: 3, max_stack_trace_line_length: 20, max_value_size: 10, max_key_length: 8, max_segmentation_values: 2 };
        var warnings = initWithFilter((crash) => {
            crash._error = `${"x".repeat(50)}\n`.repeat(10);
            crash._custom = { value: "v".repeat(40), [`k${"e".repeat(40)}`]: 1, extra: 2 };
            crash._logs = "l".repeat(30);
            return crash;
        }, limits);
        var codes = [];
        var count = cc.onLogCode;
        cc.onLogCode = (code, area) => codes.push(`${code} ${area}`);
        try {
            Countly.log_error({ stack: "short" });
        }
        finally {
            cc.onLogCode = count;
        }
        assert.deepStrictEqual(codes.sort(), ["w201 crashes", "w202 crashes", "w202 crashes", "w203 crashes", "w205 crashes"]);
        assert.equal(warnings.filter((line) => line.indexOf("record_error") !== -1).length, codes.length);
    });

    [
        ["is not handled", (work) => work()],
        ["is recorded", (work) => work().catch((err) => Countly.log_error(err))],
    ].forEach((mistake) => {
        it(`17- a failure of asynchronous work the filter starts that ${mistake[0]} does not stop the app`, async() => {
            var calls = 0;
            var isFailing = true;
            await withOnlySdkListeners(async() => {
                var warnings = initWithFilter((crash) => {
                    calls++;
                    // without the limit under test this would never end, and the test would hang instead of fail
                    if (isFailing && calls < 1000) {
                        mistake[1](async() => {
                            throw new Error("the work of the filter failed");
                        });
                    }
                    return crash;
                });
                Countly.track_errors();
                Countly.log_error(new Error("one error of the app"));
                await new Promise((resolve) => {
                    setTimeout(resolve, 20);
                });
                assert.equal(calls, 100);
                assert.equal(warnings.filter((line) => line.indexOf("times in this turn of the event loop") !== -1).length, 1);

                isFailing = false;
                Countly.log_error(new Error("the next error of the app"));
                assert.equal(calls, 101);
                assert.ok(queuedCrashes().pop()._error.indexOf("the next error") !== -1);
            });
        });
    });

    it("18- a filter that throws a value without a text form does not throw into the app", () => {
        var values = [Symbol("filter"), Object.create(null), {
            toString: () => {
                throw new Error("no text");
            },
        }];
        values.forEach((value) => {
            var warnings = initWithFilter(() => {
                throw value;
            });
            assert.doesNotThrow(() => Countly.log_error(new Error("dropped")));
            assert.equal(queuedCrashes().length, 0);
            assert.equal(warnings.filter((line) => line.indexOf("crash_filter_callback threw an error") !== -1).length, 1);
            Countly.halt(true);
        });
    });

    it("19- the JSON of the returned object is sent, so that its toJSON can hide private data", () => {
        initWithFilter((crash) => ({ raw: crash, _error: crash._error, toJSON: () => ({ ...crash, _error: "[hidden]" }) }));
        Countly.log_error({ stack: "secret" });
        assert.equal(queuedCrashes()[0]._error, "[hidden]");
        assert.equal(hp.readRequestQueue()[0].crash.indexOf("secret"), -1);
    });

    it("20- breadcrumbs of several lines stay complete when the filter changes one", () => {
        initWithFilter((crash) => Object.assign(crash, { _logs: crash._logs.replace("secret", "[hidden]") }), { max_breadcrumb_count: 3 });
        ["first", "secret", "last"].forEach((text) => Countly.add_log(`${text}\nline two\nline three`));
        Countly.log_error(new Error("with breadcrumbs"));
        assert.equal(queuedCrashes()[0]._logs, ["first", "[hidden]", "last"].map((text) => `${text}\nline two\nline three`).join("\n"));
    });

    it("21- breadcrumbs the filter leaves alone are not reported as cut", () => {
        var warnings = initWithFilter((crash) => crash, { max_value_size: 10 });
        var codes = [];
        var count = cc.onLogCode;
        Countly.add_log(["GET", "/orders/1"]);
        cc.onLogCode = (code) => codes.push(code);
        try {
            Countly.log_error({ stack: "short" });
        }
        finally {
            cc.onLogCode = count;
        }
        assert.ok(queuedCrashes()[0]._logs.length > 10);
        assert.deepStrictEqual(codes, []);
        assert.equal(warnings.filter((line) => line.indexOf("record_error") !== -1).length, 0);
    });

    it("22- the limits apply to breadcrumbs in an array, and values of another type are left out", () => {
        var results = [
            (crash) => Object.assign(crash, { _logs: crash._logs.split("\n").concat("x".repeat(30)), _custom: "v".repeat(50) }),
            (crash) => Object.assign(crash, { _logs: { first: "one" }, _custom: ["pro"] }),
        ];
        var index = 0;
        var warnings = initWithFilter((crash) => results[index++](crash), { max_value_size: 10 });
        results.forEach(() => {
            Countly.add_log("one");
            Countly.log_error({ stack: "short" }, { plan: "pro" });
        });
        var crashes = queuedCrashes();
        assert.deepStrictEqual(crashes.map((crash) => crash._logs), [`one\n${"x".repeat(10)}`, undefined]);
        assert.deepStrictEqual(crashes.map((crash) => crash._custom), [undefined, undefined]);
        assert.deepStrictEqual(warnings.filter((line) => line.indexOf("wrong type") !== -1).map((line) => line.match(/\[(\w+)\]/)[1]), ["_custom", "_logs", "_custom"]);
    });

    it("23- the crash says which of its parts the filter changed", () => {
        var changes = [
            [{}, 0],
            [{ _nonfatal: false }, 1],
            [{ _os_version: "hidden" }, 2],
            [{ _logs: "other" }, 4],
            [{ _custom: { plan: "free" } }, 8],
            [{ _error: "other" }, 16],
            [{ _error: "e".repeat(50), _custom: undefined, _nonfatal: false }, 25],
        ];
        var index = 0;
        initWithFilter((crash) => Object.assign(crash, changes[index++][0]), { max_stack_trace_line_length: 10, max_stack_trace_lines_per_thread: 1 });
        changes.forEach(() => {
            Countly.add_log("breadcrumb");
            Countly.log_error({ stack: "text" }, { plan: "pro" });
        });
        assert.deepStrictEqual(queuedCrashes().map((crash) => crash._ob), changes.map((change) => change[1]));
        Countly.halt(true);
        initMain();
        Countly.log_error({ stack: "no filter" });
        assert.equal(typeof queuedCrashes().pop()._ob, "undefined");
    });

    it("24- the crash that ends the process is kept also after 100 calls of the filter in one turn", async() => {
        var dir = makeTempDir("filter-uncaught");
        var run = await runScript("crash_filter_process.js", { SCENARIO: "uncaught", STORAGE_DIR: dir }, 20000);
        assert.equal(run.code, 1);
        var crashes = readStoredFile(path.join(dir, "__cly_queue.json"), "cly_queue").filter((req) => req.crash).map((req) => JSON.parse(req.crash));
        assert.equal(crashes.length, 101);
        assert.ok(crashes[100]._error.indexOf("uncaught failure") !== -1);
        assert.equal(crashes[100]._nonfatal, false);
    });

    it("25- a crash the filter drops while the process ends does not keep it running", async() => {
        var run = await runScript("crash_filter_process.js", { SCENARIO: "beforeExit", STORAGE_DIR: makeTempDir("filter-exit") }, 20000);
        assert.equal(run.stdout.trim(), "beforeExit calls: 1");
        assert.equal(run.code, 0);
    });

    it("26- the next work of the app gets its own filter calls, also when the process was idle in between", async() => {
        var run = await runScript("crash_filter_process.js", { SCENARIO: "idle", STORAGE_DIR: makeTempDir("filter-idle") }, 20000);
        assert.equal(run.stdout.trim(), "filter calls: 101");
    });

    it("27- a toJSON method that copies its own object is called once, like JSON.stringify does", () => {
        initWithFilter((crash) => ({
            ...crash,
            toJSON() {
                return { ...this, _error: "[hidden]" };
            },
        }));
        Countly.log_error({ stack: "secret" });
        assert.deepStrictEqual(queuedCrashes().map((crash) => crash._error), ["[hidden]"]);
    });

    it("28- a field the server needs that JSON leaves out drops the crash with a warning", () => {
        var values = [() => "Linux", Symbol("Linux"), undefined];
        var index = 0;
        var warnings = initWithFilter((crash) => Object.assign(crash, { _os: values[index++] }));
        values.forEach(() => Countly.log_error(new Error("without an operating system")));
        assert.equal(queuedCrashes().length, 0);
        assert.equal(warnings.filter((line) => line.indexOf("has no [_os]") !== -1).length, values.length);
    });

    it("29- the same values in another order are no change", () => {
        var reverse = (object) => Object.keys(object).reverse().reduce((copy, key) => ({ ...copy, [key]: object[key] }), {});
        initWithFilter((crash) => reverse({ ...crash, _custom: reverse(crash._custom) }));
        Countly.log_error({ stack: "text" }, { plan: "pro", team: "core" });
        var crash = queuedCrashes()[0];
        assert.equal(crash._ob, 0);
        assert.deepStrictEqual(Object.keys(crash._custom), ["team", "plan", "node_version"]);
    });

    it("30- a new object without the flags of the crash keeps them, so a handled error stays non-fatal", () => {
        initWithFilter((crash) => ({ _error: crash._error, _os: crash._os, _app_version: crash._app_version }));
        Countly.log_error({ stack: "handled" }, { plan: "pro" });
        var { _error, _os, _app_version, ...others } = queuedCrashes()[0];
        assert.equal(_error, "handled");
        assert.ok(_os && _app_version);
        assert.deepStrictEqual(others, { _nonfatal: true, _not_os_specific: true, _javascript: true, _ob: 10 });
    });

    it("31- an error text or breadcrumbs in an array become lines, objects among them as JSON", () => {
        var results = [
            { _error: ["Error: many lines", "    at step (app.js:1:1)"], _logs: [{ text: "opened cart" }, "paid", null] },
            { _error: { text: "not a text" } },
        ];
        var index = 0;
        var warnings = initWithFilter((crash) => Object.assign(crash, results[index++]));
        results.forEach(() => Countly.log_error(new Error("filtered")));
        var crashes = queuedCrashes();
        assert.deepStrictEqual(crashes.map((crash) => crash._error), ["Error: many lines\n    at step (app.js:1:1)"]);
        assert.equal(crashes[0]._logs, '{"text":"opened cart"}\npaid\n');
        assert.equal(warnings.filter((line) => line.indexOf("wrong type in [_error]") !== -1).length, 1);
    });

    it("32- after halt the next init starts with no filter calls", () => {
        initWithFilter(() => null);
        for (var i = 0; i < 100; i++) {
            Countly.log_error(new Error("dropped"));
        }
        Countly.halt(true);
        initWithFilter((crash) => crash);
        Countly.log_error(new Error("first of the next start"));
        assert.equal(queuedCrashes().length, 1);
    });

    it("33- the filter sees the state of the machine and the Node.js version, and what it removes is not sent", () => {
        var metrics = ["_cpu", "_ram_current", "_ram_total", "_disk_current", "_disk_total"];
        var seen = null;
        initWithFilter((crash) => {
            seen = JSON.parse(JSON.stringify(crash));
            metrics.forEach((field) => delete crash[field]);
            delete crash._custom.node_version;
            return crash;
        });
        Countly.log_error({ stack: "text" }, { plan: "pro" });
        assert.equal(seen._cpu, os.arch());
        assert.equal(seen._ram_total, Math.floor(os.totalmem() / 1048576));
        assert.deepStrictEqual(seen._custom, { plan: "pro", node_version: process.version });
        var crash = queuedCrashes()[0];
        assert.deepStrictEqual(metrics.filter((field) => field in crash), []);
        assert.deepStrictEqual(crash._custom, { plan: "pro" });
        assert.equal(crash._ob, 10);
    });

    it("34- the limits do not cut the Node.js version of the SDK, and it gives way to segments the filter adds", () => {
        var changes = [
            [{}, { plan: "pro", node_version: process.version }, 0],
            [{ team_name: "core team" }, { plan: "pro", team_nam: "core", node_version: process.version }, 8],
            [{ team: "core", tier: "gold" }, { plan: "pro", team: "core", tier: "gold" }, 8],
            [{ node_version: "hidden" }, { plan: "pro", node_ver: "hidd" }, 8],
        ];
        var index = 0;
        var warnings = initWithFilter((crash) => {
            Object.assign(crash._custom, changes[index++][0]);
            return crash;
        }, { max_key_length: 8, max_value_size: 4, max_segmentation_values: 3 });
        changes.forEach((change) => {
            Countly.log_error({ stack: "text" }, { plan: "pro" });
            var crash = queuedCrashes().pop();
            assert.deepStrictEqual(crash._custom, change[1]);
            assert.equal(crash._ob, change[2]);
        });
        // two for the second crash and two for the last: a key and a value each
        assert.equal(warnings.filter((line) => line.indexOf("record_error") !== -1).length, 4);
    });
});
