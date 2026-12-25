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
});
