var assert = require("assert");
var hp = require("./helpers/helper_functions");
var Countly = require("../lib/countly");

// standard init for tests
function initMain() {
    Countly.init({
        app_key: "YOUR_APP_KEY",
        url: "https://try.count.ly",
        require_consent: true,
        interval: 10000,
        device_id: "György Ligeti",
        max_events: -1,
    });
}
// gathered events to add
function events() {
    Countly.add_event({
        key: "a",
        count: 1,
        segmentation: {
            "custom key": "custom value",
        },
    });
    Countly.add_event({
        key: "[CLY]_view",
        count: 1,
        segmentation: {
            "custom key": "custom value",
        },
    });
    Countly.add_event({
        key: "[CLY]_nps",
        count: 1,
        segmentation: {
            "custom key": "custom value",
        },
    });
    Countly.add_event({
        key: "[CLY]_survey",
        count: 1,
        segmentation: {
            "custom key": "custom value",
        },
    });
    Countly.add_event({
        key: "[CLY]_star_rating",
        count: 1,
        segmentation: {
            "custom key": "custom value",
        },
    });
    Countly.add_event({
        key: "[CLY]_orientation",
        count: 1,
        segmentation: {
            "custom key": "custom value",
        },
    });
}

// tests
describe("Internal event consent tests", () => {
    beforeEach(async() => {
        await hp.clearStorage();
    });
    it("Only custom event should be sent to the queue", (done) => {
        initMain();
        Countly.add_consent(["events"]);
        events();
        setTimeout(() => {
            var event = hp.readEventQueue();
            assert.equal(event[0].key, "a");
            assert.equal(event.length, 1);
            done();
        }, hp.sWait);
    });
    it("All but custom event should be sent to the queue", (done) => {
        initMain();
        Countly.add_consent(["sessions", "views", "users", "star-rating", "apm", "feedback"]);
        events();
        setTimeout(() => {
            var event = hp.readEventQueue();
            assert.equal(event[0].key, "[CLY]_view");
            assert.equal(event[1].key, "[CLY]_nps");
            assert.equal(event[2].key, "[CLY]_survey");
            assert.equal(event[3].key, "[CLY]_star_rating");
            assert.equal(event[4].key, "[CLY]_orientation");
            assert.equal(event.length, 5);
            done();
        }, hp.mWait);
    });
    it("Non-merge ID change should reset all consents", (done) => {
        initMain();
        Countly.add_consent(["sessions", "views", "users", "star-rating", "apm", "feedback"]);
        Countly.change_id("Richard Wagner II", false);
        events();
        setTimeout(() => {
            assert.deepStrictEqual(hp.readEventQueue(), []);
            done();
        }, hp.sWait);
    });
    it("Merge ID change should not reset consents", (done) => {
        initMain();
        Countly.add_consent(["sessions", "views", "users", "star-rating", "apm", "feedback"]);
        // Countly.change_id("Richard Wagner the second", true);
        events();
        setTimeout(() => {
            var event = hp.readEventQueue();
            assert.equal(event[0].key, "[CLY]_view");
            assert.equal(event[1].key, "[CLY]_nps");
            assert.equal(event[2].key, "[CLY]_survey");
            assert.equal(event[3].key, "[CLY]_star_rating");
            assert.equal(event[4].key, "[CLY]_orientation");
            assert.equal(event.length, 5);
            done();
        }, hp.mWait);
    });
    it("Breadcrumbs are dropped when the crash consent is removed", () => {
        initMain();
        Countly.add_consent("crashes");
        Countly.add_log("opened the salary page");
        Countly.remove_consent("crashes");
        Countly.add_log("without consent");
        Countly.add_consent("crashes");
        Countly.add_log("opened the start page");
        Countly.log_error(new Error("after the consent came back"));

        const crash = hp.readRequestQueue().find((request) => request.crash);
        assert.equal(JSON.parse(crash.crash)._logs, "opened the start page");
    });
    it("A timed event started without consent, or running when it is removed, is not recorded", () => {
        initMain();
        Countly.start_event("before the consent");
        Countly.add_consent("events");
        Countly.end_event("before the consent");
        Countly.start_event("running at the removal");
        Countly.remove_consent("events");
        Countly.start_event("without consent");
        Countly.add_consent("events");
        Countly.end_event("running at the removal");
        Countly.end_event("without consent");
        Countly.start_event("with consent");
        Countly.end_event("with consent");

        assert.deepStrictEqual(hp.readEventQueue().map((event) => event.key), ["with consent"]);
    });
    it("A running session ends when its consent is removed, and another one can begin once it is given again", () => {
        initMain();
        Countly.add_consent(["sessions", "events"]);
        Countly.begin_session();
        Countly.add_event({ key: "in the session" });
        Countly.remove_consent("sessions");
        Countly.end_session();
        Countly.add_consent("sessions");
        Countly.begin_session();

        const requests = hp.readRequestQueue().map((request) => ["begin_session", "events", "end_session"].find((name) => request[name]));
        assert.deepStrictEqual(requests, ["begin_session", "events", "end_session", "begin_session"]);
    });
    describe("Views and the consent", () => {
        const pause = (ms) => new Promise((resolve) => {
            setTimeout(resolve, ms);
        });

        /**
         * @returns {string[]} the name of every queued view event, with "start" or "end"
         */
        function viewEvents() {
            return hp.readEventQueue().map((event) => `${event.segmentation.name} ${event.segmentation.visit ? "start" : "end"}`);
        }

        it("A view tracked before the consent starts when it is given", async() => {
            initMain();
            Countly.track_view("early");
            Countly.track_view("early too");
            Countly.add_consent("views");
            await pause(20);
            Countly.track_view("next");

            assert.deepStrictEqual(viewEvents(), ["early too start", "early too end", "next start"]);
        });
        it("A view tracked right after the consent replaces the one from before it", async() => {
            initMain();
            Countly.track_view("early");
            Countly.add_consent("views");
            Countly.track_view("next");
            await pause(20);
            Countly.track_view("last");

            assert.deepStrictEqual(viewEvents(), ["next start", "next end", "last start"]);
        });
        it("The current view ends when the consent is removed", async() => {
            initMain();
            Countly.add_consent("views");
            Countly.track_view("open");
            Countly.remove_consent("views");
            Countly.track_view("without consent");
            Countly.remove_consent("views");
            await pause(1100);
            Countly.add_consent("views");
            Countly.track_view("later");

            const views = hp.readEventQueue();
            assert.deepStrictEqual(viewEvents(), ["open start", "open end", "later start"]);
            assert.strictEqual(views[1].dur, 0);
        });
    });
});