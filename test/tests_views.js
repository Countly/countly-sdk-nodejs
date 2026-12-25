/* eslint-disable no-console */
var assert = require("assert");
var Countly = require("../lib/countly");
var hp = require("./helpers/helper_functions");

var pageNameOne = "test view page name1";
var pageNameTwo = "test view page name2";
// init function
function initMain() {
    Countly.init({
        app_key: "YOUR_APP_KEY",
        url: "https://try.count.ly",
        interval: 10000,
        max_events: -1,
    });
}

describe("View test", () => {
    beforeEach(async() => {
        await hp.clearStorage();
    });
    it("Only the first view of a running session is marked as its start", () => {
        initMain();
        Countly.track_view("before the session");
        Countly.begin_session();
        Countly.track_view("first");
        Countly.track_view("second");
        Countly.end_session();
        Countly.track_view("between the sessions");
        Countly.begin_session();
        Countly.track_view("first again");

        var recorded = [];
        hp.readRequestQueue().forEach((request) => {
            recorded = recorded.concat(request.events ? JSON.parse(request.events) : []);
        });
        var started = recorded.concat(hp.readEventQueue()).filter((event) => event.segmentation.start);
        assert.deepStrictEqual(started.map((event) => [event.segmentation.name, event.segmentation.start, event.segmentation.visit]), [["first", 1, 1], ["first again", 1, 1]]);
    });
    it("Record and validate page views", (done) => {
        // initialize SDK
        initMain();
        // send track view
        Countly.track_view(pageNameOne);
        // read event queue
        setTimeout(() => {
            var event = hp.readEventQueue()[0];
            hp.viewEventValidator(pageNameOne, event);
            done();
        }, hp.sWait);
    });
    it("Record and validate timed page views with same name", (done) => {
        // initialize SDK
        initMain();
        Countly.track_view(pageNameOne);
        setTimeout(() => {
            // send track view
            Countly.track_view(pageNameOne);
            // read event queue
            setTimeout(() => {
                var event = hp.readEventQueue();
                // start view
                hp.viewEventValidator(pageNameOne, event[0]);
                // end view with recording duration
                hp.viewEventValidator(pageNameOne, event[1], (hp.mWait / 1000));
                // start second view
                hp.viewEventValidator(pageNameOne, event[2]);
                done();
            }, hp.sWait);
        }, hp.mWait);
    });
    it("Record and validate timed page views with same name", (done) => {
        // initialize SDK
        initMain();
        Countly.track_view(pageNameOne);
        setTimeout(() => {
            // send track view
            Countly.track_view(pageNameTwo);
            // read event queue
            setTimeout(() => {
                var event = hp.readEventQueue();
                // start view
                hp.viewEventValidator(pageNameOne, event[0]);
                // end view with recording duration
                hp.viewEventValidator(pageNameOne, event[1], (hp.mWait / 1000));
                // start second view
                hp.viewEventValidator(pageNameTwo, event[2]);
                done();
            }, hp.sWait);
        }, hp.mWait);
    });
});
