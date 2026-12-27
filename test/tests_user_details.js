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
