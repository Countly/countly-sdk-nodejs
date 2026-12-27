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
});
