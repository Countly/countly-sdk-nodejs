/* eslint-disable no-console */
var assert = require("assert");
var Countly = require("../lib/countly");
var hp = require("./helpers/helper_functions");
var testUtils = require("./helpers/test_utils");

// init function
function initMain() {
    Countly.init({
        app_key: "YOUR_APP_KEY",
        url: "https://try.count.ly",
        interval: 10000,
        max_events: -1,
    });
}

describe("Events tests", () => {
    beforeEach(async() => {
        await hp.clearStorage();
    });
    it("Record and check custom event", (done) => {
        // initialize SDK
        initMain();
        // send custom event
        Countly.add_event(testUtils.getEventObj());
        // read event queue
        setTimeout(() => {
            var event = hp.readEventQueue()[0];
            hp.eventValidator(testUtils.getEventObj(), event);
            done();
        }, hp.mWait);
    });
    it("Events and views carry the IDs that link them", () => {
        initMain();
        Countly.add_event({ key: "first", id: "from the app" });
        Countly.track_view("Home");
        Countly.report_feedback({ widget_id: "widget", rating: 5 });
        Countly.add_event({ key: "second" });
        Countly.track_view("Settings");
        Countly.add_event({ key: "third" });

        var [first, home, feedback, second, homeEnd, settings, third] = hp.readEventQueue();
        [first, home, feedback, second, settings, third].forEach((event) => {
            assert.match(event.id, /^[A-Za-z0-9+/]{8}\d{13}$/);
        });
        assert.equal(new Set([first.id, home.id, feedback.id, second.id, settings.id, third.id]).size, 6);
        // the end of a view has the ID of its start
        assert.equal(homeEnd.id, home.id);

        var links = (event) => ({ peid: event.peid, cvid: event.cvid, pvid: event.pvid });
        assert.deepStrictEqual(links(first), { peid: "", cvid: "", pvid: undefined });
        assert.deepStrictEqual(links(home), { peid: undefined, cvid: undefined, pvid: "" });
        assert.deepStrictEqual(links(feedback), { peid: undefined, cvid: home.id, pvid: undefined });
        assert.deepStrictEqual(links(second), { peid: first.id, cvid: home.id, pvid: undefined });
        assert.deepStrictEqual(links(homeEnd), { peid: undefined, cvid: undefined, pvid: "" });
        assert.deepStrictEqual(links(settings), { peid: undefined, cvid: undefined, pvid: home.id });
        assert.deepStrictEqual(links(third), { peid: second.id, cvid: settings.id, pvid: undefined });
    });
    it("Events of the next user are not linked to those of the user before", () => {
        initMain();
        Countly.add_event({ key: "of the user before" });
        Countly.track_view("Home");
        Countly.change_id("next user", false);
        Countly.add_event({ key: "of the next user" });

        var event = hp.readEventQueue()[0];
        assert.equal(event.key, "of the next user");
        assert.equal(event.peid, "");
        assert.equal(event.cvid, "");
    });
    it("Objects are removed from the segmentation of events and views, lists keep their other items", () => {
        initMain();
        var segmentation = {
            text: "a",
            number: 1,
            yes: true,
            list: ["a", 2, { b: 3 }, ["c"], null, false],
            object: { b: 3 },
            objects: [{ b: 3 }],
            date: new Date(0),
        };
        Countly.add_event({ key: "purchase", segmentation });
        Countly.track_view("Home", segmentation);

        var expected = {
            text: "a", number: 1, yes: true, list: ["a", 2, false], date: "1970-01-01T00:00:00.000Z",
        };
        var events = hp.readEventQueue();
        assert.deepStrictEqual(events[0].segmentation, expected);
        assert.deepStrictEqual(events[1].segmentation, {
            name: "Home", visit: 1, segment: events[1].segmentation.segment, ...expected,
        });
    });
    it("Record and check timed events", (done) => {
        // initialize SDK
        initMain();
        // send timed event
        Countly.start_event("timed");
        setTimeout(() => {
            Countly.end_event(testUtils.getTimedEventObj());
            // read event queue
            setTimeout(() => {
                var event = hp.readEventQueue()[0];
                hp.eventValidator(testUtils.getTimedEventObj(), event, (hp.mWait / 1000));
                done();
            }, hp.sWait);
        }, hp.mWait);
    });

    describe("Numbers of an event", () => {
        var given = [
            { key: "negative", count: -2, sum: -1.5, dur: -3 },
            { key: "zero", count: 0, sum: 0, dur: 0 },
            { key: "text", count: "3", sum: "9.5", dur: "2" },
            { key: "no numbers", count: NaN, sum: Infinity, dur: "soon" },
            { key: "none" },
        ];
        var expected = [
            { key: "negative", count: 1, sum: -1.5 },
            { key: "zero", count: 1, sum: 0, dur: 0 },
            { key: "text", count: 3, sum: 9.5, dur: 2 },
            { key: "no numbers", count: 1 },
            { key: "none", count: 1 },
        ];

        /**
         * @param {Object[]} events - recorded events
         * @returns {Object[]} their keys and numbers
         */
        function numbersOf(events) {
            return JSON.parse(JSON.stringify(events, ["key", "count", "sum", "dur"]));
        }

        it("An invalid count or duration is not used, and text becomes a number", () => {
            initMain();
            given.forEach((event) => Countly.add_event({ ...event }));

            assert.deepStrictEqual(numbersOf(hp.readEventQueue()), expected);
        });
        it("The events of a bulk user follow the same rules, also for the time", () => {
            var bulk = new Countly.Bulk({ app_key: "YOUR_APP_KEY", url: "https://try.count.ly" });
            var user = bulk.add_user({ device_id: "bulk user" });
            given.forEach((event) => user.add_event({ ...event }));
            var before = Date.now();
            user.add_event({ key: "timed", timestamp: -5 }).add_event({ key: "timed", timestamp: 1500645200 });

            var recorded = bulk._getBulkEventQueue()["bulk user"];
            assert.deepStrictEqual(numbersOf(recorded.slice(0, given.length)), expected);
            assert.ok(recorded[given.length].timestamp >= before);
            assert.strictEqual(recorded[given.length + 1].timestamp, 1500645200);
        });
    });
});
