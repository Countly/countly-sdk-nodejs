/* eslint-disable no-console */
const assert = require("assert");
var Countly = require("../lib/countly");
var hp = require("./helpers/helper_functions");
var testUtils = require("./helpers/test_utils");

describe("User details tests", () => {
    beforeEach(async() => {
        await hp.clearStorage();
    });
    it("Record and validate all user details", (done) => {
        Countly.init({
            app_key: "YOUR_APP_KEY",
            url: "https://try.count.ly",
        });
        var userDetailObj = testUtils.getUserDetailsObj();
        Countly.user_details(userDetailObj);
        // read event queue
        setTimeout(() => {
            var req = hp.readRequestQueue()[0];
            const actualUserDetails = req.user_details;
            const isValid = hp.validateUserDetails(actualUserDetails, userDetailObj);
            assert.equal(true, isValid);
            done();
        }, hp.sWait);
    });

    /**
     * The custom properties of every queued user details request
     * @returns {Object[]} one object for each request, in the order of the queue
     */
    function sentCustomProperties() {
        return hp.readRequestQueue().filter((request) => request.user_details).map((request) => JSON.parse(request.user_details).custom);
    }

    it("Repeated changes of one custom property are combined as the server would apply them", () => {
        Countly.init({ app_key: "YOUR_APP_KEY", url: "https://try.count.ly" });
        var user = Countly.userData;
        user.increment("visits");
        user.increment_by("visits", 2);
        user.increment_by("visits", "3");
        user.multiply("factor", 2);
        user.multiply("factor", 3);
        [5, 9, 7].forEach((value) => user.max("highest", value));
        [5, 2, 3].forEach((value) => user.min("lowest", value));
        user.set_once("first", "a");
        user.set_once("first", "b");
        user.push("colors", "red");
        user.push("colors", "blue");
        user.save();

        assert.deepStrictEqual(sentCustomProperties(), [{
            visits: { $inc: 6 },
            factor: { $mul: 6 },
            highest: { $max: 9 },
            lowest: { $min: 2 },
            first: { $setOnce: "a" },
            colors: { $push: ["red", "blue"] },
        }]);
    });
    it("Different changes of one custom property arrive in the order of the calls", () => {
        Countly.init({ app_key: "YOUR_APP_KEY", url: "https://try.count.ly" });
        var user = Countly.userData;
        user.set("score", 1);
        user.increment("score");
        user.increment("score");
        user.set("score", 5);
        user.push("list", "x");
        user.pull("list", "x");
        user.set("other", true);
        user.unset("list");
        user.save();

        assert.deepStrictEqual(sentCustomProperties(), [
            { score: 1 }, { score: { $inc: 2 } }, { score: 5, list: { $push: ["x"] } }, { list: { $pull: ["x"] }, other: true }, { list: "" },
        ]);
    });
    it("The custom properties of a bulk user follow the same rules", () => {
        var bulk = new Countly.Bulk({ app_key: "YOUR_APP_KEY", url: "https://try.count.ly" });
        var user = bulk.add_user({ device_id: "bulk user" });
        user.custom_increment("visits").custom_increment_by("visits", 2).custom_set("score", 1).custom_increment("score");
        user.custom_set_once("first", "a").custom_set_once("first", "b").custom_save();

        var sent = bulk._getBulkRequestQueue().map((request) => request.user_details.custom);
        assert.deepStrictEqual(sent, [
            { visits: { $inc: 3 }, score: 1 }, { score: { $inc: 1 }, first: { $setOnce: "a" } },
        ]);
    });
});
