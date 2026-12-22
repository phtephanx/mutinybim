// npm run check:guards. These tests load no model, so skip installing the add-ons (setup.cjs).
module.exports = { ...require("../../jest.config.cjs"), rootDir: "../..", setupFilesAfterEnv: [] };
