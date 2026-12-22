const { TestEnvironment } = require("jest-environment-node");
const { partOf } = require("./parts.cjs").default;

/** The Node environment for one part of a slow test file (parts.cjs): Jest collects all its tests, then this keeps the part's own. */
module.exports = class PartEnvironment extends TestEnvironment {
  constructor(config, context) {
    super(config, context);
    this.part = partOf(context.testPath);
    if (!this.part) throw new Error(`${context.testPath} isn't named like a part, such as slow.part-1-of-4.test.ts. See tools/jest/parts.cjs.`);
  }

  handleTestEvent(event, state) {
    if (event.name !== "run_start") return;
    const { number, count } = this.part;
    let position = 0;
    const keepOwn = (block) => {
      block.children = block.children.filter((child) => {
        if (child.type === "test") return position++ % count === number - 1;
        keepOwn(child);
        return true;
      });
    };
    keepOwn(state.rootDescribeBlock);
  }
};
