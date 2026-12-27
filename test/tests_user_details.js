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

    describe("Values that JSON would send as null, which deletes a property on the server", () => {
        var withoutValue = [null, undefined, NaN, Infinity, new Date("not a date")];

        /**
         * User details with every value of the list, and one good, one false, one zero and one empty value
         * @returns {Object} the argument of a user_details call
         */
        function detailsWithBadValues() {
            var user = { username: "ada", email: "", name: null, byear: NaN, custom: { plan: "pro", paid: false, visits: 0, city: "" } };
            withoutValue.forEach((value, index) => {
                user.custom[`bad ${index}`] = value;
            });
            return user;
        }
        var expected = { username: "ada", email: "", custom: { plan: "pro", paid: false, visits: 0, city: "" } };

        it("user_details leaves them out and sends the others", () => {
            Countly.init({ app_key: "YOUR_APP_KEY", url: "https://try.count.ly" });
            Countly.user_details(detailsWithBadValues());

            assert.deepStrictEqual(JSON.parse(hp.readRequestQueue()[0].user_details), expected);
        });
        it("userData ignores them in every method", () => {
            Countly.init({ app_key: "YOUR_APP_KEY", url: "https://try.count.ly" });
            var user = Countly.userData;
            withoutValue.forEach((value, index) => {
                ["set", "set_once", "increment_by", "multiply", "max", "min", "push", "push_unique", "pull"].forEach((method) => {
                    user[method](method + index, value);
                });
            });
            user.set("plan", "pro");
            user.set("city", "");
            user.increment_by("visits", 0);
            user.save();

            assert.deepStrictEqual(JSON.parse(hp.readRequestQueue()[0].user_details).custom, { plan: "pro", city: "", visits: { $inc: 0 } });
        });
        it("a bulk user leaves them out too", () => {
            var bulk = new Countly.Bulk({ app_key: "YOUR_APP_KEY", url: "https://try.count.ly" });
            var user = bulk.add_user({ device_id: "bulk user" });
            user.user_details(detailsWithBadValues());
            withoutValue.forEach((value, index) => {
                user.custom_set(`set ${index}`, value).custom_increment_by(`inc ${index}`, value);
            });
            user.custom_set("plan", "pro").custom_save();

            var sent = bulk._getBulkRequestQueue().map((request) => JSON.parse(JSON.stringify(request.user_details)));
            assert.deepStrictEqual(sent, [expected, { custom: { plan: "pro" } }]);
        });
    });

    describe("Requests with user details", () => {
        /**
         * @returns {string[]} the user details of every queued request, as they are sent
         */
        function sentUserDetails() {
            return hp.readRequestQueue().filter((request) => request.user_details).map((request) => request.user_details);
        }

        it("A save without changes sends nothing", () => {
            Countly.init({ app_key: "YOUR_APP_KEY", url: "https://try.count.ly" });
            Countly.userData.save();
            Countly.userData.set("plan", "pro");
            Countly.userData.save();
            Countly.userData.save();
            Countly.user_details({});

            assert.deepStrictEqual(sentUserDetails(), ["{\"custom\":{\"plan\":\"pro\"}}"]);
        });
        it("Changes made without consent are not sent after it is given", () => {
            Countly.init({ app_key: "YOUR_APP_KEY", url: "https://try.count.ly", require_consent: true });
            Countly.userData.set("early", 1);
            Countly.userData.unset("early too");
            Countly.userData.increment("early_visits");
            Countly.add_consent("users");
            Countly.userData.save();

            assert.deepStrictEqual(sentUserDetails(), []);
        });
        it("Unsaved changes are dropped when the consent is removed", () => {
            Countly.init({ app_key: "YOUR_APP_KEY", url: "https://try.count.ly", require_consent: true });
            Countly.add_consent("users");
            Countly.userData.set("plan", "pro");
            Countly.remove_consent("users");
            Countly.add_consent("users");
            Countly.userData.set("size", 1);
            Countly.userData.save();

            assert.deepStrictEqual(sentUserDetails(), ["{\"custom\":{\"size\":1}}"]);
        });
        it("A bulk user sends no empty request either", () => {
            var bulk = new Countly.Bulk({ app_key: "YOUR_APP_KEY", url: "https://try.count.ly" });
            bulk.add_user({ device_id: "bulk user" }).custom_save().user_details({}).custom_set("plan", "pro")
                .custom_save();

            assert.deepStrictEqual(bulk._getBulkRequestQueue().map((request) => request.user_details), [{ custom: { plan: "pro" } }]);
        });
    });
});
